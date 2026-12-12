'use strict';

const LETTER_RE = /[\p{L}\p{N}\p{M}]/u;
const JAPANESE_RE = /[\u3040-\u30FF\u3400-\u9FFF\uFF66-\uFF9D]/;

function countLetters(word) {
  return Array.from(String(word || '')).filter((ch) => LETTER_RE.test(ch)).length;
}

function renderedWordLengths(text) {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => countLetters(word));
}

function hasJapanese(text) {
  return JAPANESE_RE.test(String(text || ''));
}

function recombineRomajiVerbSpaces(text) {
  let s = String(text || '');
  if (!s) return s;

  // Kuroshiro `mode:"spaced"` sometimes inserts spaces between verbal
  // morphemes. Remove only spaces; never change letters, readings, macrons or
  // word accuracy. Patterns are deliberately narrow verb-ending recombinations.
  const ordered = [
    // te-form + helper verb endings
    [/\bki te ki ta\b/gi, 'kite kita'],
    [/\bki te ki te\b/gi, 'kite kite'],
    [/\bki te i ta\b/gi, 'kiteita'],
    [/\b([a-z]*te) ki ta\b/gi, '$1kita'],
    [/\b([a-z]*te) ki te\b/gi, '$1kite'],
    [/\b([a-z]*te) i ta\b/gi, '$1ita'],
    [/\b([a-z]*te) i te\b/gi, '$1ite'],
    [/\bte i ta\b/gi, 'teita'],
    [/\bte i te\b/gi, 'teite'],
    [/\b([a-z]*te) i\b/gi, '$1i'],
    // common verbal contractions
    [/\bi ra re ru\b/gi, 'irareru'],
    [/\bi rareru\b/gi, 'irareru'],
    // plain inflections inserted by the tokenizer
    [/\bkii te\b/gi, 'kiite'],
    [/\bkii ta\b/gi, 'kiita'],
    [/\bkai te\b/gi, 'kaite'],
    [/\bkai ta\b/gi, 'kaita'],
    [/\btabe te\b/gi, 'tabete'],
    [/\btabe ta\b/gi, 'tabeta'],
    [/\bnon de\b/gi, 'nonde'],
    [/\bnon da\b/gi, 'nonda'],
    [/\byon de\b/gi, 'yonde'],
    [/\byon da\b/gi, 'yonda'],
    [/\bhanashi te\b/gi, 'hanashite'],
    [/\bhanashi ta\b/gi, 'hanashita'],
    [/\bki ta\b/gi, 'kita'],
    [/\bki te\b/gi, 'kite'],
    [/\bshi ta\b/gi, 'shita'],
    [/\bshi te\b/gi, 'shite'],
    [/\bchi ta\b/gi, 'chita'],
    [/\bchi te\b/gi, 'chite'],
    [/\bni ta\b/gi, 'nita'],
    [/\bni te\b/gi, 'nite'],
    [/\bmi ta\b/gi, 'mita'],
    [/\bmi te\b/gi, 'mite'],
    [/\bri ta\b/gi, 'rita'],
    [/\bri te\b/gi, 'rite'],
    [/\bgi ta\b/gi, 'gita'],
    [/\bgi te\b/gi, 'gite'],
    [/\bji ta\b/gi, 'jita'],
    [/\bji te\b/gi, 'jite'],
    [/\bbi ta\b/gi, 'bita'],
    [/\bbi te\b/gi, 'bite'],
    [/\bpi ta\b/gi, 'pita'],
    [/\bpi te\b/gi, 'pite'],
    [/\bi ta\b/gi, 'ita'],
    [/\bi te\b/gi, 'ite'],
    // めた / めて type endings observed in Kuroshiro output
    [/\b([a-z]*me) ta\b/gi, '$1ta'],
    [/\b([a-z]*me) te\b/gi, '$1te']
  ];

  let prev;
  do {
    prev = s;
    for (const [re, replacement] of ordered) s = s.replace(re, replacement);
  } while (s !== prev);

  return s;
}

function formatRomajiSpacing(text) {
  let s = String(text || '')
    .replace(/\uFEFF/g, '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';

  s = recombineRomajiVerbSpaces(s);

  // Spacing hygiene without rewriting romaji readings.
  s = s.replace(/\s+([,.;:!?。、，．！？；：])/g, '$1');
  s = s.replace(/([,.;:!?。、，．！？；：])(?=\S)/g, '$1 ');
  s = s.replace(/([,.;:!?。、，．！？；：])\s+/g, '$1 ');
  s = s.replace(/\s+\]/g, ']').replace(/\[\s+/g, '[');
  s = s.replace(/\s+\)/g, ')').replace(/\(\s+/g, '(');
  s = s.replace(/\s{2,}/g, ' ').trim();
  return s;
}

function phoneticKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[āâăáàä]/g, 'a')
    .replace(/[īîíìïĭ]/g, 'i')
    .replace(/[ūûúùüŭ]/g, 'u')
    .replace(/[ēêéèë]/g, 'e')
    .replace(/[ōôóòöõ]/g, 'o')
    .replace(/ū/g, 'u')
    .replace(/[āēīōū]/g, 'a')
    .replace(/[’']/g, '')
    .replace(/[\s\-_·・]/g, '')
    .replace(/[.,!?;:'"()[\]{}…。、，．！？；：]/g, '')
    .trim();
}

function spacingScore(text) {
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return -999;
  const letters = renderedWordLengths(text).reduce((a, b) => a + b, 0);
  const short = tokens.filter((word) => countLetters(word) <= 2).length;
  const tiny = tokens.filter((word) => countLetters(word) <= 1).length;
  const avg = letters / tokens.length;
  // Prefer readable word-level spacing over per-mora spaces.
  return avg * 8 - short * 3 - tiny * 4 + Math.min(letters, 30) * 0.03;
}

function looksMoraSpaced(text) {
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 4) return false;
  const letters = renderedWordLengths(text).reduce((a, b) => a + b, 0);
  const shortRatio = tokens.filter((word) => countLetters(word) <= 2).length / tokens.length;
  return shortRatio > 0.55 && tokens.length >= letters * 0.32;
}

function pickRomajiCandidate(sourceCandidate, generatedCandidate) {
  const source = formatRomajiSpacing(sourceCandidate);
  const generated = formatRomajiSpacing(generatedCandidate);
  if (!source) return generated;
  if (!generated) return source;

  // NetEase romalrc is often mora-by-mora (`sa i go`, `kii te`). Kuroshiro's
  // tokenizer/spaced output usually has natural word boundaries (`saigo`, `kiite`).
  if (looksMoraSpaced(source)) {
    return generated;
  }

  const sourceScore = spacingScore(source);
  const generatedScore = spacingScore(generated);
  const sourceKey = phoneticKey(source);
  const generatedKey = phoneticKey(generated);
  const sameReading = sourceKey && generatedKey && sourceKey === generatedKey;

  if (sameReading && generatedScore >= sourceScore - 0.25) return generated;
  return source;
}

module.exports = {
  LETTER_RE,
  JAPANESE_RE,
  hasJapanese,
  countLetters,
  renderedWordLengths,
  formatRomajiSpacing,
  recombineRomajiVerbSpaces,
  looksMoraSpaced,
  spacingScore,
  phoneticKey,
  pickRomajiCandidate
};
