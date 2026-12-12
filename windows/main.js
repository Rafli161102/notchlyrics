'use strict';

const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, dialog, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const {
  cleanTitle,
  cleanArtist,
  romanizeText,
  clearTrackCache,
  fetchLyrics,
  computeFrameState
} = require('./lyrics-engine');
const { startMprisWatcher, sendMprisCommand } = require('./mpris_bridge');
const { LANGUAGES, t } = require('./i18n');
const { pickRomajiCandidate, formatRomajiSpacing, hasJapanese } = require('./romaji-formatter');
const { RealtimeAudioAnalysis, renderingReactivity } = require('./audio-analysis');

// ---------------------------------------------------------------------------
// Lightweight diagnostic log (helps track down refetch loops / rendering bugs)
// ---------------------------------------------------------------------------
function logEvent(name, data) {
  try {
    const file = path.join(app.getPath('userData'), 'notchlyrics.log');
    const line = `${new Date().toISOString()} ${name}${data === undefined ? '' : ' ' + JSON.stringify(data)}\n`;
    fs.appendFileSync(file, line, 'utf8');
  } catch (_) {}
}

function trimLog() {
  try {
    const file = path.join(app.getPath('userData'), 'notchlyrics.log');
    if (fs.existsSync(file) && fs.statSync(file).size > 512 * 1024) fs.writeFileSync(file, '', 'utf8');
  } catch (_) {}
}

// ---------------------------------------------------------------------------
// Japanese romanization (kuroshiro + kuromoji) with graceful fallback
// ---------------------------------------------------------------------------
let kuroshiro = null;
let kuroshiroReady = false;
let kuroshiroLoading = null;
const romajiCache = new Map();

function initKuroshiro() {
  if (kuroshiroLoading) return kuroshiroLoading;
  kuroshiroLoading = (async () => {
    try {
      const Kuroshiro = require('kuroshiro');
      const Analyzer = require('kuroshiro-analyzer-kuromoji');
      const engine = new Kuroshiro();
      await engine.init(new Analyzer());
      kuroshiro = engine;
      kuroshiroReady = true;
      logEvent('kuroshiro:ready');
    } catch (err) {
      kuroshiroReady = false;
      logEvent('kuroshiro:failed', { message: String(err && err.message) });
    }
  })();
  return kuroshiroLoading;
}

function hasHangul(text) {
  return /[\uAC00-\uD7A3]/.test(String(text || ''));
}

async function romanizeJapaneseSmart(text) {
  const raw = String(text || '').trim();
  if (!raw) return raw;
  if (!hasJapanese(raw) && !hasHangul(raw)) return formatRomajiSpacing(raw);
  if (!hasJapanese(raw) && hasHangul(raw)) {
    return formatRomajiSpacing(romanizeText(raw));
  }
  const cached = romajiCache.get(raw);
  if (cached) return cached;
  if (!kuroshiroReady) await initKuroshiro();
  if (kuroshiroReady && kuroshiro) {
    try {
      const out = await kuroshiro.convert(raw, { to: 'romaji', mode: 'spaced', romajiSystem: 'hepburn' });
      const cleaned = formatRomajiSpacing(String(out || '').replace(/\s{2,}/g, ' ').trim());
      if (cleaned) {
        romajiCache.set(raw, cleaned);
        return cleaned;
      }
    } catch (_) {}
  }
  return formatRomajiSpacing(romanizeText(raw));
}

// ---------------------------------------------------------------------------
// Milestone 5: real-time audio analysis (Windows WASAPI loopback + DSP)
// ---------------------------------------------------------------------------
let audioProc = null;
let audioRemainder = Buffer.alloc(0);
let audioAnalysisState = {
  available: false, sampleRate: 48000, rms: 0, midPower: 0, sidePower: 0,
  vocalConfidence: 0, pitchHz: 0, pitchConfidence: 0,
  vocalIntonation: 0.5, vocalOnset: 0, syllableAttack: 0,
  bpm: 0, bpmConfidence: 0, error: null
};
let audioAnalysis = null;
let lastAudioEmitAt = 0;
let vocalAutoSyncMode = 'off'; // off | balanced | stableCrowded | aggressive | manual

function clampAudio(v, min, max) { return Math.max(min, Math.min(max, Number(v) || 0)); }

function emitAudioSnapshot(force = false) {
  const now = Date.now();
  if (!force && now - lastAudioEmitAt < 75) return;
  lastAudioEmitAt = now;
  emitPlaybackSnapshot();
}

