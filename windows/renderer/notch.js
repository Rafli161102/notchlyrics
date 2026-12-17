(() => {
  'use strict';

  const notch = document.getElementById('notch');
  const artwork = document.getElementById('artwork');
  const mainLyric = document.getElementById('main-lyric');
  const backingLyric = document.getElementById('backing-lyric');
  const trackTitle = document.getElementById('track-title');
  const artistAlbum = document.getElementById('artist-album');
  const timeReadout = document.getElementById('time-readout');
  const playPause = document.getElementById('play-pause');
  const progressFill = document.getElementById('progress-fill');
  const progressBead = document.getElementById('progress-bead');

  const commands = new Set();
  const hoverListeners = new Set();
  let collapseTimer = null;
  let expandTimer = null;
  let collapseNotifyTimer = null;
  let lastMainSignature = '';
  let lastBackingSignature = '';

  function emitCommand(command) {
    const message = { source: 'notchlyrics', type: 'command', command };
    commands.forEach((listener) => listener(command));
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(message, '*');
    }
    window.dispatchEvent(new CustomEvent('notchlyrics-command', { detail: { command } }));
  }

  document.querySelectorAll('[data-command]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      emitCommand(button.dataset.command);
    });
  });

  function setExpanded(expanded) {
    const next = Boolean(expanded);
    const changed = notch.classList.contains('expanded') !== next;
    notch.classList.toggle('expanded', next);
    if (!changed) return;
    if (next) {
      // Re-expanded before the collapse finished: keep the OS window large.
      if (collapseNotifyTimer) {
        clearTimeout(collapseNotifyTimer);
        collapseNotifyTimer = null;
      }
      hoverListeners.forEach((fn) => fn(true));
    } else {
      // Let the CSS collapse transition finish before shrinking the OS
      // window, otherwise the window clips the animating notch.
      if (collapseNotifyTimer) clearTimeout(collapseNotifyTimer);
      collapseNotifyTimer = setTimeout(() => {
        collapseNotifyTimer = null;
        hoverListeners.forEach((fn) => fn(false));
      }, 300);
    }
  }

  function scheduleExpand() {
    if (expandTimer) clearTimeout(expandTimer);
    expandTimer = setTimeout(() => {
      expandTimer = null;
      setExpanded(true);
    }, 120);
  }

  notch.addEventListener('mouseenter', () => {
    if (collapseTimer) {
      clearTimeout(collapseTimer);
      collapseTimer = null;
    }
    if (collapseNotifyTimer) {
      clearTimeout(collapseNotifyTimer);
      collapseNotifyTimer = null;
    }
    scheduleExpand();
  });

  notch.addEventListener('mouseleave', () => {
    if (expandTimer) {
      clearTimeout(expandTimer);
      expandTimer = null;
    }
    if (collapseTimer) clearTimeout(collapseTimer);
    collapseTimer = setTimeout(() => {
      collapseTimer = null;
      setExpanded(false);
    }, 450);
  });

  notch.addEventListener('focusin', () => setExpanded(true));
  notch.addEventListener('focusout', (event) => {
    if (!notch.contains(event.relatedTarget)) setExpanded(false);
  });

  notch.addEventListener('keydown', (event) => {
    if (event.target !== notch) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      emitCommand('togglePlayPause');
    }
  });

  function formatTime(seconds) {
    const clamped = Math.max(0, Math.floor(Number(seconds) || 0));
    const hrs = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = clamped % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function formatTimePair(elapsed, duration) {
    const safeDur = Math.max(0, Number(duration) || 0);
    const safeElapsed = safeDur > 0 ? Math.min(Math.max(0, Number(elapsed) || 0), safeDur) : Math.max(0, Number(elapsed) || 0);
    return safeDur > 0 ? `${formatTime(safeElapsed)} / ${formatTime(safeDur)}` : formatTime(safeElapsed);
  }

  let karaokeText = '';
  let karaokeChars = [];

  function rebuildKaraokeSpans(text) {
    karaokeText = text;
    karaokeChars = [];
    const frag = document.createDocumentFragment();
    const chars = Array.from(text);
    let currentWord = null;
    const isSpaceChar = (ch) => /\s/.test(ch);
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const span = document.createElement('span');
      if (isSpaceChar(ch)) {
        currentWord = null;
        span.className = 'kch upcoming space';
        span.textContent = '\u00A0';
        span.setAttribute('data-i', String(i));
        frag.appendChild(span);
      } else {
        if (!currentWord) {
          currentWord = document.createElement('span');
          currentWord.className = 'kword';
          frag.appendChild(currentWord);
        }
        span.className = 'kch upcoming';
        span.textContent = ch;
        span.setAttribute('data-i', String(i));
        currentWord.appendChild(span);
      }
      karaokeChars.push(span);
    }
    mainLyric.replaceChildren(frag);
  }

  function scrollKaraokeToActive(active) {
    if (!active || !(mainLyric.scrollHeight > mainLyric.clientHeight + 1)) return;
    const box = mainLyric.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    if (rect.top < box.top - 1) {
      mainLyric.scrollTop -= (box.top - rect.top) + 3;
    } else if (rect.bottom > box.bottom + 1) {
      mainLyric.scrollTop += (rect.bottom - box.bottom) + 3;
    }
  }

  function renderKaraokeText(text, lineProgress) {
    const clean = text || '';
    if (!clean) {
      if (mainLyric.textContent !== '') mainLyric.textContent = '';
      karaokeText = '';
      karaokeChars = [];
      return;
    }
    // Stable per-letter spans: we update classes / progress, never rebuild DOM
    // per frame or flip between plain-text and span rendering (visible blinking).
    if (clean !== karaokeText || !karaokeChars.length || !mainLyric.contains(karaokeChars[0])) {
      rebuildKaraokeSpans(clean);
    }

    const letterSpans = karaokeChars.filter((span) => !span.classList.contains('space'));
    const spaceSpans = karaokeChars.filter((span) => span.classList.contains('space'));
    const len = letterSpans.length;
    const clamped = Math.min(1, Math.max(0, Number(lineProgress ?? 1)));
    const progressFloat = (Number.isFinite(clamped) ? clamped : 1) * len;
    const floor = Math.floor(progressFloat);
    const frac = progressFloat - floor;
    let activeSpan = null;

    for (let i = 0; i < len; i++) {
      const span = letterSpans[i];
      const sung = i < floor;
      const active = i === floor && floor < len;
      if (active) activeSpan = span;
      const preglow = i === floor + 1 && frac > 0.45;
      let cls = 'kch';
      if (sung) cls += ' sung';
      else if (active) cls += ' active';
      else cls += ' upcoming';
      if (preglow) cls += ' preglow';
      if (span.className !== cls) span.className = cls;
      if (active) {
        const pct = Math.round(frac * 100);
        span.style.setProperty('--letter-progress', `${pct}%`);
      } else if (sung) {
        span.style.setProperty('--letter-progress', '100%');
      } else {
        span.style.setProperty('--letter-progress', '0%');
      }
    }

    // Spaces inherit sung/upcoming only for clean sweep continuity; they do not
    // consume karaoke letter progress. This keeps word spacing stable.
    for (const span of spaceSpans) {
      const lettersBefore = karaokeChars.slice(0, karaokeChars.indexOf(span)).filter((s) => !s.classList.contains('space')).length;
      let cls = 'kch space';
      if (lettersBefore <= floor && lettersBefore < len) cls += ' sung';
      else cls += ' upcoming';
      if (span.className !== cls) span.className = cls;
      span.style.setProperty('--letter-progress', lettersBefore <= floor ? '100%' : '0%');
    }

    // Extremely long lines: shrink to minimum readable size first; if content
    // still exceeds the notch, scroll the internal karaoke viewport to keep
    // every letter reachable. Nothing is permanently clipped.
    if (clamped <= 0) mainLyric.scrollTop = 0;
    else if (clamped >= 1) mainLyric.scrollTop = mainLyric.scrollHeight;
    else scrollKaraokeToActive(activeSpan);
  }

  let backingKaraokeText = '';
  let backingKaraokeChars = [];

  function rebuildBackingKaraokeSpans(text) {
    backingKaraokeText = text;
    backingKaraokeChars = [];
    const frag = document.createDocumentFragment();
    const chars = Array.from(text);
    let currentWord = null;
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const span = document.createElement('span');
      if (/\s/.test(ch)) {
        currentWord = null;
        span.className = 'kch upcoming space';
        span.textContent = '\u00A0';
      } else {
        if (!currentWord) { currentWord = document.createElement('span'); currentWord.className = 'kword'; frag.appendChild(currentWord); }
        span.className = 'kch upcoming';
        span.textContent = ch;
      }
      backingKaraokeChars.push(span);
      if (/\s/.test(ch)) frag.appendChild(span);
      else currentWord.appendChild(span);
    }
    backingLyric.replaceChildren(frag);
  }

  function renderBackingKaraokeText(text, lineProgress) {
    const clean = String(text || '').trim();
    if (!clean) {
      backingLyric.replaceChildren();
      backingKaraokeText = '';
      backingKaraokeChars = [];
      backingLyric.hidden = true;
      return;
    }
    if (clean !== backingKaraokeText || !backingKaraokeChars.length || !backingLyric.contains(backingKaraokeChars[0])) {
      rebuildBackingKaraokeSpans(clean);
    }
    const letterSpans = backingKaraokeChars.filter((span) => !span.classList.contains('space'));
    const spaceSpans = backingKaraokeChars.filter((span) => span.classList.contains('space'));
    const len = letterSpans.length;
    const clamped = Math.min(1, Math.max(0, Number(lineProgress ?? 1)));
    const progressFloat = (Number.isFinite(clamped) ? clamped : 1) * len;
    const floor = Math.floor(progressFloat);
    const frac = progressFloat - floor;

    for (let i = 0; i < len; i++) {
      const span = letterSpans[i];
      let cls = 'kch';
      if (i < floor) cls += ' sung';
      else if (i === floor && floor < len) cls += ' active';
      else cls += ' upcoming';
      if (span.className !== cls) span.className = cls;
      const pct = i < floor ? 100 : (i === floor ? Math.round(frac * 100) : 0);
      span.style.setProperty('--letter-progress', `${pct}%`);
    }
    for (const span of spaceSpans) {
      const lettersBefore = backingKaraokeChars.slice(0, backingKaraokeChars.indexOf(span)).filter((s) => !s.classList.contains('space')).length;
      span.className = `kch space ${lettersBefore <= floor ? 'sung' : 'upcoming'}`;
    }
    backingLyric.hidden = false;
  }

  let lastFontSize = '';
  let lastFitKey = '';
  const MIN_FIT_PX = 7.5;
  const FIT_TOLERANCE_PX = 1.25;

  function numericPx(value, fallback = 0) {
    const num = parseFloat(String(value || ''));
    return Number.isFinite(num) ? num : fallback;
  }

  function maxLyricHeightPx(expanded) {
    const cs = window.getComputedStyle(mainLyric);
    const maxHeight = numericPx(cs.maxHeight, expanded ? 68 : 34);
    return maxHeight > 0 ? maxHeight : Number.POSITIVE_INFINITY;
  }

  function setMainFontPx(px) {
    mainLyric.style.fontSize = `${px.toFixed(2)}px`;
    backingLyric.style.fontSize = `${(px * 0.84).toFixed(2)}px`;
  }

  function clearLongWords() {
    mainLyric.querySelectorAll('.kword').forEach((word) => word.classList.remove('long-word'));
  }

  function measureIntrinsicWordWidth(word) {
    const clone = word.cloneNode(true);
    clone.classList.remove('long-word');
    clone.classList.remove('active', 'sung', 'upcoming', 'preglow');
    clone.querySelectorAll('.kch').forEach((letter) => { letter.className = 'kch'; });
    clone.style.position = 'absolute';
    clone.style.visibility = 'hidden';
    clone.style.pointerEvents = 'none';
    clone.style.maxWidth = 'none';
    clone.style.width = 'max-content';
    clone.style.whiteSpace = 'nowrap';
    clone.style.wordBreak = 'normal';
    clone.style.overflowWrap = 'normal';
    clone.style.left = '-9999px';
    clone.style.top = '-9999px';
    clone.style.transform = 'none';
    mainLyric.appendChild(clone);
    const width = clone.getBoundingClientRect().width || clone.scrollWidth || 0;
    clone.remove();
    return width;
  }

  function markLongWordsIfNeeded(needsFallbackBreak) {
    const available = Math.max(1, mainLyric.clientWidth || numericPx(window.getComputedStyle(mainLyric).width, 1));
    mainLyric.querySelectorAll('.kword').forEach((word) => {
      const renderedWidth = word.getBoundingClientRect().width;
      const intrinsicWidth = measureIntrinsicWordWidth(word);
      const tooWide = intrinsicWidth > available - 1 || renderedWidth > available - 1;
      word.classList.toggle('long-word', Boolean(needsFallbackBreak) || tooWide);
    });
  }

  function mainLyricFits(maxHeightPx) {
    if (!Number.isFinite(maxHeightPx)) return true;
    const contentHeight = mainLyric.scrollHeight || 0;
    return contentHeight <= maxHeightPx + FIT_TOLERANCE_PX;
  }

  function applyAutoFitFont(text, expanded, scaleFactor) {
    const raw = String(text || '');
    const len = raw.length;
    let base;
    if (len > 90) base = expanded ? 11.0 : 10.0;
    else if (len > 75) base = expanded ? 11.5 : 10.5;
    else if (len > 48) base = expanded ? 12.5 : 11.5;
    else base = expanded ? 13.5 : 12.5;

    const scale = Math.min(1.4, Math.max(0.7, Number(scaleFactor) || 1.0));
    const preferredPx = base * scale;
    const expandedKey = expanded ? 'expanded' : 'collapsed';
    const fitKey = `${raw}|${expandedKey}|${scale.toFixed(3)}|${mainLyric.clientWidth || 0}`;
    if (fitKey === lastFitKey && mainLyric.style.fontSize) return;

    clearLongWords();
    const maxHeightPx = maxLyricHeightPx(expanded);
    let chosenPx = preferredPx;

    // Fit long lines by shrinking, never by clipping. If a single word cannot
    // fit, enable inside-word fallback breaking at the last resort.
    if (Number.isFinite(maxHeightPx) && mainLyric.childNodes.length) {
      mainLyric.style.overflow = 'hidden';
      // First test preferred size.
      setMainFontPx(preferredPx);
      markLongWordsIfNeeded(false);
      if (!mainLyricFits(maxHeightPx)) {
        let lo = MIN_FIT_PX;
        let hi = preferredPx;
        let best = lo;
        // Smallest size check
        setMainFontPx(lo);
        markLongWordsIfNeeded(false);
        if (mainLyricFits(maxHeightPx)) {
          // Binary-search the largest readable font size that fits.
          for (let step = 0; step < 12; step++) {
            const mid = (lo + hi) / 2;
            setMainFontPx(mid);
            markLongWordsIfNeeded(false);
            if (mainLyricFits(maxHeightPx)) { best = mid; lo = mid; }
            else hi = mid;
          }
          chosenPx = Math.max(MIN_FIT_PX, best);
        } else {
          chosenPx = MIN_FIT_PX;
          // Keep inside-word breaking only for words that cannot fit on their own;
          // markLongWordsIfNeeded(true) would unnecessarily break ordinary words.
          markLongWordsIfNeeded(false);
        }
        setMainFontPx(chosenPx);
        markLongWordsIfNeeded(false);
      }
    } else {
      setMainFontPx(preferredPx);
      markLongWordsIfNeeded(false);
    }

    const size = `${chosenPx.toFixed(2)}px`;
    if (size !== lastFontSize) lastFontSize = size;
    lastFitKey = fitKey;
    // Keep backing vocal smaller than the lead but readable; actual `fitKey`
    // prevents per-frame layout churn.
    backingLyric.style.fontSize = `${(chosenPx * 0.84).toFixed(2)}px`;
  }

  function update(state = {}) {
    if (state.style) {
      notch.classList.remove('style-attached', 'style-floating', 'style-strip');
      if (state.style === 'floatingIsland') notch.classList.add('style-floating');
      else if (state.style === 'edgeDockStrip') notch.classList.add('style-strip');
      else notch.classList.add('style-attached');
    }

    // Pure OLED black background is preserved unconditionally; album accent applies strictly to text & indicators
    const rootStyle = document.documentElement.style;
    if (state.accentColor) {
      rootStyle.setProperty('--notch-accent', state.accentColor);
    }
    if (state.backingColor) {
      rootStyle.setProperty('--notch-backing', state.backingColor);
    }
    if (state.textColor) {
      rootStyle.setProperty('--notch-text', state.textColor);
    }
    if (state.animationCurveCss) {
      rootStyle.setProperty('--notch-ease', state.animationCurveCss);
    } else {
      rootStyle.setProperty('--notch-ease', 'cubic-bezier(0.22, 1, 0.36, 1)');
    }
    // M5 intonation-reactive karaoke choreography; safe calm baseline if audio unavailable.
    rootStyle.setProperty('--syllable-lift', `${Math.max(0, Number(state.syllableLiftPx) || 1.4).toFixed(3)}px`);
    rootStyle.setProperty('--syllable-scale', `${Math.max(0.9, Number(state.syllableScale) || 1.04).toFixed(4)}`);
    rootStyle.setProperty('--vocal-glow', `${Math.max(0, Number(state.vocalGlow) || 0.35).toFixed(4)}`);
    rootStyle.setProperty('--pitch-scale', `${Math.max(0.9, Number(state.pitchScale) || 1.0).toFixed(4)}`);

    // Customization classes (macOS-style studio options)
    notch.classList.toggle('align-left', state.alignment === 'left');
    notch.classList.toggle('align-center', state.alignment !== 'left');
    notch.classList.toggle('font-serif', state.fontFamily === 'serif');
    notch.classList.toggle('font-rounded', state.fontFamily === 'rounded');
    notch.classList.toggle('font-monospace', state.fontFamily === 'monospace');
    notch.classList.toggle('font-system', !state.fontFamily || state.fontFamily === 'system');
    notch.classList.toggle('reduce-motion', Boolean(state.reduceMotion));
    notch.classList.toggle('line-transition', Boolean(state.lineTransitions));

    const mainText = state.mainText || '';
    if (mainText !== lastMainSignature) {
      const hadPrevious = Boolean(lastMainSignature) && mainLyric.querySelectorAll('.kch').length > 0;
      const animated = Boolean(state.lineTransitions) && Boolean(mainText) && !state.reduceMotion;
      if (animated) {
        // dual-layer outgoing cross-dissolve: snapshot old line, animate it out
        if (hadPrevious) {
          const outgoing = document.createElement('p');
          outgoing.className = 'lyric-outgoing';
          outgoing.setAttribute('aria-hidden', 'true');
          // copy current letter spans into the outgoing layer
          for (const node of Array.from(mainLyric.childNodes)) outgoing.appendChild(node.cloneNode(true));
          outgoing.style.fontSize = mainLyric.style.fontSize;
          // attach inside the lyrics column, above the incoming line
          const lyricsCol = mainLyric.parentNode;
          if (lyricsCol) {
            const stale = lyricsCol.querySelectorAll('.lyric-outgoing');
            stale.forEach((n) => n.remove());
            lyricsCol.appendChild(outgoing);
            const removeOutgoing = () => { outgoing.remove(); };
            outgoing.addEventListener('animationend', removeOutgoing, { once: true });
            setTimeout(removeOutgoing, 320);
          }
        }
        // restart a smooth incoming fade + lift on line change (only when enabled)
        mainLyric.classList.remove('line-enter');
        void mainLyric.offsetWidth;
        mainLyric.classList.add('line-enter');
      }
      lastMainSignature = mainText;
    }
    renderKaraokeText(mainText, state.renderedLineProgress ?? state.lineProgress);

    const backing = (state.backingText || '').trim();
    const animatedLine = Boolean(state.lineTransitions) && !state.reduceMotion;
    if (backing !== lastBackingSignature) {
      if (animatedLine && backing) {
        backingLyric.classList.remove('backing-enter');
        void backingLyric.offsetWidth;
        backingLyric.classList.add('backing-enter');
      }
      lastBackingSignature = backing;
    }
    renderBackingKaraokeText(backing, state.backingRenderedLineProgress ?? state.lineProgress ?? 1);
    applyAutoFitFont(mainText, notch.classList.contains('expanded'), state.fontScale);

    trackTitle.textContent = state.title || state.trackTitle || '';
    const subParts = [state.artist, state.album].map((s) => (s || '').trim()).filter(Boolean);
    artistAlbum.textContent = subParts.join(' · ');

    timeReadout.textContent = formatTimePair(state.elapsedTime, state.duration);

    const playing = Boolean(state.isPlaying);
    playPause.innerHTML = playing ? '&#10074;&#10074;' : '&#9654;';
    playPause.setAttribute('aria-label', playing ? 'Pause' : 'Play');

    const progress = Math.min(1, Math.max(0, Number(state.progress ?? state.songProgress ?? 0)));
    const pct = `${(progress * 100).toFixed(2)}%`;
    progressFill.style.width = pct;
    progressBead.style.left = pct;
    progressBead.style.opacity = progress > 0.002 ? '1' : '0';

    if (state.artworkUrl) {
      if (artwork.getAttribute('src') !== state.artworkUrl) {
        artwork.src = state.artworkUrl;
      }
      artwork.classList.add('has-image');
    } else {
      artwork.removeAttribute('src');
      artwork.classList.remove('has-image');
    }
  }

  window.addEventListener('message', (event) => {
    if (!event.data || event.data.source !== 'notchlyrics') return;
    if (event.data.type === 'state') update(event.data.state || event.data.payload || event.data);
  });

  window.NotchLyrics = {
    update,
    setExpanded,
    onCommand(listener) { commands.add(listener); return () => commands.delete(listener); },
    onHoverChange(listener) { hoverListeners.add(listener); return () => hoverListeners.delete(listener); },
    emitCommand,
    formatTimePair
  };
})();

