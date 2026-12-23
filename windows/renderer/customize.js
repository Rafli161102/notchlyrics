(() => {
  'use strict';

  const api = window.CustomizationAPI;
  const $ = (id) => document.getElementById(id);

  const el = {
    themeSelect: $('themeSelect'),
    colorSync: $('colorSync'),
    accentColor: $('accentColor'),
    backingColor: $('backingColor'),
    textColor: $('textColor'),
    style: $('style'),
    alignment: $('alignment'),
    fontFamily: $('fontFamily'),
    fontScale: $('fontScale'),
    fontScaleOut: $('fontScaleOut'),
    wordSpeedScale: $('wordSpeedScale'),
    wordSpeedScaleOut: $('wordSpeedScaleOut'),
    backingOffsetSeconds: $('backingOffsetSeconds'),
    backingOffsetSecondsOut: $('backingOffsetSecondsOut'),
    manualOffsetSeconds: $('manualOffsetSeconds'),
    manualOffsetSecondsOut: $('manualOffsetSecondsOut'),
    lineTransitions: $('lineTransitions'),
    reduceMotion: $('reduceMotion'),
    animationCurve: $('animationCurve'),
    vocalAutoSyncMode: $('vocalAutoSyncMode'),
    romanize: $('romanize'),
    communityLyrics: $('communityLyrics'),
    communityLyricsLabel: $('communityLyricsLabel'),
    communityLyricsNote: $('communityLyricsNote'),
    language: $('language'),
    closeBtn: $('closeBtn'),
    doneBtn: $('doneBtn'),
    resetBtn: $('resetBtn'),
    importBtn: $('importBtn'),
    exportBtn: $('exportBtn'),
    statusLine: $('statusLine')
  };

  let builtInThemes = [];
  let applying = false;

  function setStatus(msg) {
    if (el.statusLine) el.statusLine.textContent = msg || '';
  }

  function pct(v) { return `${Math.round(Number(v || 1) * 100)}%`; }

  function fmtOffset(v) {
    const num = Number(v) || 0;
    const sign = num > 0 ? '+' : '';
    return `${sign}${num.toFixed(2)}s`;
  }

  function reflect(s) {
    applying = true;
    try {
      // theme presets
      const presets = builtInThemes.slice();
      el.themeSelect.innerHTML = '';
      for (const t of presets) {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = t.name;
        el.themeSelect.appendChild(opt);
      }
      const customOpt = document.createElement('option');
      customOpt.value = 'custom';
      customOpt.textContent = 'Custom';
      el.themeSelect.appendChild(customOpt);
      el.themeSelect.value = s.themeId && presets.some((t) => t.id === s.themeId) ? s.themeId : 'custom';

      el.colorSync.value = s.colorSync === 'custom' ? 'custom' : 'album';
      el.accentColor.value = s.accentColor || '#F4D06F';
      el.backingColor.value = s.backingColor || '#FBBF24';
      el.textColor.value = s.textColor || '#FFFFFF';
      el.style.value = s.style || 'attachedBezel';
      el.alignment.value = s.alignment === 'left' ? 'left' : 'center';
      el.fontFamily.value = s.fontFamily || 'system';
      el.fontScale.value = String(s.fontScale ?? 1);
      el.fontScaleOut.textContent = pct(s.fontScale ?? 1);
      el.wordSpeedScale.value = String(s.wordSpeedScale ?? 1);
      el.wordSpeedScaleOut.textContent = `${Number(s.wordSpeedScale ?? 1).toFixed(2)}x`;
      el.backingOffsetSeconds.value = String(s.backingOffsetSeconds ?? 0);
      el.backingOffsetSecondsOut.textContent = fmtOffset(s.backingOffsetSeconds ?? 0);
      const maxOff = Number(s.maxOffsetSeconds) || 5;
      el.manualOffsetSeconds.min = String(-maxOff);
      el.manualOffsetSeconds.max = String(maxOff);
      el.manualOffsetSeconds.value = String(s.manualOffsetSeconds ?? 0);
      el.manualOffsetSecondsOut.textContent = fmtOffset(s.manualOffsetSeconds ?? 0);
      el.lineTransitions.checked = Boolean(s.lineTransitions);
      el.reduceMotion.checked = Boolean(s.reduceMotion);
      el.animationCurve.value = s.animationCurve || 'smooth';
      el.vocalAutoSyncMode.value = s.vocalAutoSyncMode || 'off';
      el.romanize.checked = s.romanize !== false;
      el.communityLyrics.checked = s.communityLyrics !== false;
      if (s.communityLyricsLabel) el.communityLyricsLabel.textContent = s.communityLyricsLabel;
      if (s.communityLyricsNote) el.communityLyricsNote.textContent = s.communityLyricsNote;

      el.language.innerHTML = '';
      const langs = s.languages || [{ code: 'en', name: 'English' }];
      for (const l of langs) {
        const opt = document.createElement('option');
        opt.value = l.code;
        opt.textContent = l.name;
        el.language.appendChild(opt);
      }
      el.language.value = s.language || 'en';
    } finally {
      applying = false;
    }
  }

  async function push(patch) {
    if (applying || !api) return;
    const s = await api.update(patch);
    if (s) reflect(s);
  }

  function currentPatch() {
    return {
      accentColor: el.accentColor.value,
      backingColor: el.backingColor.value,
      textColor: el.textColor.value,
      colorSync: el.colorSync.value,
      style: el.style.value,
      alignment: el.alignment.value,
      fontFamily: el.fontFamily.value,
      fontScale: Number(el.fontScale.value),
      wordSpeedScale: Number(el.wordSpeedScale.value),
      backingOffsetSeconds: Number(el.backingOffsetSeconds.value),
      manualOffsetSeconds: Number(el.manualOffsetSeconds.value),
      lineTransitions: el.lineTransitions.checked,
      reduceMotion: el.reduceMotion.checked,
      animationCurve: el.animationCurve.value,
      vocalAutoSyncMode: el.vocalAutoSyncMode.value,
      romanize: el.romanize.checked,
      communityLyrics: el.communityLyrics.checked,
      language: el.language.value
    };
  }

  // Theme preset application
  el.themeSelect.addEventListener('change', async () => {
    const id = el.themeSelect.value;
    if (id === 'custom') { await push({ colorSync: 'custom' }); return; }
    const preset = builtInThemes.find((t) => t.id === id);
    if (!preset) return;
    await push({
      themeId: preset.id,
      accentColor: preset.accent,
      backingColor: preset.backing,
      textColor: preset.text || '#FFFFFF',
      colorSync: el.colorSync.value
    });
  });

  el.colorSync.addEventListener('change', () => push({ colorSync: el.colorSync.value }));
  el.accentColor.addEventListener('input', () => push({ accentColor: el.accentColor.value, colorSync: 'custom', themeId: 'custom' }));
  el.backingColor.addEventListener('input', () => push({ backingColor: el.backingColor.value }));
  el.textColor.addEventListener('input', () => push({ textColor: el.textColor.value }));
  el.style.addEventListener('change', () => push({ style: el.style.value }));
  el.alignment.addEventListener('change', () => push({ alignment: el.alignment.value }));
  el.fontFamily.addEventListener('change', () => push({ fontFamily: el.fontFamily.value }));
  el.lineTransitions.addEventListener('change', () => push({ lineTransitions: el.lineTransitions.checked }));
  el.reduceMotion.addEventListener('change', () => push({ reduceMotion: el.reduceMotion.checked }));
  el.animationCurve.addEventListener('change', () => push({ animationCurve: el.animationCurve.value }));
  el.vocalAutoSyncMode.addEventListener('change', () => push({ vocalAutoSyncMode: el.vocalAutoSyncMode.value }));
  el.romanize.addEventListener('change', () => push({ romanize: el.romanize.checked }));
  el.communityLyrics.addEventListener('change', () => push({ communityLyrics: el.communityLyrics.checked }));
  el.language.addEventListener('change', () => push({ language: el.language.value }));

  el.fontScale.addEventListener('input', () => {
    el.fontScaleOut.textContent = pct(el.fontScale.value);
    push({ fontScale: Number(el.fontScale.value) });
  });
  el.wordSpeedScale.addEventListener('input', () => {
    el.wordSpeedScaleOut.textContent = `${Number(el.wordSpeedScale.value).toFixed(2)}x`;
    push({ wordSpeedScale: Number(el.wordSpeedScale.value) });
  });
  el.backingOffsetSeconds.addEventListener('input', () => {
    el.backingOffsetSecondsOut.textContent = fmtOffset(el.backingOffsetSeconds.value);
    push({ backingOffsetSeconds: Number(el.backingOffsetSeconds.value) });
  });
  el.manualOffsetSeconds.addEventListener('input', () => {
    el.manualOffsetSecondsOut.textContent = fmtOffset(el.manualOffsetSeconds.value);
    push({ manualOffsetSeconds: Number(el.manualOffsetSeconds.value) });
  });

  document.querySelectorAll('[data-nudge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const delta = Number(btn.getAttribute('data-nudge')) || 0;
      const cur = Number(el.manualOffsetSeconds.value) || 0;
      const max = Number(el.manualOffsetSeconds.max) || 5;
      const min = Number(el.manualOffsetSeconds.min) || -max;
      const next = Math.max(min, Math.min(max, Math.round((cur + delta) * 20) / 20));
      el.manualOffsetSeconds.value = String(next);
      el.manualOffsetSecondsOut.textContent = fmtOffset(next);
      push({ manualOffsetSeconds: next });
    });
  });
  $('offsetReset')?.addEventListener('click', () => {
    el.manualOffsetSeconds.value = '0';
    el.manualOffsetSecondsOut.textContent = fmtOffset(0);
    push({ manualOffsetSeconds: 0 });
  });

  el.closeBtn?.addEventListener('click', () => api?.close());
  el.doneBtn?.addEventListener('click', () => api?.close());

  el.resetBtn?.addEventListener('click', async () => {
    const s = await api?.reset();
    if (s) reflect(s);
    setStatus('Reset customization to defaults.');
  });

  el.exportBtn?.addEventListener('click', async () => {
    const res = await api?.exportTheme();
    if (res?.ok) setStatus(`Exported to ${res.filePath}`);
    else if (res?.error) setStatus(`Export failed: ${res.error}`);
    else setStatus('Export cancelled.');
  });

  el.importBtn?.addEventListener('click', async () => {
    const res = await api?.importTheme();
    if (res?.ok && res.customization) { reflect(res.customization); setStatus('Customization imported.'); }
    else if (res?.error) setStatus(`Import failed: ${res.error}`);
    else setStatus('Import cancelled.');
  });

  async function init() {
    if (!api) { setStatus('Customization API unavailable.'); return; }
    const s = await api.get();
    if (s) {
      builtInThemes = s.builtInThemes || [];
      reflect(s);
    }
  }

  init();
})();