function startAudioAnalysis() {
  if (process.platform !== 'win32' || audioProc || isQuitting) return;
  const exe = app.isPackaged
    ? path.join(process.resourcesPath, 'native', 'wasapi-loopback.exe')
    : path.join(__dirname, 'native', 'wasapi-loopback.exe');
  if (!fs.existsSync(exe)) {
    audioAnalysisState = { ...audioAnalysisState, available: false, error: 'wasapi-loopback.exe not found; timestamp sync fallback active' };
    emitAudioSnapshot(true);
    return;
  }

  const sampleRate = Number(audioAnalysisState.sampleRate) || 48000;
  audioAnalysis = new RealtimeAudioAnalysis({ sampleRate });
  audioAnalysisState = audioAnalysis.setAvailable(false, null);
  audioRemainder = Buffer.alloc(0);

  audioProc = spawn(exe, [], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

  let stderrBuffer = '';
  audioProc.stderr.on('data', (chunk) => {
    stderrBuffer += chunk.toString('utf8');
    const lines = stderrBuffer.split(/\r?\n/); stderrBuffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const meta = JSON.parse(line);
        if (meta.sampleRate) {
          audioAnalysisState.sampleRate = Number(meta.sampleRate) || audioAnalysisState.sampleRate;
          if (audioAnalysis) audioAnalysis.sampleRate = audioAnalysisState.sampleRate;
        }
        if (meta.error) audioAnalysisState.error = String(meta.error);
      } catch (_) {
        // Non-JSON diagnostics from native helper are ignored; no secrets logged.
      }
    }
  });

  audioProc.stdout.on('data', (chunk) => {
    try {
      let buf = audioRemainder.length ? Buffer.concat([audioRemainder, chunk]) : chunk;
      const completeBytes = Math.floor(buf.length / 8) * 8;
      if (completeBytes <= 0) { audioRemainder = buf; return; }
      const complete = buf.slice(0, completeBytes);
      audioRemainder = buf.slice(completeBytes);
      const frames = completeBytes / 8; // float32 stereo interleaved
      const left = new Float32Array(frames); const right = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        left[i] = complete.readFloatLE(i * 8);
        right[i] = complete.readFloatLE(i * 8 + 4);
      }
      if (audioAnalysis) audioAnalysisState = audioAnalysis.processStereo(left, right);
      emitAudioSnapshot(false);
    } catch (_) {}
  });

  audioProc.on('error', (err) => {
    audioAnalysisState = { ...audioAnalysisState, available: false, error: String(err && err.message) };
    emitAudioSnapshot(true);
  });

  audioProc.on('exit', () => {
    audioProc = null;
    audioRemainder = Buffer.alloc(0);
    if (audioAnalysis) audioAnalysisState = audioAnalysis.setAvailable(false, audioAnalysisState.error || 'audio helper exited; timestamp sync fallback active');
    emitAudioSnapshot(true);
  });

  emitAudioSnapshot(true);
}

function stopAudioAnalysis() {
  if (audioProc) {
    try { audioProc.kill(); } catch (_) {}
    audioProc = null;
  }
  audioRemainder = Buffer.alloc(0);
  audioAnalysis = null;
  audioAnalysisState = { ...audioAnalysisState, available: false, vocalOnset: 0, syllableAttack: 0, pitchHz: 0, pitchConfidence: 0, vocalIntonation: 0.5 };
  emitAudioSnapshot(true);
}

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-transparent-visuals');
}

const isLinux = process.platform === 'linux';

const PHI = 1.6180339887;
const STYLE_DIMENSIONS = {
  attachedBezel: {
    collapsed: { width: 336, height: 48, top: 0 },
    expanded: { width: Math.round(336 * PHI), height: 110, top: 0 }
  },
  floatingIsland: {
    collapsed: { width: 318, height: 48, top: 8 },
    expanded: { width: Math.round(318 * PHI), height: 108, top: 8 }
  },
  edgeDockStrip: {
    collapsed: { width: 488, height: 46, top: 0 },
    expanded: { width: 610, height: 104, top: 0 }
  }
};

let mainWindow = null;
let tray = null;
let rebuildTrayMenu = () => {};
let smtcProc = null;
let smtcRestartTimer = null;
let isQuitting = false;
let mprisWatcher = null;
let currentStyle = 'attachedBezel';
let isExpanded = false;
let romanizeEnabled = true;
let appLanguage = 'en';
let manualOffsetSeconds = 0;

// ---------------------------------------------------------------------------
// Customization (Studio-style settings, matching macOS options on Windows)
// ---------------------------------------------------------------------------
const BUILT_IN_THEMES = [
  { id: 'golden-oled', name: 'Golden OLED', accent: '#F4D06F', backing: '#FBBF24', text: '#FFFFFF' },
  { id: 'ice-blue', name: 'Ice Blue', accent: '#7FC4FF', backing: '#BAE6FD', text: '#FFFFFF' },
  { id: 'mint', name: 'Mint', accent: '#86EFAC', backing: '#BBF7D0', text: '#FFFFFF' },
  { id: 'rose', name: 'Rose', accent: '#FDA4AF', backing: '#FECDD3', text: '#FFFFFF' }
];

const FONT_FAMILIES = ['system', 'serif', 'rounded', 'monospace'];

let themeId = 'golden-oled';
let accentColor = BUILT_IN_THEMES[0].accent;
let backingColor = BUILT_IN_THEMES[0].backing;
let textColor = BUILT_IN_THEMES[0].text;
let colorSync = 'album';        // 'album' | 'custom'
let fontFamily = 'system';      // system | serif | rounded | monospace
let fontScale = 1.0;            // 0.7 .. 1.4
let alignment = 'center';       // 'center' | 'left'
let wordSpeedScale = 1.0;       // 0.4 .. 2.2
let backingOffsetSeconds = 0;   // -1.5 .. +1.5 independent backing vocal shift
let lineTransitions = true;    // macOS-style dual-layer cross-dissolve + per-letter lift
let reduceMotion = false;       // disable animations

const ANIMATION_CURVES = {
  smooth: 'cubic-bezier(0.22, 1, 0.36, 1)',
  spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  snappy: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  gentle: 'ease',
  linear: 'linear'
};
let animationCurve = 'smooth';  // smooth | spring | snappy | gentle | linear

const VOCAL_AUTO_SYNC_MODES = ['off', 'balanced', 'stableCrowded', 'aggressive', 'manual'];
function clampVocalAutoSyncMode(val) { return VOCAL_AUTO_SYNC_MODES.includes(val) ? val : 'off'; }

function clampAnimationCurve(val) { return ANIMATION_CURVES[val] ? val : 'smooth'; }

function clampRange(val, min, max, step, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(min, Math.min(max, num));
  if (step > 0) return Number((Math.round(clamped / step) * step).toFixed(10));
  return clamped;
}

function clampFontScale(val) { return clampRange(val, 0.7, 1.4, 0.05, 1.0); }
function clampWordSpeedScale(val) { return clampRange(val, 0.4, 2.2, 0.05, 1.0); }
function clampBackingOffset(val) { return clampRange(val, -1.5, 1.5, 0.05, 0); }
function isHexColor(val) { return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val); }
function clampAlignment(val) { return val === 'left' ? 'left' : 'center'; }
function clampColorSync(val) { return val === 'custom' ? 'custom' : 'album'; }
function clampFontFamily(val) { return FONT_FAMILIES.includes(val) ? val : 'system'; }

