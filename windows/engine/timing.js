'use strict';

const { partitionParentheticalBackingWords } = require('./text');

// Word-level timing synthesis for lines that only have line-level timestamps.
// Ported from the Swift core (`synthesizeWordTimings`/`buildWeightedWords`) so
// the Windows renderer can sweep karaoke per word instead of a rough line span:
// - weights words by syllable-ish cost (CJK chars count ~1.9x a latin char),
// - calibrates a song-wide seconds-per-unit cadence from well-paced lines,
// - leaves a breath margin before the next line and real pauses after
//   commas/semicolons,
// - keeps any word timings a source already provided, and synthesizes an
//   independent window for backing vocals when they exist.

const PAUSE_CHARS = /[,;、]|\.\.\./;
const FUNCTION_WORDS = new Set(['the', 'a', 'an', 'to', 'in', 'on', 'of', 'and', 'di', 'ke', 'yang', 'dan', 'ni', 'no', 'wa', 'ga', 'o', 'e']);

function isCjkCharacter(ch) {
  const cp = ch.codePointAt(0);
  return (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0x1100 && cp <= 0x11ff) ||
    (cp >= 0x20000 && cp <= 0x323af);
}

function weightedUnits(text) {
  const str = String(text || '');
  let cjkCount = 0;
  for (const ch of str) {
    if (isCjkCharacter(ch)) cjkCount++;
  }
  const latinCount = Math.max(0, [...str].length - cjkCount);
  return cjkCount * 1.9 + latinCount;
}

function tokenizeWords(text) {
  const tokens = [];
  let current = '';
  const flush = () => {
    if (current) tokens.push(current);
    current = '';
  };

  for (const ch of Array.from(String(text || ''))) {
    if (/\s/u.test(ch)) {
      flush();
      if (tokens.length) tokens[tokens.length - 1] += ch;
      continue;
    }
    if (isCjkCharacter(ch)) {
      flush();
      tokens.push(ch);
      continue;
    }
    if (/\p{M}/u.test(ch) && tokens.length && isCjkCharacter(Array.from(tokens[tokens.length - 1]).pop() || '')) {
      tokens[tokens.length - 1] += ch;
      continue;
    }
    if (/[\p{P}\p{S}]/u.test(ch) && !current && tokens.length &&
        Array.from(tokens[tokens.length - 1]).some(isCjkCharacter)) {
      tokens[tokens.length - 1] += ch;
      continue;
    }
    current += ch;
  }
  flush();
  return tokens;
}

function buildWeightedWords(text, start, duration) {
  const str = String(text || '');
  if (!str) return [];
  const tokens = tokenizeWords(str);
  if (!tokens.length) return [];

  const weights = tokens.map((tok, idx) => {
    const lower = tok.trim().toLowerCase();
    const alpha = [...tok].filter((ch) => /\p{L}|\p{N}/u.test(ch)).length;
    const vowelCount = (tok.match(/[aeiouy]/gi) || []).length;
    const paceMult = FUNCTION_WORDS.has(lower) ? 0.74 : (idx + 1 === tokens.length ? 1.25 : 1.0);
    const base = alpha + vowelCount * 0.22;
    return Math.max(1.0, base * paceMult);
  });

  const pauseSlots = tokens.map((tok, idx) => {
    if (idx + 1 >= tokens.length) return 0;
    return PAUSE_CHARS.test(tok) ? Math.min(0.24, duration * 0.12) : 0;
  });
  const totalPauses = pauseSlots.reduce((a, b) => a + b, 0);
  const activeSingDuration = Math.max(0.35, duration - totalPauses);
  const totalWeight = Math.max(1.0, weights.reduce((a, b) => a + b, 0));

  let cursor = start;
  const wordTimings = [];
  for (let i = 0; i < tokens.length; i++) {
    const dur = Math.max(0.08, (weights[i] / totalWeight) * activeSingDuration);
    wordTimings.push({ time: cursor, duration: dur, text: tokens[i] });
    cursor += dur + pauseSlots[i];
  }
  return wordTimings;
}

