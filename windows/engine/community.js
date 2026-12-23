'use strict';

// NotchLyrics Community API client (CLIENT-01..04, contract-first).
//
// Calling GET /api/v1/lyrics/lookup (PRD §9) and converting the canonical
// LyricsDocument v1 (milliseconds) into this engine's internal seconds shape.
// Every failure (timeout, HTTP error, invalid payload, far duration) returns
// null so the other lyric sources keep racing unaffected.

const { fetchJson } = require('./http');

const DEFAULT_COMMUNITY_BASE_URL = 'https://notchlyrics.mrr.my.id/community';
const COMMUNITY_TIMEOUT_MS = 1500;
const COMMUNITY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COMMUNITY_SOURCE_NAME = 'NotchLyrics Community';
const COMMUNITY_MAX_LINES = 1000;
const COMMUNITY_MAX_DOCUMENT_BYTES = 512 * 1024;
// API-03: lookup matches must stay within +/-3000 ms of the requested track.
const COMMUNITY_DURATION_TOLERANCE_MS = 3000;
// PRD 8.3 rule 3/4: lines and words may extend up to 5 s past the track end.
const COMMUNITY_END_TIME_GRACE_MS = 5000;

const BCP47_RE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const DOC_KEYS = new Set(['schemaVersion', 'language', 'lines']);
const LINE_KEYS = new Set([
  'timeMs', 'endTimeMs', 'text', 'romaji', 'words', 'mainWords',
  'backingText', 'backingTimeMs', 'backingEndTimeMs', 'backingIsSuffix', 'backingWords'
]);
const WORD_KEYS = new Set(['text', 'timeMs', 'durationMs']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInt(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function hasUnknownKeys(obj, allowed) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return key;
  }
  return null;
}

function hasControlChars(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isValidLanguageTag(language) {
  return typeof language === 'string' && BCP47_RE.test(language);
}

function msToSeconds(ms) {
  return Math.round(Number(ms)) / 1000;
}

function normalizeBaseUrl(baseUrl) {
  let raw = String(baseUrl || '').trim();
  if (!raw && typeof process !== 'undefined' && process.env) {
    raw = String(process.env.NOTCHLYRICS_COMMUNITY_BASE_URL || '').trim();
  }
  if (!raw) raw = DEFAULT_COMMUNITY_BASE_URL;
  raw = raw.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  return raw;
}

function buildLookupUrl({ baseUrl, title, artist = '', album = '', duration = 0, language = '' } = {}) {
  const params = [
    ['title', String(title || '').trim()],
    ['artist', String(artist || '').trim()]
  ];
  if (String(album || '').trim()) params.push(['album', String(album).trim()]);
  const durationMs = Math.round((Number(duration) || 0) * 1000);
  if (durationMs > 0) params.push(['durationMs', String(durationMs)]);
  if (String(language || '').trim()) params.push(['language', String(language).trim()]);
  const query = params
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  return `${normalizeBaseUrl(baseUrl)}/api/v1/lyrics/lookup?${query}`;
}

function validateWords(words, label, minMs, maxMs) {
  if (words === undefined) return null;
  if (!Array.isArray(words)) return `${label} must be an array`;
  let cursor = null;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!isPlainObject(word)) return `${label}[${i}] must be an object`;
    const unknown = hasUnknownKeys(word, WORD_KEYS);
    if (unknown) return `${label}[${i}] has unknown field ${unknown}`;
    if (typeof word.text !== 'string' || !word.text.trim() || hasControlChars(word.text)) {
      return `${label}[${i}].text must be a non-empty single line`;
    }
    if (!isNonNegativeInt(word.timeMs)) return `${label}[${i}].timeMs must be a non-negative integer`;
    if (!isNonNegativeInt(word.durationMs) || word.durationMs < 50) {
      return `${label}[${i}].durationMs must be an integer >= 50`;
    }
    if (word.timeMs < minMs) return `${label}[${i}].timeMs precedes the line start`;
    if (maxMs !== null && word.timeMs + word.durationMs > maxMs) {
      return `${label}[${i}] exceeds the line window`;
    }
    if (cursor !== null && word.timeMs < cursor) return `${label}[${i}] overlaps the previous word`;
    cursor = word.timeMs + word.durationMs;
  }
  return null;
}