function customizationSnapshot() {
  return {
    builtInThemes: BUILT_IN_THEMES,
    themeId,
    accentColor,
    backingColor,
    textColor,
    colorSync,
    fontFamily,
    fontScale,
    alignment,
    wordSpeedScale,
    backingOffsetSeconds,
    lineTransitions,
    reduceMotion,
    animationCurve,
    animationCurveCss: ANIMATION_CURVES[animationCurve] || ANIMATION_CURVES.smooth,
    vocalAutoSyncMode,
    vocalAutoSyncModes: VOCAL_AUTO_SYNC_MODES,
    audioAnalysisAvailable: Boolean(audioAnalysisState.available),
    audioAnalysisError: audioAnalysisState.error || null,
    bpm: audioAnalysisState.bpm || 0,
    pitchHz: audioAnalysisState.pitchHz || 0,
    vocalOnset: audioAnalysisState.vocalOnset || 0,
    vocalIntonation: audioAnalysisState.vocalIntonation ?? 0.5,
    style: currentStyle,
    romanize: romanizeEnabled,
    language: appLanguage,
    manualOffsetSeconds: clampManualOffset(manualOffsetSeconds),
    maxOffsetSeconds: 5.0,
    languages: LANGUAGES
  };
}

function applyCustomizationPatch(patch) {
  if (!patch || typeof patch !== 'object') return customizationSnapshot();
  if (patch.themeId !== undefined) {
    if (patch.themeId === 'custom') themeId = 'custom';
    else themeId = BUILT_IN_THEMES.some((t) => t.id === patch.themeId) ? patch.themeId : themeId;
  }
  if (isHexColor(patch.accentColor)) accentColor = patch.accentColor;
  if (isHexColor(patch.backingColor)) backingColor = patch.backingColor;
  if (isHexColor(patch.textColor)) textColor = patch.textColor;
  if (patch.colorSync !== undefined) colorSync = clampColorSync(patch.colorSync);
  if (patch.fontFamily !== undefined) fontFamily = clampFontFamily(patch.fontFamily);
  if (patch.fontScale !== undefined) fontScale = clampFontScale(patch.fontScale);
  if (patch.alignment !== undefined) alignment = clampAlignment(patch.alignment);
  if (patch.wordSpeedScale !== undefined) wordSpeedScale = clampWordSpeedScale(patch.wordSpeedScale);
  if (patch.backingOffsetSeconds !== undefined) backingOffsetSeconds = clampBackingOffset(patch.backingOffsetSeconds);
  if (patch.lineTransitions !== undefined) lineTransitions = Boolean(patch.lineTransitions);
  if (patch.reduceMotion !== undefined) reduceMotion = Boolean(patch.reduceMotion);
  if (patch.animationCurve !== undefined) animationCurve = clampAnimationCurve(patch.animationCurve);
  if (patch.vocalAutoSyncMode !== undefined) {
    const nextMode = clampVocalAutoSyncMode(patch.vocalAutoSyncMode);
    const modeChanged = nextMode !== vocalAutoSyncMode;
    vocalAutoSyncMode = nextMode;
    if (modeChanged) {
      if (vocalAutoSyncMode === 'off') stopAudioAnalysis();
      else startAudioAnalysis();
    }
  }
  if (patch.style && STYLE_DIMENSIONS[patch.style]) currentStyle = patch.style;
  const romanizeChanged = patch.romanize !== undefined && Boolean(patch.romanize) !== romanizeEnabled;
  if (patch.romanize !== undefined) romanizeEnabled = Boolean(patch.romanize);
  if (patch.language && LANGUAGES.some((l) => l.code === patch.language)) appLanguage = patch.language;
  if (!playback.title) lyricsStatus = idleLabel();
  if (patch.manualOffsetSeconds !== undefined) manualOffsetSeconds = clampManualOffset(patch.manualOffsetSeconds);

  saveSettings();
  rebuildTrayMenu();
  updateWindowFrame(isExpanded);
  emitPlaybackSnapshot();
  if (romanizeChanged && activeLyrics.length) {
    rebuildPreparedLines().then((ok) => { if (ok) emitPlaybackSnapshot(); });
  }
  return customizationSnapshot();
}

function resetCustomization() {
  const audioWasOn = vocalAutoSyncMode !== 'off';
  themeId = BUILT_IN_THEMES[0].id;
  accentColor = BUILT_IN_THEMES[0].accent;
  backingColor = BUILT_IN_THEMES[0].backing;
  textColor = BUILT_IN_THEMES[0].text;
  colorSync = 'album';
  fontFamily = 'system';
  fontScale = 1.0;
  alignment = 'center';
  wordSpeedScale = 1.0;
  backingOffsetSeconds = 0;
  lineTransitions = true;
  reduceMotion = false;
  animationCurve = 'smooth';
  vocalAutoSyncMode = 'off';
  currentStyle = 'attachedBezel';
  manualOffsetSeconds = 0;
  if (audioWasOn) stopAudioAnalysis();
  saveSettings();
  rebuildTrayMenu();
  updateWindowFrame(isExpanded);
  emitPlaybackSnapshot();
  return customizationSnapshot();
}

function idleLabel() {
  return t(appLanguage, isLinux ? 'idleStatusLinux' : 'idleStatus');
}

function headerLabel() {
  return t(appLanguage, isLinux ? 'appHeaderLinux' : 'appHeader');
}

function clampManualOffset(val) {
  const num = Number(val) || 0;
  return Math.max(-5.0, Math.min(5.0, Number((Math.round(num * 20) / 20).toFixed(10)))); // ±0.05s resolution
}