function synthesizeWordTimings(lines) {
  if (!Array.isArray(lines) || !lines.length) return lines || [];

  // Median vocal unit duration across normal-paced lines in this song.
  const unitRates = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const gap = (Number(lines[i + 1].time) || 0) - (Number(lines[i].time) || 0);
    if (!(gap >= 0.8 && gap <= 4.5)) continue;
    const units = weightedUnits(lines[i].mainText);
    if (units < 4.0) continue;
    const rate = Math.min(0.145, Math.max(0.042, (gap * 0.82) / units));
    unitRates.push(rate);
  }
  unitRates.sort((a, b) => a - b);
  const rawMedianRate = unitRates.length ? unitRates[Math.floor(unitRates.length / 2)] : 0.078;
  const trackSecPerUnit = Math.min(0.130, Math.max(0.048, rawMedianRate));

  return lines.map((line, idx) => {
    const lineTime = Number(line.time) || 0;
    const nextTime = (idx + 1 < lines.length) ? (Number(lines[idx + 1].time) || 0) : (lineTime + 4.5);
    const gap = Math.max(0.6, nextTime - lineTime);

    const units = weightedUnits(line.mainText);
    const speechEst = line.mainText ? Math.max(0.65, units * trackSecPerUnit) : 0;
    const breathMargin = gap >= 4.0 ? Math.min(1.25, gap * 0.28) : Math.min(0.38, Math.max(0.14, gap * 0.12));
    const maxWindow = Math.max(0.50, gap - breathMargin);
    const targetSpan = gap > 3.6
      ? Math.min(maxWindow, Math.max(speechEst, 1.40))
      : Math.min(maxWindow, Math.max(speechEst * 0.96, gap * 0.64));
    const computedMainEnd = (typeof line.endTime === 'number' && Number.isFinite(line.endTime))
      ? Math.min(maxWindow + lineTime, Math.max(lineTime + 0.5, line.endTime))
      : lineTime + targetSpan;

    const combinedWords = Array.isArray(line.words) ? line.words : [];
    const explicitMainWords = Array.isArray(line.mainWords) ? line.mainWords : [];
    let existingMainWords = explicitMainWords.length ? explicitMainWords : combinedWords;
    let existingBackingWords = Array.isArray(line.backingWords) ? line.backingWords : [];
    if (!explicitMainWords.length && line.backingText && combinedWords.length) {
      const partitioned = partitionParentheticalBackingWords(combinedWords);
      if (partitioned.backing.length) {
        existingMainWords = partitioned.main;
        if (!existingBackingWords.length) existingBackingWords = partitioned.backing;
      }
    }
    const mainWords = existingMainWords.length
      ? existingMainWords
      : buildWeightedWords(line.mainText, lineTime, Math.max(0.5, computedMainEnd - lineTime));

    let backStart = line.backingTime;
    let backEnd = line.backingEndTime;
    let backWords = existingBackingWords;

    if (line.backingText) {
      const bgUnits = weightedUnits(line.backingText);
      const unitRate = Math.min(0.115, Math.max(0.055, trackSecPerUnit * 1.05));
      const estBackDur = Math.max(0.60, Math.min(gap * 0.78, bgUnits * unitRate));
      if (backStart == null) {
        if (line.backingIsSuffix && line.mainText) {
          // Call-and-response / echo: enter after the lead peaks, leaving room to finish.
          const anchor = lineTime + Math.min(gap * 0.50, Math.max(0.55, (computedMainEnd - lineTime) * 0.58));
          backStart = Math.min(anchor, Math.max(lineTime + 0.35, nextTime - estBackDur - 0.08));
        } else {
          // Unison / chorus backing: lock to the lead vocal onset.
          backStart = lineTime;
        }
      }
      const bs = backStart == null ? lineTime : backStart;
      if (backEnd == null) backEnd = Math.min(nextTime - 0.05, bs + estBackDur);
      if (!backWords.length) {
        const be = Math.max(bs + 0.35, backEnd == null ? bs + estBackDur : backEnd);
        backWords = buildWeightedWords(line.backingText, bs, be - bs);
      }
    }

    return {
      ...line,
      endTime: computedMainEnd,
      backingTime: backStart,
      backingEndTime: backEnd,
      words: mainWords,
      mainWords: mainWords.length ? mainWords : line.mainWords,
      backingWords: backWords.length ? backWords : line.backingWords
    };
  });
}

module.exports = {
  synthesizeWordTimings,
  buildWeightedWords,
  weightedUnits,
  tokenizeWords
};
