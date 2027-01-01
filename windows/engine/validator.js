'use strict';

// D5: Canonical LyricsDocument v1 validator, payload bounds, and format
// converters (LRC / Enhanced LRC / LyricsDocument ms <-> internal seconds).
// Follows ENGINE_CONTRACT.md: never infer time units from magnitude.

const SCHEMA_VERSION = 1;
const MAX_DOCUMENT_BYTES = 512 * 1024; // 512 KB
const MAX_LINES = 2000;
const MAX_WORDS_PER_LINE = 128;
const BCP47_RE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

function toMs(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  return Math.round(seconds * 1000);
}

function toSeconds(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  return ms / 1000;
}

function formatLrcTimestamp(seconds, useAngleBrackets) {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(clamped * 100);
  const mins = Math.floor(totalCs / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  const body = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  return useAngleBrackets ? `<${body}>` : `[${body}]`;
}

function validateLyricPayload(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, errors: [{ code: 'INVALID_ROOT', message: 'Document must be a JSON object' }] };
  }

  const serialized = JSON.stringify(doc);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_DOCUMENT_BYTES) {
    errors.push({ code: 'PAYLOAD_TOO_LARGE', message: `Document exceeds ${MAX_DOCUMENT_BYTES} bytes` });
  }

  if (doc.schemaVersion !== SCHEMA_VERSION) {
    errors.push({ code: 'INVALID_SCHEMA_VERSION', message: `schemaVersion must be ${SCHEMA_VERSION}` });
  }

  if (typeof doc.language !== 'string' || !BCP47_RE.test(doc.language.trim())) {
    errors.push({ code: 'INVALID_LANGUAGE', message: 'language must be a valid BCP-47 tag' });
  }

  if (!Array.isArray(doc.lines)) {
    errors.push({ code: 'INVALID_LINES', message: 'lines must be an array' });
    return { ok: false, errors };
  }

  if (doc.lines.length > MAX_LINES) {
    errors.push({ code: 'TOO_MANY_LINES', message: `lines count exceeds ${MAX_LINES}` });
  }

  let prevStartMs = -1;
  for (let i = 0; i < doc.lines.length; i += 1) {
    const line = doc.lines[i];
    if (!line || typeof line !== 'object') {
      errors.push({ code: 'INVALID_LINE', message: `line[${i}] must be an object` });
      continue;
    }
    if (typeof line.text !== 'string') {
      errors.push({ code: 'INVALID_LINE_TEXT', message: `line[${i}].text must be a string` });
    }
    if (!Number.isInteger(line.startMs) || line.startMs < 0) {
      errors.push({ code: 'INVALID_LINE_START', message: `line[${i}].startMs must be a non-negative integer` });
    } else if (line.startMs < prevStartMs) {
      errors.push({ code: 'NON_MONOTONIC_LINE_START', message: `line[${i}].startMs (${line.startMs}) precedes previous (${prevStartMs})` });
    } else {
      prevStartMs = line.startMs;
    }

    if (line.endMs !== undefined && line.endMs !== null) {
      if (!Number.isInteger(line.endMs) || line.endMs <= line.startMs) {
        errors.push({ code: 'INVALID_LINE_END', message: `line[${i}].endMs must be an integer greater than startMs` });
      }
    }

    if (Array.isArray(line.words)) {
      if (line.words.length > MAX_WORDS_PER_LINE) {
        errors.push({ code: 'TOO_MANY_WORDS', message: `line[${i}].words exceeds ${MAX_WORDS_PER_LINE}` });
      }
      let prevWordEndMs = 0;
      for (let j = 0; j < line.words.length; j += 1) {
        const w = line.words[j];
        if (!w || typeof w !== 'object') {
          errors.push({ code: 'INVALID_WORD', message: `line[${i}].words[${j}] must be an object` });
          continue;
        }
        if (typeof w.text !== 'string' || w.text.length === 0) {
          errors.push({ code: 'INVALID_WORD_TEXT', message: `line[${i}].words[${j}].text must be a non-empty string` });
        }
        if (!Number.isInteger(w.startMs) || w.startMs < 0) {
          errors.push({ code: 'INVALID_WORD_START', message: `line[${i}].words[${j}].startMs must be a non-negative integer` });
        } else if (j > 0 && w.startMs < prevWordEndMs) {
          errors.push({ code: 'OVERLAPPING_WORDS', message: `line[${i}].words[${j}] overlaps previous word` });
        }
        if (!Number.isInteger(w.endMs) || w.endMs <= w.startMs) {
          errors.push({ code: 'INVALID_WORD_END', message: `line[${i}].words[${j}].endMs must be greater than startMs` });
        } else {
          prevWordEndMs = w.endMs;
        }
      }
    }
  }

  return errors.length === 0 ? { ok: true, doc } : { ok: false, errors };
}