// Client-side validator for the canonical LyricsDocument v1 (PRD §8.3).
// Returns { ok: true } or { ok: false, error }.
function validateLyricsDocument(doc, { trackDurationMs = 0 } = {}) {
  if (!isPlainObject(doc)) return { ok: false, error: 'document must be an object' };
  const unknownTop = hasUnknownKeys(doc, DOC_KEYS);
  if (unknownTop) return { ok: false, error: `document has unknown field ${unknownTop}` };
  if (doc.schemaVersion !== 1) return { ok: false, error: 'schemaVersion must be 1' };
  if (!isValidLanguageTag(doc.language)) return { ok: false, error: 'language must be a BCP-47 tag' };
  if (!Array.isArray(doc.lines)) return { ok: false, error: 'lines must be an array' };
  if (doc.lines.length > COMMUNITY_MAX_LINES) return { ok: false, error: 'too many lines' };
  let size;
  try {
    size = Buffer.byteLength(JSON.stringify(doc), 'utf8');
  } catch (_) {
    return { ok: false, error: 'document is not serializable' };
  }
  if (size > COMMUNITY_MAX_DOCUMENT_BYTES) return { ok: false, error: 'document exceeds 512 KB' };

  let previousTime = null;
  for (let i = 0; i < doc.lines.length; i++) {
    const line = doc.lines[i];
    const label = `lines[${i}]`;
    if (!isPlainObject(line)) return { ok: false, error: `${label} must be an object` };
    const unknownLine = hasUnknownKeys(line, LINE_KEYS);
    if (unknownLine) return { ok: false, error: `${label} has unknown field ${unknownLine}` };
    if (!isNonNegativeInt(line.timeMs)) {
      return { ok: false, error: `${label}.timeMs must be a non-negative integer` };
    }
    if (previousTime !== null && line.timeMs <= previousTime) {
      return { ok: false, error: `${label}.timeMs must be strictly increasing` };
    }
    previousTime = line.timeMs;
    if (typeof line.text !== 'string' || hasControlChars(line.text)) {
      return { ok: false, error: `${label}.text must be a single-line string` };
    }
    if (line.romaji !== undefined &&
        (typeof line.romaji !== 'string' || hasControlChars(line.romaji))) {
      return { ok: false, error: `${label}.romaji must be a single-line string` };
    }
    if (line.endTimeMs !== undefined) {
      if (!isNonNegativeInt(line.endTimeMs) || line.endTimeMs <= line.timeMs) {
        return { ok: false, error: `${label}.endTimeMs must be greater than timeMs` };
      }
      if (trackDurationMs > 0 && line.endTimeMs > trackDurationMs + COMMUNITY_END_TIME_GRACE_MS) {
        return { ok: false, error: `${label}.endTimeMs exceeds track duration` };
      }
    }
    const minMs = line.timeMs;
    const maxMs = line.endTimeMs !== undefined ? line.endTimeMs + COMMUNITY_END_TIME_GRACE_MS : null;
    for (const key of ['words', 'mainWords', 'backingWords']) {
      const error = validateWords(line[key], `${label}.${key}`, minMs, maxMs);
      if (error) return { ok: false, error };
    }
    if (line.backingText !== undefined &&
        (typeof line.backingText !== 'string' || hasControlChars(line.backingText))) {
      return { ok: false, error: `${label}.backingText must be a single-line string` };
    }
    const nextLine = i + 1 < doc.lines.length ? doc.lines[i + 1] : null;
    const backingUpper = nextLine
      ? nextLine.timeMs
      : (trackDurationMs > 0 ? trackDurationMs + COMMUNITY_END_TIME_GRACE_MS : null);
    if (line.backingTimeMs !== undefined) {
      if (!isNonNegativeInt(line.backingTimeMs) || line.backingTimeMs < line.timeMs) {
        return { ok: false, error: `${label}.backingTimeMs is out of range` };
      }
      if (backingUpper !== null && line.backingTimeMs > backingUpper) {
        return { ok: false, error: `${label}.backingTimeMs is after the next line` };
      }
    }
    if (line.backingEndTimeMs !== undefined) {
      if (!isNonNegativeInt(line.backingEndTimeMs) || line.backingEndTimeMs < line.timeMs) {
        return { ok: false, error: `${label}.backingEndTimeMs is out of range` };
      }
      if (backingUpper !== null && line.backingEndTimeMs > backingUpper) {
        return { ok: false, error: `${label}.backingEndTimeMs is after the next line` };
      }
      if (line.backingTimeMs !== undefined && line.backingEndTimeMs < line.backingTimeMs) {
        return { ok: false, error: `${label}.backingEndTimeMs precedes backingTimeMs` };
      }
    }
    if (line.backingIsSuffix !== undefined && typeof line.backingIsSuffix !== 'boolean') {
      return { ok: false, error: `${label}.backingIsSuffix must be a boolean` };
    }
  }
  return { ok: true };
}

