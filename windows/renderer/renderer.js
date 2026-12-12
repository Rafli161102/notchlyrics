(() => {
  'use strict';

  const paletteCache = new Map(); // artworkUrl -> { accent, backing, text }

  function clampChannel(v) { return Math.min(255, Math.max(0, Math.round(v))); }

  function rgbToHex(r, g, b) {
    return `#${[r, g, b].map((v) => clampChannel(v).toString(16).padStart(2, '0')).join('')}`;
  }

  function mixRgb(a, b, amount) {
    const t = Math.min(1, Math.max(0, Number(amount) || 0));
    return [a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t];
  }

  function relativeLuminance(r, g, b) {
    const toLinear = (v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  }

  function contrastOnBlack(rgb) {
    return (relativeLuminance(rgb[0], rgb[1], rgb[2]) + 0.05) / 0.05;
  }

  function readableOnBlack(rgb, minContrast = 4.5) {
    let out = rgb.slice();
    let guard = 0;
    while (contrastOnBlack(out) < minContrast && guard++ < 12) {
      out = mixRgb(out, [255, 255, 255], 0.18);
    }
    return out;
  }

  function extractAlbumPalette(artworkUrl, cb) {
    if (!artworkUrl) { cb(null); return; }
    if (paletteCache.has(artworkUrl)) { cb(paletteCache.get(artworkUrl)); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24; canvas.height = 24;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 24, 24);
        const { data } = ctx.getImageData(0, 0, 24, 24);
        let rSum = 0; let gSum = 0; let bSum = 0; let wSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
          const maxC = Math.max(r, g, b); const minC = Math.min(r, g, b);
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          const weight = 0.2 + sat * 2.5;
          rSum += r * weight; gSum += g * weight; bSum += b * weight; wSum += weight;
        }
        const accentRgb = [
          Math.min(255, Math.max(125, Math.round((rSum / Math.max(1, wSum)) * 1.25))),
          Math.min(255, Math.max(125, Math.round((gSum / Math.max(1, wSum)) * 1.25))),
          Math.min(255, Math.max(125, Math.round((bSum / Math.max(1, wSum)) * 1.25)))
        ];
        const backingRgb = readableOnBlack(mixRgb(accentRgb, [255, 255, 255], 0.32), 4.5);
        const palette = {
          accent: rgbToHex(...accentRgb),
          backing: rgbToHex(...backingRgb),
          text: '#ffffff'
        };
        paletteCache.set(artworkUrl, palette);
        cb(palette);
      } catch (_) { cb(null); }
    };
    img.onerror = () => cb(null);
    img.src = artworkUrl;
  }

  function extractAlbumAccent(artworkUrl, cb) {
    extractAlbumPalette(artworkUrl, (palette) => cb(palette ? palette.accent : null));
  }

  let latestArtwork = '';
  let resolvedAccent = '#f4d06f';
  let resolvedBacking = '#FBBF24';
  let resolvedText = '#ffffff';
  let latestSnapshot = null;
  let syncedAtPerfMs = performance.now();
  let cursorIdx = -1;
  let rafId = null;
  let lastRenderSig = '';
  let windowShown = true;

  function computeLiveElapsed(snapshot) {
    const base = Math.max(0, Number(snapshot?.baseElapsed) || 0);
    if (!snapshot?.isPlaying) return base;
    const dt = Math.max(0, (performance.now() - syncedAtPerfMs) / 1000);
    const raw = base + dt;
    const dur = Number(snapshot?.duration) || 0;
    return dur > 0 ? Math.min(dur, raw) : raw;
  }

  function renderCurrentFrame(force = false) {
    if (!latestSnapshot || !window.NotchLyrics || !window.NotchLyricsTiming) return;
    const rawElapsed = computeLiveElapsed(latestSnapshot);
    const frame = window.NotchLyricsTiming.computeFrameState(latestSnapshot, rawElapsed, cursorIdx);
    cursorIdx = frame.lineIndex;

    const sig = [
      latestSnapshot.style,
      latestSnapshot.isPlaying,
      latestSnapshot.trackTitle,
      frame.lineIndex,
      frame.mainText,
      Math.round(frame.lineProgress * 180),
      Math.round((frame.renderedLineProgress ?? frame.lineProgress) * 180),
      Math.round((frame.backingRenderedLineProgress ?? 1) * 180),
      Math.round(frame.songProgress * 1000),
      Math.floor(frame.elapsedTime),
      resolvedAccent,
      resolvedBacking,
      resolvedText,
      latestSnapshot.accentColor,
      latestSnapshot.backingColor,
      latestSnapshot.textColor,
      latestSnapshot.colorSync,
      latestSnapshot.alignment,
      latestSnapshot.fontFamily,
      latestSnapshot.fontScale,
      latestSnapshot.lineTransitions,
      latestSnapshot.reduceMotion,
      latestSnapshot.animationCurve,
      latestSnapshot.animationCurveCss,
      Math.round((latestSnapshot.vocalOnset ?? 0) * 60),
      Math.round((latestSnapshot.vocalIntonation ?? 0.5) * 60),
      Math.round((latestSnapshot.syllableAttack ?? 0) * 60),
      latestSnapshot.vocalAutoSyncMode
    ].join('|');
    if (!force && sig === lastRenderSig) return;
    lastRenderSig = sig;

    const colorSync = latestSnapshot.colorSync === 'custom' ? 'custom' : 'album';
    const accentColor = colorSync === 'custom'
      ? (latestSnapshot.accentColor || resolvedAccent)
      : resolvedAccent;
    const backingColor = colorSync === 'custom'
      ? (latestSnapshot.backingColor || resolvedBacking || '#FBBF24')
      : (resolvedBacking || latestSnapshot.backingColor || '#FBBF24');
    const textColor = colorSync === 'custom'
      ? (latestSnapshot.textColor || resolvedText || '#ffffff')
      : (resolvedText || latestSnapshot.textColor || '#ffffff');

    window.NotchLyrics.update({
      style: latestSnapshot.style,
      mainText: frame.mainText,
      backingText: frame.backingText,
      trackTitle: latestSnapshot.trackTitle,
      artist: latestSnapshot.artist,
      album: latestSnapshot.album,
      artworkUrl: latestSnapshot.artworkUrl,
      isPlaying: latestSnapshot.isPlaying,
      songProgress: frame.songProgress,
      lineProgress: frame.lineProgress,
      renderedLineProgress: frame.renderedLineProgress ?? frame.lineProgress,
      backingRenderedLineProgress: frame.backingRenderedLineProgress ?? 1,
      elapsedTime: frame.elapsedTime,
      duration: latestSnapshot.duration,
      accentColor,
      backingColor,
      textColor,
      alignment: latestSnapshot.alignment === 'left' ? 'left' : 'center',
      fontFamily: latestSnapshot.fontFamily || 'system',
      fontScale: Number(latestSnapshot.fontScale) || 1.0,
      lineTransitions: Boolean(latestSnapshot.lineTransitions),
      reduceMotion: Boolean(latestSnapshot.reduceMotion),
      wordSpeedScale: Number(latestSnapshot.wordSpeedScale) || 1.0,
      animationCurveCss: latestSnapshot.animationCurveCss || 'cubic-bezier(0.22, 1, 0.36, 1)',
      vocalIntonation: Math.min(1, Math.max(0, Number(latestSnapshot.vocalIntonation ?? 0.5) || 0)),
      vocalOnset: Math.min(1, Math.max(0, Number(latestSnapshot.vocalOnset) || 0)),
      syllableAttack: Math.min(1, Math.max(0, Number(latestSnapshot.syllableAttack) || 0)),
      syllableLiftPx: Number(latestSnapshot.syllableLiftPx) || 1.4,
      syllableScale: Number(latestSnapshot.syllableScale) || 1.04,
      vocalGlow: Number(latestSnapshot.vocalGlow) || 0.35,
      pitchScale: Number(latestSnapshot.pitchScale) || 1.0,
      vocalAutoSyncMode: latestSnapshot.vocalAutoSyncMode || 'off'
    });
  }

  function shouldAnimate() {
    if (!latestSnapshot || !latestSnapshot.isPlaying) return false;
    if (document.hidden || !windowShown) return false;
    const hasLyrics = Array.isArray(latestSnapshot.lines) && latestSnapshot.lines.length > 0;
    const hasDuration = Number(latestSnapshot.duration) > 0;
    return hasLyrics || hasDuration;
  }

  function stopRafLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function stepRaf() {
    rafId = null;
    if (!shouldAnimate()) return;
    renderCurrentFrame(false);
    rafId = requestAnimationFrame(stepRaf);
  }

  function syncRafLoop() {
    if (shouldAnimate()) {
      if (rafId === null) {
        rafId = requestAnimationFrame(stepRaf);
      }
    } else {
      stopRafLoop();
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && latestSnapshot) {
      renderCurrentFrame(true);
    }
    syncRafLoop();
  });

  if (window.NotchLyrics && window.NotchLyricsDesktop) {
    window.NotchLyrics.onCommand((cmd) => window.NotchLyricsDesktop.sendCommand(cmd));
    window.NotchLyrics.onHoverChange((expanded) => {
      window.NotchLyricsDesktop.setHovered(expanded);
      renderCurrentFrame(true); // re-fit lyric layout for expanded/collapsed notch
      setTimeout(() => renderCurrentFrame(true), 320); // after width/height transition + window resize
    });

    window.NotchLyricsDesktop.onState((snapshot) => {
      if (typeof snapshot.windowVisible === 'boolean') {
        windowShown = snapshot.windowVisible;
      }
      latestSnapshot = snapshot;
      syncedAtPerfMs = performance.now();
      cursorIdx = -1;

      if (snapshot.artworkUrl && snapshot.artworkUrl !== latestArtwork) {
        latestArtwork = snapshot.artworkUrl;
        extractAlbumPalette(snapshot.artworkUrl, (palette) => {
          resolvedAccent = (palette && palette.accent) || '#f4d06f';
          resolvedBacking = (palette && palette.backing) || '#FBBF24';
          resolvedText = (palette && palette.text) || '#ffffff';
          renderCurrentFrame(true);
        });
      } else if (!snapshot.artworkUrl) {
        latestArtwork = '';
        resolvedAccent = '#f4d06f';
        resolvedBacking = '#FBBF24';
        resolvedText = '#ffffff';
      }

      renderCurrentFrame(true);
      syncRafLoop();
    });
  }
})();
