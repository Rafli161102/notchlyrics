(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.NotchLyricsTiming = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Finds the greatest index i with lines[i].time <= elapsed, or -1.
   * Uses O(1) hint-cursor verification before falling back to binary search.
   */
  function findActiveLineIndex(lines, elapsed, hintIndex = -1) {
    if (!Array.isArray(lines) || !lines.length) return -1;
    if (elapsed < lines[0].time) return -1;

    if (Number.isInteger(hintIndex) && hintIndex >= 0 && hintIndex < lines.length) {
      if (lines[hintIndex].time <= elapsed) {
        if (hintIndex + 1 >= lines.length || lines[hintIndex + 1].time > elapsed) {
          return hintIndex;
        }
        if (lines[hintIndex + 1].time <= elapsed && (hintIndex + 2 >= lines.length || lines[hintIndex + 2].time > elapsed)) {
          return hintIndex + 1;
        }
      }
    }

    let low = 0;
    let high = lines.length - 1;
    let found = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lines[mid].time <= elapsed) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return found;
  }

  function computeLineProgress(line, elapsed, nextLineTime, wordSpeedScale = 1.0, timeShiftSeconds = 0) {
    if (!line) return 1;
    const speed = Math.min(2.2, Math.max(0.4, Number(wordSpeedScale) || 1.0));
    const sourceWords = (Array.isArray(line.renderedWords) && line.renderedWords.length)
      ? line.renderedWords
      : ((Array.isArray(line.mainWords) && line.mainWords.length) ? line.mainWords : line.words);
    if (sourceWords && sourceWords.length) {
      const totalChars = Math.max(1, sourceWords.reduce((acc, w) => acc + renderedCharCount(w.text || ''), 0));
      const effElapsed = line.time + (elapsed - line.time) * speed + (Number(timeShiftSeconds) || 0);
      let before = 0;
      for (let i = 0; i < sourceWords.length; i++) {
        const w = sourceWords[i];
        const end = w.time + Math.max(0.07, w.duration);
        if (effElapsed < w.time) return before / totalChars;
        if (effElapsed <= end) {
          const frac = (effElapsed - w.time) / Math.max(0.07, w.duration);
          return Math.min(1, Math.max(0, (before + frac * renderedCharCount(w.text || '')) / totalChars));
        }
        if (i + 1 < sourceWords.length && effElapsed < sourceWords[i + 1].time) {
          return (before + renderedCharCount(w.text || '')) / totalChars;
        }
        before += renderedCharCount(w.text || '');
      }
      return 1;
    }
    const effectiveEnd = (typeof line.endTime === 'number' && Number.isFinite(line.endTime)) ? line.endTime : nextLineTime;
    const gap = Math.max(0.5, effectiveEnd - line.time);
    const span = Math.min(gap * 0.86, Math.max(0.75, (line.mainText || '').length * 0.078)) / speed;
    return Math.min(1, Math.max(0, (elapsed - line.time) / Math.max(0.35, span)));
  }

  function renderedCharCount(text) {
    return Array.from(String(text || '')).filter((ch) => !/\s/.test(ch)).length;
  }

  function renderedWordLengths(text) {
    return String(text || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => Math.max(1, renderedCharCount(word)));
  }

  function rawWordLengths(words) {
    return (words || []).map((w) => Math.max(1, renderedCharCount(w.text || '')));
  }

  /**
   * Like computeLineProgress, but returns progress across rendered letters in
   * line.mainText. This matters when NetEase YRC has raw Japanese words but
   * mainText has been romanized, or when Kuroshiro inserts spaces between words.
   */
  function computeRenderedLineProgress(line, elapsed, nextLineTime, wordSpeedScale = 1.0, timeShiftSeconds = 0) {
    if (!line) return 1;
    if (!(line.words && line.words.length)) return computeLineProgress(line, elapsed, nextLineTime, wordSpeedScale, timeShiftSeconds);
    const sourceWords = (Array.isArray(line.renderedWords) && line.renderedWords.length)
      ? line.renderedWords
      : ((Array.isArray(line.mainWords) && line.mainWords.length) ? line.mainWords : line.words);
    if (!(sourceWords && sourceWords.length)) return computeLineProgress(line, elapsed, nextLineTime, wordSpeedScale, timeShiftSeconds);
    const speed = Math.min(2.2, Math.max(0.4, Number(wordSpeedScale) || 1.0));
    const effElapsed = line.time + (elapsed - line.time) * speed + (Number(timeShiftSeconds) || 0);

    const rawWeights = rawWordLengths(sourceWords);
    const rawTotal = Math.max(1, rawWeights.reduce((a, b) => a + b, 0));
    const renderedParts = renderedWordLengths(line.mainText || '');
    const renderedActualTotal = renderedParts.reduce((a, b) => a + b, 0);
    let renderedWeights;
    if (renderedParts.length === rawWeights.length) {
      renderedWeights = renderedParts;
    } else if (renderedActualTotal > 0) {
      const scale = renderedActualTotal / rawTotal;
      renderedWeights = rawWeights.map((w) => w * scale);
    } else {
      renderedWeights = rawWeights.slice();
    }
    const renderedTotal = Math.max(1, renderedWeights.reduce((a, b) => a + b, 0));

    let beforeRendered = 0;
    for (let i = 0; i < sourceWords.length; i++) {
      const w = sourceWords[i];
      const renderedWordLen = renderedWeights[i] || rawWeights[i] || 1;
      const end = w.time + Math.max(0.07, w.duration);
      if (effElapsed < w.time) return Math.min(1, Math.max(0, beforeRendered / renderedTotal));
      if (effElapsed <= end) {
        const frac = (effElapsed - w.time) / Math.max(0.07, w.duration);
        const value = (beforeRendered + Math.min(1, Math.max(0, frac)) * renderedWordLen) / renderedTotal;
        return Math.min(1, Math.max(0, value));
      }
      if (i + 1 < sourceWords.length && effElapsed < sourceWords[i + 1].time) {
        return Math.min(1, Math.max(0, (beforeRendered + renderedWordLen) / renderedTotal));
      }
      beforeRendered += renderedWordLen;
    }
    return 1;
  }

  function computeBackingLineProgress(line, elapsed, nextLineTime, wordSpeedScale = 1.0, backingOffsetSeconds = 0) {
    if (!line || !String(line.backingText || '').trim()) return 1;
    const backingText = String(line.backingText || '').trim();
    const backingWords = Array.isArray(line.backingWords) && line.backingWords.length ? line.backingWords : [];
    const speed = Math.min(2.2, Math.max(0.4, Number(wordSpeedScale) || 1.0));
    const shift = Number(backingOffsetSeconds) || 0;

    if (backingWords.length) {
      const synthetic = {
        ...line,
        mainText: backingText,
        backingText: '',
        words: backingWords,
        mainWords: backingWords,
        renderedWords: undefined,
        endTime: (typeof line.endTime === 'number' && Number.isFinite(line.endTime)) ? line.endTime : nextLineTime
      };
      return computeRenderedLineProgress(synthetic, elapsed, nextLineTime, speed, shift);
    }

    // No independently timed backing words in this source; render backing
    // alongside the main line, with an optional backing-vocal shift.
    const synthetic = { ...line, mainText: backingText, words: [], mainWords: [], renderedWords: undefined };
    return computeLineProgress(synthetic, elapsed, nextLineTime, speed, shift);
  }

  function computeFrameState(snapshot, rawElapsed, hintIndex = -1) {
    const safeRaw = Math.max(0, Number(rawElapsed) || 0);
    const duration = Math.max(0, Number(snapshot?.duration) || 0);
    const manualOffset = Number(snapshot?.manualOffsetSeconds) || 0;
    const playingLead = snapshot?.isPlaying ? 0.11 : 0;
    const elapsed = safeRaw + playingLead + manualOffset;
    const lines = Array.isArray(snapshot?.lines) ? snapshot.lines : [];

    let lineIndex = -1;
    let mainText = snapshot?.idleText || '';
    let backingText = '';
    let lineProgress = 1;
    let renderedLineProgress = 1;
    let backingRenderedLineProgress = 1;

    if (lines.length) {
      lineIndex = findActiveLineIndex(lines, elapsed, hintIndex);
      if (lineIndex >= 0) {
        const cur = lines[lineIndex];
        const nextTime = lineIndex + 1 < lines.length
          ? lines[lineIndex + 1].time
          : (duration > cur.time ? duration : cur.time + 5);
        mainText = cur.mainText || '';
        backingText = cur.backingText || '';
        lineProgress = computeLineProgress(cur, elapsed, nextTime, snapshot?.wordSpeedScale ?? 1.0);
        renderedLineProgress = computeRenderedLineProgress(cur, elapsed, nextTime, snapshot?.wordSpeedScale ?? 1.0);
        backingRenderedLineProgress = computeBackingLineProgress(
          cur,
          elapsed,
          nextTime,
          snapshot?.wordSpeedScale ?? 1.0,
          snapshot?.backingOffsetSeconds ?? 0
        );
      } else {
        mainText = snapshot?.trackTitle || mainText;
        lineProgress = 0;
        renderedLineProgress = 0;
        backingRenderedLineProgress = 0;
      }
    }

    const songProgress = duration > 0 ? Math.min(1, Math.max(0, safeRaw / duration)) : 0;
    return {
      lineIndex,
      mainText,
      backingText,
      lineProgress,
      renderedLineProgress,
      backingRenderedLineProgress,
      songProgress,
      elapsedTime: safeRaw
    };
  }

  return {
    findActiveLineIndex,
    computeLineProgress,
    computeRenderedLineProgress,
    computeBackingLineProgress,
    computeFrameState
  };
}));