function convertDocWords(words) {
  if (!Array.isArray(words) || !words.length) return undefined;
  return words.map((word) => ({
    time: msToSeconds(word.timeMs),
    duration: msToSeconds(word.durationMs),
    text: word.text
  }));
}

function documentHasNativeWordTimings(doc) {
  if (!doc || !Array.isArray(doc.lines)) return false;
  return doc.lines.some((line) =>
    (Array.isArray(line.words) && line.words.length > 0) ||
    (Array.isArray(line.mainWords) && line.mainWords.length > 0) ||
    (Array.isArray(line.backingWords) && line.backingWords.length > 0)
  );
}

// Convert a validated lookup match into the engine's internal seconds format.
// Note: hasWordTimings here only reflects words present in the document; the
// fetcher recomputes it after word-timing synthesis (see ENGINE_CONTRACT.md).
function documentToResult(match, { targetDuration = 0, now = Date.now, fallbackTitle = '', fallbackArtist = '' } = {}) {
  const doc = match.document;
  const lines = doc.lines.map((line) => {
    const out = {
      time: msToSeconds(line.timeMs),
      mainText: line.text,
      backingText: line.backingText === undefined ? null : line.backingText,
      backingIsSuffix: Boolean(line.backingIsSuffix)
    };
    if (line.endTimeMs !== undefined) out.endTime = msToSeconds(line.endTimeMs);
    if (line.romaji) out.romaText = line.romaji;
    const words = convertDocWords(line.words);
    const mainWords = convertDocWords(line.mainWords);
    const backingWords = convertDocWords(line.backingWords);
    if (words) out.words = words;
    if (mainWords) out.mainWords = mainWords;
    if (backingWords) out.backingWords = backingWords;
    if (line.backingTimeMs !== undefined) out.backingTime = msToSeconds(line.backingTimeMs);
    if (line.backingEndTimeMs !== undefined) out.backingEndTime = msToSeconds(line.backingEndTimeMs);
    return out;
  });

  const track = isPlainObject(match.track) ? match.track : {};
  const rawMatchDuration = Number(track.durationMs);
  const matchDurationMs = Number.isFinite(rawMatchDuration) && rawMatchDuration > 0 ? rawMatchDuration : 0;
  const referenceDuration = matchDurationMs > 0 ? msToSeconds(matchDurationMs) : (Number(targetDuration) || 0);
  const nativeWordTimings = documentHasNativeWordTimings(doc);
  return {
    lines,
    sourceName: COMMUNITY_SOURCE_NAME,
    isEstimated: false,
    hasWordTimings: nativeWordTimings,
    communityNativeWordTimings: nativeWordTimings,
    referenceDuration,
    communityRevisionId: match.revisionId || null,
    communityFetchedAt: now(),
    community: {
      lyricId: match.lyricId || null,
      revisionId: match.revisionId || null,
      title: typeof track.title === 'string' && track.title ? track.title : fallbackTitle,
      artist: typeof track.artist === 'string' && track.artist ? track.artist : fallbackArtist,
      durationMs: matchDurationMs,
      webUrl: typeof match.webUrl === 'string' && match.webUrl ? match.webUrl : null,
      license: typeof match.license === 'string' && match.license ? match.license : null,
      language: doc.language,
      updatedAt: typeof match.updatedAt === 'string' ? match.updatedAt : null
    }
  };
}