function formatOffsetTag(sec) {
  const rounded = clampManualOffset(sec);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(2)}s`;
}

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    if (raw.style && STYLE_DIMENSIONS[raw.style]) currentStyle = raw.style;
    if (typeof raw.romanize === 'boolean') romanizeEnabled = raw.romanize;
    if (raw.language && LANGUAGES.some((l) => l.code === raw.language)) appLanguage = raw.language;
    if (typeof raw.manualOffsetSeconds === 'number') {
      manualOffsetSeconds = clampManualOffset(raw.manualOffsetSeconds);
    }
    // Customization
    if (raw.themeId && BUILT_IN_THEMES.some((t) => t.id === raw.themeId)) themeId = raw.themeId;
    if (isHexColor(raw.accentColor)) accentColor = raw.accentColor;
    if (isHexColor(raw.backingColor)) backingColor = raw.backingColor;
    if (isHexColor(raw.textColor)) textColor = raw.textColor;
    if (raw.colorSync !== undefined) colorSync = clampColorSync(raw.colorSync);
    if (raw.fontFamily !== undefined) fontFamily = clampFontFamily(raw.fontFamily);
    if (raw.fontScale !== undefined) fontScale = clampFontScale(raw.fontScale);
    if (raw.alignment !== undefined) alignment = clampAlignment(raw.alignment);
    if (raw.wordSpeedScale !== undefined) wordSpeedScale = clampWordSpeedScale(raw.wordSpeedScale);
    if (raw.backingOffsetSeconds !== undefined) backingOffsetSeconds = clampBackingOffset(raw.backingOffsetSeconds);
    if (raw.lineTransitions !== undefined) lineTransitions = Boolean(raw.lineTransitions);
    if (raw.reduceMotion !== undefined) reduceMotion = Boolean(raw.reduceMotion);
    if (raw.animationCurve !== undefined) animationCurve = clampAnimationCurve(raw.animationCurve);
    if (raw.vocalAutoSyncMode !== undefined) vocalAutoSyncMode = clampVocalAutoSyncMode(raw.vocalAutoSyncMode);
  } catch (_) {}
}

function saveSettings() {
  try {
    const file = settingsPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      style: currentStyle,
      romanize: romanizeEnabled,
      language: appLanguage,
      manualOffsetSeconds,
      themeId,
      accentColor,
      backingColor,
      textColor,
      colorSync,
      fontFamily,
      fontScale,
      alignment,
      wordSpeedScale,
      backingOffsetSeconds,
      lineTransitions,
      reduceMotion,
      animationCurve,
      vocalAutoSyncMode
    }, null, 2), 'utf8');
  } catch (_) {}
}

let playback = {
  title: '',
  artist: '',
  album: '',
  duration: 0,
  baseElapsed: 0,
  updatedAtMs: Date.now(),
  playing: false,
  artworkUrl: ''
};
let currentTrackKey = '';
let activeLyrics = [];
let preparedLines = [];
let lyricsStatus = idleLabel();

function renderedWordParts(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean);
}

async function buildRenderedWordTimings(line, renderedText) {
  if (!line || !hasJapanese(line.mainText || '') || !Array.isArray(line.words) || !line.words.length) return undefined;
  if (!renderedText || !kuroshiroReady || !kuroshiro) return undefined;

  const renderedParts = renderedWordParts(renderedText);
  if (!renderedParts.length) return undefined;

  const rawOriginal = String(line.mainText || '').trim();
  const sourceWords = (Array.isArray(line.mainWords) && line.mainWords.length) ? line.mainWords : line.words;
  if (!rawOriginal || !sourceWords.length) return undefined;

  // Check that renderedText really came from Kuroshiro+spacing for this line.
  let kuroshiroRendered = '';
  try { kuroshiroRendered = await kuroshiro.convert(rawOriginal, { to: 'romaji', mode: 'spaced', romajiSystem: 'hepburn' }); } catch (_) { return undefined; }
  const generatedRendered = formatRomajiSpacing(String(kuroshiroRendered || '').replace(/\s{2,}/g, ' ').trim());
  if (generatedRendered !== renderedText) return undefined; // NetEase/source accuracy path: M2 scaling fallback

  const renderedWordSourceGroups = renderedParts.map(() => []); // renderedParts idx -> source `w`s idxs
  let accRaw = '';
  let outIndex = 0;
  let previousSourceIdx = -1;

  // Incremental prefix rendering finds which raw per kana/per word `w`s complete
  // each rendered word. This recovers `motte ki ta` -> `mottekita`,
  // `matte i ta` -> `matteita`, etc. without inventing timestamps.
  for (let sourceIdx = 0; sourceIdx < sourceWords.length && outIndex < renderedParts.length; sourceIdx++) {
    accRaw += String((sourceWords[sourceIdx] && sourceWords[sourceIdx].text) || '');
    if (!accRaw.trim()) continue;

    let renderedPrefix = '';
    try { renderedPrefix = await kuroshiro.convert(accRaw, { to: 'romaji', mode: 'spaced', romajiSystem: 'hepburn' }); } catch (_) { return undefined; }
    const prefixParts = renderedWordParts(formatRomajiSpacing(String(renderedPrefix || '').replace(/\s{2,}/g, ' ').trim()));

    if (prefixParts[outIndex] === renderedParts[outIndex]) {
      const sourceIdxs = [];
      for (let i = previousSourceIdx + 1; i <= sourceIdx; i++) sourceIdxs.push(i);
      renderedWordSourceGroups[outIndex] = sourceIdxs;
      previousSourceIdx = sourceIdx;
      outIndex++;
    }
  }

  if (outIndex !== renderedParts.length || !renderedWordSourceGroups.some((group) => group.length > 0)) return undefined;

  const renderedWords = [];
  for (let outIdx = 0; outIdx < renderedParts.length; outIdx++) {
    const sourceIdxs = [...new Set(renderedWordSourceGroups[outIdx] || [])].sort((a, b) => a - b);
    const memberWords = sourceIdxs.map((i) => sourceWords[i]).filter(Boolean);
    if (!memberWords.length) return undefined;
    const time = Math.min(...memberWords.map((w) => Number(w.time) || 0));
    const end = Math.max(...memberWords.map((w) => (Number(w.time) || 0) + Math.max(0.05, Number(w.duration) || 0)));
    renderedWords.push({ time, duration: Math.max(0.05, end - time), text: renderedParts[outIdx] });
  }

  return renderedWords;
}
async function pickDisplayText(line, field) {
  const raw = String((line && line[field]) || '').trim();
  if (!raw) return '';
  if (!romanizeEnabled) return raw;

  const generated = await romanizeJapaneseSmart(raw);
  // Prefer romaji provided by the lyrics source, but clean mora-spaced NetEase
  // `romalrc` using Kuroshiro's word boundaries when possible.
  if (field === 'mainText' && line && hasJapanese(raw) && String(line.romaText || '').trim()) {
    return pickRomajiCandidate(String(line.romaText).trim(), generated);
  }
  return generated;
}

let rebuildToken = 0;
async function rebuildPreparedLines() {
  const token = ++rebuildToken;
  const source = activeLyrics || [];
  const mapped = await Promise.all(source.map(async (line) => {
    const renderedMainText = await pickDisplayText(line, 'mainText');
    const renderedWords = await buildRenderedWordTimings(line, renderedMainText);
    return {
      time: line.time,
      endTime: line.endTime,
      mainText: renderedMainText,
      backingText: line.backingText ? await pickDisplayText(line, 'backingText') : '',
      words: Array.isArray(line.words) ? line.words : [],
      mainWords: Array.isArray(line.mainWords) ? line.mainWords : undefined,
      renderedWords,
      backingWords: Array.isArray(line.backingWords) ? line.backingWords : undefined,
      backingIsSuffix: Boolean(line.backingIsSuffix)
    };
  }));
  if (token !== rebuildToken) return false;
  preparedLines = mapped;
  return true;
}

function computeBounds(expanded) {
  const disp = screen.getPrimaryDisplay();
  const work = disp.bounds;
  const spec = (STYLE_DIMENSIONS[currentStyle] || STYLE_DIMENSIONS.attachedBezel)[expanded ? 'expanded' : 'collapsed'];
  const w = Math.min(work.width - 24, spec.width);
  return {
    x: Math.round(work.x + (work.width - w) / 2),
    y: Math.round(work.y + spec.top),
    width: w,
    height: spec.height
  };
}

function createWindow() {
  const bounds = computeBounds(false);
  mainWindow = new BrowserWindow({
    ...bounds,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  try {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch (_) {}
  mainWindow.webContents.on('did-finish-load', () => emitPlaybackSnapshot());
  mainWindow.on('show', () => emitPlaybackSnapshot());
  mainWindow.on('hide', () => emitPlaybackSnapshot());
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

function updateWindowFrame(expanded) {
  isExpanded = Boolean(expanded);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setBounds(computeBounds(isExpanded), false);
}

function startWindowsSMTC() {
  if (process.platform !== 'win32') return;
  if (smtcRestartTimer) {
    clearTimeout(smtcRestartTimer);
    smtcRestartTimer = null;
  }
  const psScript = app.isPackaged
    ? path.join(process.resourcesPath, 'win_smtc.ps1')
    : path.join(__dirname, 'win_smtc.ps1');
  if (!fs.existsSync(psScript)) return;

  smtcProc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScript], {
    windowsHide: true
  });

  let buffer = '';
  smtcProc.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        handleMediaState(JSON.parse(line)).catch(() => {});
      } catch (_) {}
    }
  });

  // PowerShell/Windows media APIs occasionally terminate or hang; keep the
  // watcher alive instead of silently freezing the overlay on the last line.
  smtcProc.on('exit', () => {
    smtcProc = null;
    if (isQuitting) return;
    logEvent('smtc:exit');
    smtcRestartTimer = setTimeout(() => {
      smtcRestartTimer = null;
      if (!isQuitting) startWindowsSMTC();
    }, 1500);
  });
  smtcProc.on('error', () => {
    if (isQuitting) return;
    smtcRestartTimer = setTimeout(() => {
      smtcRestartTimer = null;
      if (!isQuitting) startWindowsSMTC();
    }, 1500);
  });
}

function startMediaWatcher() {
  stopMediaWatcher();
  if (process.platform === 'win32') {
    startWindowsSMTC();
  } else if (process.platform === 'linux') {
    mprisWatcher = startMprisWatcher({
      onState: (state) => {
        handleMediaState(state).catch(() => {});
      }
    });
  }
}

function stopMediaWatcher() {
  if (smtcProc && !smtcProc.killed) {
    smtcProc.kill();
  }
  smtcProc = null;
  if (mprisWatcher && typeof mprisWatcher.stop === 'function') {
    mprisWatcher.stop();
  }
  mprisWatcher = null;
}

function sendMediaCommand(command) {
  if (process.platform === 'linux') {
    sendMprisCommand(command).catch(() => {});
    return;
  }
  if (process.platform !== 'win32') return;
  const map = { togglePlayPause: 'toggle', next: 'next', previous: 'previous' };
  const arg = map[command];
  if (!arg) return;
  const psScript = app.isPackaged
    ? path.join(process.resourcesPath, 'win_smtc.ps1')
    : path.join(__dirname, 'win_smtc.ps1');
  spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScript, arg], {
    windowsHide: true,
    stdio: 'ignore'
  });
}

function currentElapsed() {
  if (!playback.playing) return Math.max(0, playback.baseElapsed);
  const dt = Math.max(0, (Date.now() - playback.updatedAtMs) / 1000);
  const raw = playback.baseElapsed + dt;
  return playback.duration > 0 ? Math.min(playback.duration, raw) : raw;
}

function emitPlaybackSnapshot() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) return;
  const rawElapsed = currentElapsed();
  // M5 audio reactivity (falls back to calm baseline when unavailable/off)
  const audioMode = vocalAutoSyncMode || 'off';
  const reactiveInput = audioMode === 'off' ? {} : audioAnalysisState;
  const baseReactive = renderingReactivity(reactiveInput);
  const sensitivity = audioMode === 'aggressive' ? 1.3 : audioMode === 'stableCrowded' ? 0.72 : audioMode === 'manual' ? 0.45 : audioMode === 'balanced' ? 1.0 : 1.0;
  const reactive = {
    syllableLiftPx: 1.4 + (baseReactive.syllableLiftPx - 1.4) * sensitivity,
    syllableScale: 1.04 + (baseReactive.syllableScale - 1.04) * sensitivity,
    vocalGlow: 0.35 + (baseReactive.vocalGlow - 0.35) * sensitivity,
    pitchScale: 1.0 + (baseReactive.pitchScale - 1.0) * sensitivity
  };
  const baseSnapshot = {
    style: currentStyle,
    trackTitle: cleanTitle(playback.title),
    artist: cleanArtist(playback.artist),
    album: playback.album,
    artworkUrl: playback.artworkUrl,
    isPlaying: playback.playing,
    baseElapsed: rawElapsed,
    duration: playback.duration,
    manualOffsetSeconds,
    wordSpeedScale: clampWordSpeedScale(wordSpeedScale),
    backingOffsetSeconds: clampBackingOffset(backingOffsetSeconds),
    animationCurve,
    animationCurveCss: ANIMATION_CURVES[animationCurve] || ANIMATION_CURVES.smooth,
    // Customization (Studio Theme Editor parity with macOS)
    alignment,
    fontFamily,
    fontScale,
    lineTransitions,
    reduceMotion,
    vocalAutoSyncMode,
    vocalIntonation: clampAudio(audioAnalysisState.vocalIntonation ?? 0.5, 0, 1),
    vocalOnset: clampAudio(audioAnalysisState.vocalOnset ?? 0, 0, 1),
    syllableAttack: clampAudio(audioAnalysisState.syllableAttack ?? 0, 0, 1),
    pitchHz: clampAudio(audioAnalysisState.pitchHz ?? 0, 0, 3400),
    pitchConfidence: clampAudio(audioAnalysisState.pitchConfidence ?? 0, 0, 1),
    vocalConfidence: clampAudio(audioAnalysisState.vocalConfidence ?? 0, 0, 1),
    midPower: clampAudio(audioAnalysisState.midPower ?? 0, 0, 1),
    sidePower: clampAudio(audioAnalysisState.sidePower ?? 0, 0, 1),
    bpm: clampAudio(audioAnalysisState.bpm ?? 0, 0, 300),
    bpmConfidence: clampAudio(audioAnalysisState.bpmConfidence ?? 0, 0, 1),
    syllableLiftPx: reactive.syllableLiftPx,
    syllableScale: reactive.syllableScale,
    vocalGlow: reactive.vocalGlow,
    pitchScale: reactive.pitchScale,
    audioAnalysisAvailable: Boolean(audioAnalysisState.available),
    audioAnalysisError: audioAnalysisState.error || null,
    colorSync,
    accentColor,
    backingColor,
    textColor,
    idleText: lyricsStatus,
    lines: preparedLines,
    windowVisible: mainWindow.isVisible()
  };
  const frame = computeFrameState(baseSnapshot, rawElapsed, -1);
  mainWindow.webContents.send('notch-state', {
    ...baseSnapshot,
    mainText: frame.mainText,
    backingText: frame.backingText,
    songProgress: frame.songProgress,
    lineProgress: frame.lineProgress,
    elapsedTime: frame.elapsedTime
  });
}

async function loadTrackLyrics({ title, artist, album, duration, trackKey, forceRefresh = false }) {
  const cacheDir = path.join(app.getPath('userData'), 'LyricsCache');
  lyricsStatus = `${t(appLanguage, 'searchingLyrics')} ${cleanTitle(title)}...`;
  emitPlaybackSnapshot();
  logEvent('lyrics:start', { title, artist, duration, forceRefresh });

  const res = await fetchLyrics({ title, artist, album, duration, cacheDir, forceRefresh });
  if (currentTrackKey !== trackKey) {
    logEvent('lyrics:stale', { title, trackKey });
    return;
  }

  activeLyrics = res.lines || [];
  await rebuildPreparedLines();
  logEvent('lyrics:ready', {
    title,
    source: res.sourceName,
    lines: activeLyrics.length,
    sample: preparedLines.slice(0, 2).map((l) => l.mainText)
  });
  if (!activeLyrics.length) {
    const ct = cleanTitle(title);
    const ca = cleanArtist(artist);
    lyricsStatus = ca ? `${ct} - ${ca}` : ct;
  }
  emitPlaybackSnapshot();
}

function refetchCurrentLyrics() {
  if (!playback.title) return;
  const cacheDir = path.join(app.getPath('userData'), 'LyricsCache');
  clearTrackCache({
    title: playback.title,
    artist: playback.artist,
    duration: playback.duration,
    cacheDir
  });
  activeLyrics = [];
  preparedLines = [];
  loadTrackLyrics({
    title: playback.title,
    artist: playback.artist,
    album: playback.album,
    duration: playback.duration,
    trackKey: currentTrackKey,
    forceRefresh: true
  });
}

function makeTrackKey(title, artist) {
  const t = String(title || '').trim().toLowerCase();
  const a = String(artist || '').trim().toLowerCase();
  // Track identity is title+artist only: players report duration inconsistently
  // (0, then 205, then 205.6...) and that used to trigger refetch loops + flicker.
  return `${t}|${a}`;
}

function isProbablyMusicSession(next) {
  const title = String(next.title || '').trim();
  if (!title) return false;
  const artist = String(next.artist || '').trim();
  const appId = String(next.appId || '').toLowerCase();
  const duration = Number(next.duration) || 0;
  const browserLike = /(chrome|brave|edge|firefox|opera|vivaldi|chromium|msedge)/i.test(appId);
  // Ignore obvious non-music browser SMTC sessions (e.g. short videos, random tabs,
  // extension popups) that have no artist and no track-length metadata.
  if (browserLike && !artist && duration < 20) return false;
  return true;
}

async function handleMediaState(next) {
  const title = String(next.title || '');
  const artist = String(next.artist || '');
  const album = String(next.album || '');
  const duration = Number(next.duration || 0);
  const nextElapsed = Number(next.elapsed || 0);
  const nextPlaying = Boolean(next.playing);
  const artworkUrl = String(next.artworkUrl || '');
  const appId = String(next.appId || '');

  // Focus on the active/playing music platform: ignore junk non-music sessions.
  const musicLike = isProbablyMusicSession({ title, artist, duration, appId });
  if (!musicLike) {
    if (!playback.title) emitPlaybackSnapshot();
    return;
  }
  const incomingKey = makeTrackKey(title, artist);
  const sameAsCurrent = incomingKey === currentTrackKey;
  // Don't let a paused secondary session yank focus away from the currently playing track.
  if (playback.playing && playback.title && !nextPlaying && !sameAsCurrent) {
    return;
  }

  const trackKey = incomingKey;

  // Some players (browsers especially) intermittently report duration 0/NaN.
  // Keep the last good duration for the same track instead of resetting it.
  const reportedDuration = Number(duration) || 0;
  const effectiveDuration = reportedDuration > 0
    ? reportedDuration
    : (sameAsCurrent ? (Number(playback.duration) || 0) : 0);

  const predicted = currentElapsed();
  const trackChanged = Boolean(title) && trackKey !== currentTrackKey;
  const clearedTrack = !title && currentTrackKey !== '';
  const playStateChanged = nextPlaying !== playback.playing;
  const metaChanged = album !== playback.album || artworkUrl !== playback.artworkUrl || Math.abs(effectiveDuration - (Number(playback.duration) || 0)) > 2.5;
  // Only react to real seeks. Players may keep reporting the same (frozen) position,
  // and re-anchoring on every poll used to jump the karaoke sweep back and forth (blinking).
  const lastRaw = Number(playback.lastRawElapsed) || 0;
  const reportedFresh = Math.abs(nextElapsed - lastRaw) > 0.04;
  const seeked = reportedFresh && Math.abs(nextElapsed - predicted) > 1.6;

  // Avoid spurious 250ms SMTC polling IPC when paused/idle or nothing meaningful changed
  if (!trackChanged && !clearedTrack && !playStateChanged && !metaChanged && !seeked) {
    return;
  }

  playback = {
    title,
    artist,
    album,
    duration: effectiveDuration,
    baseElapsed: nextElapsed,
    lastRawElapsed: nextElapsed,
    updatedAtMs: Date.now(),
    playing: nextPlaying,
    artworkUrl
  };

  logEvent('state', {
    appId,
    title,
    duration: effectiveDuration,
    playing: nextPlaying,
    trackChanged,
    playStateChanged,
    seeked,
    metaChanged
  });

  if (trackChanged) {
    currentTrackKey = trackKey;
    activeLyrics = [];
    preparedLines = [];
    rebuildTrayMenu();
    await loadTrackLyrics({ title, artist, album, duration: effectiveDuration, trackKey, forceRefresh: false });
    return;
  }

  if (!title) {
    currentTrackKey = '';
    activeLyrics = [];
    preparedLines = [];
    lyricsStatus = idleLabel();
    rebuildTrayMenu();
  }

  emitPlaybackSnapshot();
}

function adjustManualOffset(delta) {
  manualOffsetSeconds = clampManualOffset(manualOffsetSeconds + delta);
  saveSettings();
  rebuildTrayMenu();
  emitPlaybackSnapshot();
}

function resetManualOffset() {
  manualOffsetSeconds = 0;
  saveSettings();
  rebuildTrayMenu();
  emitPlaybackSnapshot();
}

function buildTray() {
  const trayPath = path.join(__dirname, 'assets', 'tray.png');
  const trayIcon = fs.existsSync(trayPath) ? nativeImage.createFromPath(trayPath) : nativeImage.createEmpty();
  tray = new Tray(trayIcon);
  tray.setToolTip('NotchLyrics');
  rebuildTrayMenu = () => {
    const langItems = LANGUAGES.map((l) => ({
      label: l.name,
      type: 'radio',
      checked: appLanguage === l.code,
      click: () => {
        appLanguage = l.code;
        if (!playback.title) lyricsStatus = idleLabel();
        saveSettings();
        rebuildTrayMenu();
        emitPlaybackSnapshot();
      }
    }));

    const offsetItems = [
      { label: t(appLanguage, 'offsetAhead50'), click: () => adjustManualOffset(0.5) },
      { label: t(appLanguage, 'offsetAhead10'), click: () => adjustManualOffset(0.1) },
      { label: t(appLanguage, 'offsetAhead05'), click: () => adjustManualOffset(0.05) },
      { type: 'separator' },
      { label: t(appLanguage, 'offsetBack05'), click: () => adjustManualOffset(-0.05) },
      { label: t(appLanguage, 'offsetBack10'), click: () => adjustManualOffset(-0.1) },
      { label: t(appLanguage, 'offsetBack50'), click: () => adjustManualOffset(-0.5) },
      { type: 'separator' },
      { label: t(appLanguage, 'offsetReset'), click: () => resetManualOffset() }
    ];

    const menu = Menu.buildFromTemplate([
      { label: headerLabel(), enabled: false },
      { type: 'separator' },
      {
        label: t(appLanguage, 'styleAttached'),
        type: 'radio',
        checked: currentStyle === 'attachedBezel',
        click: () => { currentStyle = 'attachedBezel'; saveSettings(); updateWindowFrame(isExpanded); rebuildTrayMenu(); emitPlaybackSnapshot(); }
      },
      {
        label: t(appLanguage, 'styleFloating'),
        type: 'radio',
        checked: currentStyle === 'floatingIsland',
        click: () => { currentStyle = 'floatingIsland'; saveSettings(); updateWindowFrame(isExpanded); rebuildTrayMenu(); emitPlaybackSnapshot(); }
      },
      {
        label: t(appLanguage, 'styleStrip'),
        type: 'radio',
        checked: currentStyle === 'edgeDockStrip',
        click: () => { currentStyle = 'edgeDockStrip'; saveSettings(); updateWindowFrame(isExpanded); rebuildTrayMenu(); emitPlaybackSnapshot(); }
      },
      { type: 'separator' },
      {
        label: t(appLanguage, 'refetchLyrics'),
        enabled: Boolean(playback.title),
        click: () => refetchCurrentLyrics()
      },
      {
        label: `${t(appLanguage, 'manualOffsetMenu')}: ${formatOffsetTag(manualOffsetSeconds)}`,
        submenu: offsetItems
      },
      {
        label: t(appLanguage, 'romanizeLyrics'),
        type: 'checkbox',
        checked: romanizeEnabled,
        click: (item) => {
          romanizeEnabled = item.checked;
          saveSettings();
          rebuildTrayMenu();
          rebuildPreparedLines().then((ok) => { if (ok) emitPlaybackSnapshot(); });
        }
      },
      {
        label: t(appLanguage, 'customizationMenu'),
        click: () => openCustomizationWindow()
      },
      {
        label: `${t(appLanguage, 'languageMenu')}: ${LANGUAGES.find((l) => l.code === appLanguage)?.name || 'English'}`,
        submenu: langItems
      },
      { type: 'separator' },
      { label: `${t(appLanguage, 'aboutMenu')} (v${app.getVersion()})`, click: () => showAboutDialog() },
      { label: t(appLanguage, 'quitApp'), click: () => app.quit() }
    ]);
    tray.setContextMenu(menu);
  };
  rebuildTrayMenu();
}

async function showAboutDialog() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  const platformName = isLinux ? 'Linux' : 'Windows';
  const detailKey = isLinux ? 'aboutDetailLinux' : 'aboutDetail';
  const res = await dialog.showMessageBox({
    type: 'info',
    icon: fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined,
    title: 'NotchLyrics',
    message: `NotchLyrics for ${platformName} v${app.getVersion()}`,
    detail: t(appLanguage, detailKey),
    buttons: [t(appLanguage, 'aboutClose'), t(appLanguage, 'aboutOpenReleases')],
    defaultId: 0,
    cancelId: 0
  });
  if (res.response === 1) {
    shell.openExternal('https://github.com/Rafli161102/notchlyrics/releases');
  }
}

ipcMain.on('notch-command', (_event, cmd) => sendMediaCommand(cmd));
ipcMain.on('notch-hover', (_event, expanded) => updateWindowFrame(expanded));

// ---------------------------------------------------------------------------
// Customization window (Studio Theme Editor)
// ---------------------------------------------------------------------------
let customizationWindow = null;

function openCustomizationWindow() {
  if (customizationWindow && !customizationWindow.isDestroyed()) {
    customizationWindow.focus();
    return customizationWindow;
  }
  customizationWindow = new BrowserWindow({
    width: 760,
    height: 720,
    minWidth: 620,
    minHeight: 520,
    title: `${headerLabel()} - ${t(appLanguage, 'customizationMenu').replace(/…$/, '')}`,
    backgroundColor: '#0a0a0b',
    frame: false,
    autoHideMenuBar: true,
    alwaysOnTop: false,
    skipTaskbar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-customize.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  customizationWindow.loadFile(path.join(__dirname, 'renderer', 'customize.html'));
  customizationWindow.on('closed', () => { customizationWindow = null; });
  return customizationWindow;
}

ipcMain.handle('customization:get', () => customizationSnapshot());
ipcMain.handle('customization:update', (_event, patch) => applyCustomizationPatch(patch || {}));
ipcMain.handle('customization:reset', () => resetCustomization());
ipcMain.handle('customization:close', () => { if (customizationWindow && !customizationWindow.isDestroyed()) customizationWindow.close(); });

ipcMain.handle('customization:export', async () => {
  try {
    const result = await dialog.showSaveDialog(customizationWindow || undefined, {
      title: 'Export customization',
      defaultPath: `notchlyrics-theme-${themeId}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return { ok: false };
    const payload = { name: `NotchLyrics customization (${themeId})`, version: 1, customization: customizationSnapshot() };
    // strip runtime-only fields
    delete payload.customization.builtInThemes;
    delete payload.customization.languages;
    delete payload.customization.maxOffsetSeconds;
    fs.writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf8');
    return { ok: true, filePath: result.filePath };
  } catch (err) {
    return { ok: false, error: String(err && err.message) };
  }
});

ipcMain.handle('customization:import', async () => {
  try {
    const result = await dialog.showOpenDialog(customizationWindow || undefined, {
      title: 'Import customization',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths?.length) return { ok: false };
    const raw = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8'));
    const patch = raw.customization && typeof raw.customization === 'object' ? raw.customization : raw;
    const snapshot = applyCustomizationPatch(patch);
    return { ok: true, customization: snapshot };
  } catch (err) {
    return { ok: false, error: String(err && err.message) };
  }
});

app.whenReady().then(() => {
  trimLog();
  logEvent('app:start', { version: app.getVersion(), platform: process.platform });
  loadSettings();
  initKuroshiro();
  if (!playback.title) lyricsStatus = idleLabel();
  createWindow();
  buildTray();
  startMediaWatcher();
  if (vocalAutoSyncMode !== 'off') startAudioAnalysis();
});

app.on('before-quit', () => {
  isQuitting = true;
  logEvent('app:quit');
  stopAudioAnalysis();
  if (smtcRestartTimer) {
    clearTimeout(smtcRestartTimer);
    smtcRestartTimer = null;
  }
  stopMediaWatcher();
});