function linesToDocument(lines, meta = {}) {
  const docLines = (Array.isArray(lines) ? lines : []).map((line) => {
    const startMs = Math.max(0, toMs(line.time) ?? 0);
    const entry = {
      startMs,
      text: String(line.mainText ?? line.text ?? '')
    };
    const endMs = toMs(line.endTime);
    if (endMs !== null && endMs > startMs) {
      entry.endMs = endMs;
    }
    const rawWords = Array.isArray(line.mainWords) ? line.mainWords : (Array.isArray(line.words) ? line.words : null);
    if (rawWords && rawWords.length > 0) {
      entry.words = rawWords.map((w) => {
        const wStartMs = Math.max(0, toMs(w.start ?? w.time) ?? 0);
        const wDurMs = Math.max(1, toMs(w.duration) ?? (toMs(w.end) !== null ? Math.max(1, toMs(w.end) - wStartMs) : 100));
        return {
          text: String(w.text ?? ''),
          startMs: wStartMs,
          endMs: wStartMs + wDurMs
        };
      });
    }
    return entry;
  });

  return {
    schemaVersion: SCHEMA_VERSION,
    language: typeof meta.language === 'string' && meta.language.trim() ? meta.language.trim() : 'en',
    lines: docLines
  };
}

function documentToLines(doc) {
  if (!doc || !Array.isArray(doc.lines)) return [];
  return doc.lines.map((line) => {
    const out = {
      time: toSeconds(line.startMs) ?? 0,
      mainText: String(line.text ?? '')
    };
    if (typeof line.endMs === 'number' && Number.isFinite(line.endMs)) {
      out.endTime = toSeconds(line.endMs);
    }
    if (Array.isArray(line.words) && line.words.length > 0) {
      out.words = line.words.map((w) => ({
        text: String(w.text ?? ''),
        start: toSeconds(w.startMs) ?? 0,
        duration: Math.max(0.001, ((w.endMs ?? (w.startMs + 100)) - w.startMs) / 1000)
      }));
      out.mainWords = out.words;
    }
    return out;
  });
}

function formatMetadataHeaders(meta = {}) {
  const headers = [];
  if (meta.title) headers.push(`[ti:${meta.title}]`);
  if (meta.artist) headers.push(`[ar:${meta.artist}]`);
  if (meta.album) headers.push(`[al:${meta.album}]`);
  if (typeof meta.lengthMs === 'number' && Number.isFinite(meta.lengthMs) && meta.lengthMs > 0) {
    headers.push(`[length:${Math.round(meta.lengthMs)}]`);
  }
  return headers;
}

function linesToLrc(lines, meta = {}) {
  const rows = formatMetadataHeaders(meta);
  for (const line of Array.isArray(lines) ? lines : []) {
    const ts = formatLrcTimestamp(line.time ?? 0, false);
    rows.push(`${ts}${String(line.mainText ?? line.text ?? '')}`);
  }
  return rows.join('\n');
}

function linesToEnhancedLrc(lines, meta = {}) {
  const rows = formatMetadataHeaders(meta);
  for (const line of Array.isArray(lines) ? lines : []) {
    const ts = formatLrcTimestamp(line.time ?? 0, false);
    const words = Array.isArray(line.mainWords) ? line.mainWords : (Array.isArray(line.words) ? line.words : null);
    if (words && words.length > 0) {
      const body = words
        .map((w) => `${formatLrcTimestamp(w.start ?? w.time ?? line.time ?? 0, true)}${String(w.text ?? '')}`)
        .join(' ');
      rows.push(`${ts}${body}`);
    } else {
      rows.push(`${ts}${String(line.mainText ?? line.text ?? '')}`);
    }
  }
  return rows.join('\n');
}

module.exports = {
  SCHEMA_VERSION,
  MAX_DOCUMENT_BYTES,
  MAX_LINES,
  MAX_WORDS_PER_LINE,
  toMs,
  toSeconds,
  validateLyricPayload,
  linesToDocument,
  documentToLines,
  linesToLrc,
  linesToEnhancedLrc
};