function withDeadline(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Fetch one lookup result from the community API. Never throws; returns null
// on timeout, HTTP/transport failure, invalid payload or a far duration match.
async function fetchCommunityLyrics({
  title = '', artist = '', album = '', duration = 0,
  baseUrl = '', transport, timeoutMs = COMMUNITY_TIMEOUT_MS, now = Date.now
} = {}) {
  try {
    if (!String(title || '').trim()) return null;
    const deadline = Math.max(1, Number(timeoutMs) || COMMUNITY_TIMEOUT_MS);
    const url = buildLookupUrl({ baseUrl, title, artist, album, duration });
    const request = typeof transport === 'function'
      ? Promise.resolve().then(() => transport(url, deadline))
      : fetchJson(url, deadline, { Accept: 'application/json' });
    const payload = await withDeadline(Promise.resolve(request).catch(() => null), deadline + 25);
    if (!isPlainObject(payload) || !isPlainObject(payload.match)) return null;
    const match = payload.match;
    const track = isPlainObject(match.track) ? match.track : {};
    const targetDurationMs = Math.round((Number(duration) || 0) * 1000);
    const rawMatchDuration = Number(track.durationMs);
    const matchDurationMs = Number.isFinite(rawMatchDuration) && rawMatchDuration > 0 ? rawMatchDuration : 0;
    if (targetDurationMs > 20000 && matchDurationMs > 20000 &&
        Math.abs(matchDurationMs - targetDurationMs) > COMMUNITY_DURATION_TOLERANCE_MS) {
      return null;
    }
    const durationForValidation = matchDurationMs > 0 ? matchDurationMs : targetDurationMs;
    const validation = validateLyricsDocument(match.document, { trackDurationMs: durationForValidation });
    if (!validation.ok) return null;
    if (!match.document.lines.length) return null;
    return documentToResult(match, {
      targetDuration: duration,
      now,
      fallbackTitle: title,
      fallbackArtist: artist
    });
  } catch (_) {
    return null;
  }
}

// Soft TTL check for cached community results (D-10). Cached entries from other
// sources or old entries without metadata are never treated as stale here.
function isCommunityCacheStale(result, nowMs = Date.now(), ttlMs = COMMUNITY_TTL_MS) {
  if (!result || typeof result !== 'object') return false;
  const isCommunity = result.sourceName === COMMUNITY_SOURCE_NAME ||
    Boolean(result.communityRevisionId) ||
    Boolean(result.community);
  if (!isCommunity) return false;
  const fetchedAt = Number(result.communityFetchedAt);
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) return true;
  return (Number(nowMs) - fetchedAt) > ttlMs;
}

module.exports = {
  DEFAULT_COMMUNITY_BASE_URL,
  COMMUNITY_TIMEOUT_MS,
  COMMUNITY_TTL_MS,
  COMMUNITY_SOURCE_NAME,
  COMMUNITY_DURATION_TOLERANCE_MS,
  normalizeBaseUrl,
  buildLookupUrl,
  validateLyricsDocument,
  documentHasNativeWordTimings,
  documentToResult,
  fetchCommunityLyrics,
  isCommunityCacheStale
};
