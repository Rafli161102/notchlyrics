'use strict';

// YRC / enhanced-LRC / LRC parsing.

const { splitMainAndBacking, partitionParentheticalBackingWords } = require('./text');

function parseYRC(yrc) {
  const headerRe = /^\[(\d+),(\d+)\]/;
  const wordRe = /\((\d+),(\d+),\d+\)(.*?)(?=\(\d+,\d+,\d+\)|$)/g;
  const credits = ['作词', '作曲', '编曲', '制作人', '混音', '母带', '和声', '吉他', '贝斯', '鼓', '录音'];
  const result = [];

  for (const rawLine of String(yrc || '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('{')) continue;
    const hMatch = trimmed.match(headerRe);
    if (!hMatch) continue;
    const body = trimmed.slice(hMatch[0].length);
    const words = [];
    wordRe.lastIndex = 0;
    let m;
    while ((m = wordRe.exec(body)) !== null) {
      if (m[3]) {
        words.push({ time: Number(m[1]) / 1000, duration: Math.max(0.05, Number(m[2]) / 1000), text: m[3] });
      }
    }
    if (!words.length) continue;
    const joined = words.map((w) => w.text).join('').trim();
    if (!joined || credits.some((c) => joined.startsWith(c))) continue;
    const split = splitMainAndBacking(joined);
    let mainWords = words;
    let backingWords = [];
    if (split.backing) {
      const partitioned = partitionParentheticalBackingWords(words);
      mainWords = partitioned.main;
      backingWords = partitioned.backing;
    }
    result.push({
      time: words[0].time,
      endTime: words[words.length - 1].time + words[words.length - 1].duration,
      mainText: split.main,
      backingText: split.backing,
      backingIsSuffix: split.backingIsSuffix,
      words,
      mainWords: mainWords.length ? mainWords : undefined,
      backingWords: backingWords.length ? backingWords : undefined
    });
  }
  return result.sort((a, b) => a.time - b.time);
}

function parseEnhancedLRCWords(lineTime, rawText, nextEntryTime) {
  const tagRe = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;
  const tags = [...String(rawText || '').matchAll(tagRe)];
  if (!tags.length) return [];

  const segments = [];
  const prefix = rawText.slice(0, tags[0].index);
  const toSeconds = (m) => {
    const fracStr = m[3] || '';
    const div = fracStr.length === 3 ? 1000 : (fracStr.length === 2 ? 100 : 10);
    return Number(m[1]) * 60 + Number(m[2]) + (fracStr ? Number(fracStr) / div : 0);
  };

  const firstTagTime = toSeconds(tags[0]);
  if (prefix) {
    segments.push({ time: lineTime, nextTime: firstTagTime, text: prefix });
  }
  for (let i = 0; i < tags.length; i++) {
    const start = toSeconds(tags[i]);
    const textStart = tags[i].index + tags[i][0].length;
    const textEnd = (i + 1 < tags.length) ? tags[i + 1].index : rawText.length;
    const segText = rawText.slice(textStart, textEnd);
    const nextT = (i + 1 < tags.length) ? toSeconds(tags[i + 1]) : null;
    if (segText) {
      segments.push({ time: start, nextTime: nextT, text: segText });
    }
  }

  return segments.map((seg, idx) => {
    let dur = 0.35;
    if (seg.nextTime !== null && seg.nextTime > seg.time) {
      dur = seg.nextTime - seg.time;
    } else if (typeof nextEntryTime === 'number' && nextEntryTime > seg.time) {
      dur = Math.min(nextEntryTime - seg.time, Math.max(0.25, seg.text.trim().length * 0.09));
    } else {
      dur = Math.max(0.22, seg.text.trim().length * 0.09);
    }
    return {
      time: seg.time,
      duration: Math.max(0.05, dur),
      text: seg.text
    };
  });
}

const CREDIT_LINE_RE = /^(作词|作曲|编曲|制作人|混音|母带|和声|吉他|贝斯|鼓|录音|词|曲|歌词|翻译|出品|监制)\s*[:：]/;

function isCreditLine(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  return CREDIT_LINE_RE.test(t);
}

function parseLRC(lrc) {
  const timeRe = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const entries = [];
  for (const rawLine of String(lrc || '').split(/\r?\n/)) {
    const matches = [...rawLine.matchAll(timeRe)];
    if (!matches.length) continue;
    const last = matches[matches.length - 1];
    const text = rawLine.slice(last.index + last[0].length).trim();
    if (isCreditLine(text)) continue;
    const isBreak = text.length === 0;
    for (const m of matches) {
      const fracStr = m[3] || '';
      const div = fracStr.length === 3 ? 1000 : (fracStr.length === 2 ? 100 : 10);
      const t = Number(m[1]) * 60 + Number(m[2]) + (fracStr ? Number(fracStr) / div : 0);
      entries.push({ time: t, text, isBreak });
    }
  }
  entries.sort((a, b) => a.time - b.time);
  const parsed = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.isBreak) {
      if (parsed.length > 0 && parsed[parsed.length - 1].endTime == null) {
        const prev = parsed[parsed.length - 1];
        prev.endTime = Math.max(prev.time + 0.35, entry.time);
      }
      continue;
    }
    const nextEntryTime = (i + 1 < entries.length) ? entries[i + 1].time : null;
    const words = parseEnhancedLRCWords(entry.time, entry.text, nextEntryTime);
    const cleanLine = entry.text.replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '');
    const split = splitMainAndBacking(cleanLine);
    if (split.main || split.backing) {
      const endTime = words.length
        ? words[words.length - 1].time + words[words.length - 1].duration
        : undefined;
      let mainWords = words;
      let backingWords = [];
      if (split.backing) {
        const partitioned = partitionParentheticalBackingWords(words);
        mainWords = partitioned.main;
        backingWords = partitioned.backing;
      }
      parsed.push({
        time: entry.time,
        endTime,
        mainText: split.main,
        backingText: split.backing,
        backingIsSuffix: split.backingIsSuffix,
        words,
        mainWords: mainWords.length ? mainWords : undefined,
        backingWords: backingWords.length ? backingWords : undefined
      });
    }
  }
  return parsed;
}

module.exports = {
  parseYRC,
  parseLRC
};
