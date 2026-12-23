import {
  COMMUNITY_END_TIME_GRACE_MS,
  validateLyricsDocument,
  type DocLine,
  type DocWord,
  type LyricsDocumentV1
} from './lyrics-document';

export type ConversionResult =
  | { ok: true; document: LyricsDocumentV1 }
  | { ok: false; error: string };

export interface ParseOptions {
  language: string;
  trackDurationMs?: number;
}

const LRC_METADATA_RE = /^\[(ti|ar|al|au|by|re|ve|length|offset):([^\]]*)\]\s*$/i;
const LRC_CREDIT_RE =
  /^(作词|作曲|编曲|词|曲|制作|混音|母带|lyricist|composer|arranger|producer|mixed|mastered)\s*[:：]/i;
const YRC_CREDIT_RE = LRC_CREDIT_RE;

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function finalize(
  language: string,
  lines: DocLine[],
  trackDurationMs?: number
): ConversionResult {
  if (!lines.length) return { ok: false, error: 'no timed lyric lines found' };
  lines.sort((a, b) => a.timeMs - b.timeMs);
  const deduped: DocLine[] = [];
  for (const line of lines) {
    const previous = deduped[deduped.length - 1];
    if (previous && previous.timeMs === line.timeMs) continue;
    deduped.push(line);
  }
  const durationMs = Number.isFinite(trackDurationMs) && (trackDurationMs ?? 0) > 0
    ? Number(trackDurationMs)
    : 0;
  const document: LyricsDocumentV1 = {
    schemaVersion: 1,
    language,
    lines: deduped
  };
  if (durationMs > 0) {
    const late = deduped.find((line) => line.timeMs > durationMs + COMMUNITY_END_TIME_GRACE_MS);
    if (late) return { ok: false, error: `line at ${late.timeMs} ms exceeds track duration` };
  }
  const validation = validateLyricsDocument(document, {
    trackDurationMs: durationMs
  });
  if (!validation.ok) return { ok: false, error: validation.error };
  return { ok: true, document };
}

function lrcTagToMs(minutes: string, seconds: string, fraction?: string): number {
  const frac = fraction ?? '';
  const divisor = frac.length === 3 ? 1000 : frac.length === 2 ? 100 : frac.length === 1 ? 10 : 1;
  const ms = frac ? Math.round((Number(frac) / divisor) * 1000) : 0;
  return Number(minutes) * 60_000 + Number(seconds) * 1000 + ms;
}

// ---------------------------------------------------------------------------
// LRC / Enhanced LRC -> LyricsDocument v1
// ---------------------------------------------------------------------------

interface EnhancedSegment {
  startMs: number;
  text: string;
}

function parseEnhancedSegments(rawText: string, lineStartMs: number): EnhancedSegment[] {
  const tagRe = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;
  const tags = [...rawText.matchAll(tagRe)];
  if (!tags.length) return [];
  const segments: EnhancedSegment[] = [];
  const prefix = rawText.slice(0, tags[0].index);
  const firstTagMs = lrcTagToMs(tags[0][1], tags[0][2], tags[0][3]);
  if (prefix.trim()) {
    segments.push({ startMs: lineStartMs, text: prefix.trim() });
  }
  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];
    const startMs = lrcTagToMs(tag[1], tag[2], tag[3]);
    const textStart = (tag.index ?? 0) + tag[0].length;
    const textEnd = i + 1 < tags.length ? (tags[i + 1].index ?? rawText.length) : rawText.length;
    const text = rawText.slice(textStart, textEnd).trim();
    if (!text) continue;
    if (hasControlChars(text)) return [];
    // A word before the line header is clamped to the line start (or skipped
    // later if it collides with the previous word).
    const effectiveStart = Math.max(lineStartMs, startMs >= lineStartMs ? startMs : firstTagMs);
    segments.push({ startMs: effectiveStart, text });
  }
  segments.sort((a, b) => a.startMs - b.startMs);
  return segments;
}

function buildWordList(
  segments: EnhancedSegment[],
  lineStartMs: number,
  lineEndMs: number | null
): DocWord[] | undefined {
  if (!segments.length) return undefined;
  const words: DocWord[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (segment.startMs < lineStartMs) continue;
    const previous = words[words.length - 1];
    const prevEnd = previous ? previous.timeMs + previous.durationMs : null;
    if (prevEnd !== null && segment.startMs < prevEnd) continue;
    const nextStart = i + 1 < segments.length ? segments[i + 1].startMs : null;
    let duration: number;
    if (nextStart !== null && nextStart > segment.startMs) {
      duration = nextStart - segment.startMs;
    } else if (lineEndMs !== null && lineEndMs > segment.startMs) {
      duration = lineEndMs - segment.startMs;
    } else {
      duration = Math.max(350, segment.text.length * 120);
    }
    duration = Math.max(50, duration);
    if (lineEndMs !== null && segment.startMs >= lineEndMs) continue;
    words.push({
      text: segment.text,
      timeMs: segment.startMs,
      durationMs: duration
    });
  }
  return words.length ? words : undefined;
}

export function parseLrcToDocument(text: string, options: ParseOptions): ConversionResult {
  const raw = String(text ?? '');
  if (!raw.trim()) return { ok: false, error: 'empty LRC input' };
  const rawLines = raw.split(/\r?\n/);

  let offsetMs = 0;
  for (const rawLine of rawLines) {
    const meta = rawLine.trim().match(LRC_METADATA_RE);
    if (meta && meta[1].toLowerCase() === 'offset') {
      const parsed = Number(meta[2].trim());
      if (Number.isFinite(parsed)) offsetMs = Math.trunc(parsed);
    }
  }

  const timeRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  interface Entry {
    timeMs: number;
    rawText: string;
    order: number;
  }
  const entries: Entry[] = [];
  let order = 0;
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (LRC_METADATA_RE.test(trimmed)) continue;
    const matches = [...rawLine.matchAll(timeRe)];
    if (!matches.length) continue;
    const last = matches[matches.length - 1];
    const body = rawLine.slice((last.index ?? 0) + last[0].length).trim();
    if (body && LRC_CREDIT_RE.test(body)) continue;
    for (const match of matches) {
      const timeMs = lrcTagToMs(match[1], match[2], match[3]) + offsetMs;
      if (timeMs < 0) continue;
      entries.push({ timeMs, rawText: body, order: order++ });
    }
  }
  if (!entries.length) return { ok: false, error: 'no timed lyric lines found' };
  entries.sort((a, b) => (a.timeMs - b.timeMs) || (a.order - b.order));

  const trackDurationMs = Number.isFinite(options.trackDurationMs) && (options.trackDurationMs ?? 0) > 0
    ? Number(options.trackDurationMs)
    : 0;
  const lines: DocLine[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (lines.length && lines[lines.length - 1].timeMs === entry.timeMs) continue;
    const isEnhanced = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(entry.rawText);
    const plainText = entry.rawText.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
    if (hasControlChars(plainText)) {
      return { ok: false, error: `line at ${entry.timeMs} ms contains control characters` };
    }
    const nextEntryTime = i + 1 < entries.length ? entries[i + 1].timeMs : null;
    // The end of a line is the next distinct timestamp; duplicates at the
    // same timestamp are skipped, so look ahead to the next strictly later one.
    let nextDistinct: number | null = null;
    for (let j = i + 1; j < entries.length; j += 1) {
      if (entries[j].timeMs > entry.timeMs) {
        nextDistinct = entries[j].timeMs;
        break;
      }
    }
    const line: DocLine = {
      timeMs: entry.timeMs,
      text: plainText
    };
    let wordEndMs: number | null = null;
    if (isEnhanced) {
      const segments = parseEnhancedSegments(entry.rawText, entry.timeMs);
      const words = buildWordList(segments, entry.timeMs, nextDistinct);
      if (words && words.length) {
        line.words = words;
        line.mainWords = words.map((word) => ({ ...word }));
        wordEndMs = words[words.length - 1].timeMs + words[words.length - 1].durationMs;
      }
    }
    if (nextDistinct !== null) {
      line.endTimeMs = nextDistinct;
    } else if (trackDurationMs > entry.timeMs) {
      line.endTimeMs = Math.max(trackDurationMs, wordEndMs ?? 0);
    } else if (wordEndMs !== null && wordEndMs > entry.timeMs) {
      line.endTimeMs = wordEndMs;
    }
    if (line.endTimeMs !== undefined && wordEndMs !== null && wordEndMs > line.endTimeMs) {
      // Keep words within the line window: extend endTimeMs when the next
      // line is not the limiting factor (last line only).
      if (nextDistinct === null) line.endTimeMs = wordEndMs;
    }
    lines.push(line);
    void nextEntryTime;
  }
  return finalize(options.language, lines, trackDurationMs);
}

// ---------------------------------------------------------------------------
// YRC -> LyricsDocument v1
// ---------------------------------------------------------------------------

export function parseYrcToDocument(text: string, options: ParseOptions): ConversionResult {
  const raw = String(text ?? '');
  if (!raw.trim()) return { ok: false, error: 'empty YRC input' };
  const trackDurationMs = Number.isFinite(options.trackDurationMs) && (options.trackDurationMs ?? 0) > 0
    ? Number(options.trackDurationMs)
    : 0;
  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const wordRe = /\((\d+),(\d+),\d+\)([^(]*)/g;
  const lines: DocLine[] = [];

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('{')) continue;
    const lineMatch = trimmed.match(lineRe);
    if (!lineMatch) continue;
    const headerStart = Number(lineMatch[1]);
    const headerDuration = Number(lineMatch[2]);
    const body = lineMatch[3] ?? '';
    const tokens: Array<{ timeMs: number; durationMs: number; text: string }> = [];
    wordRe.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = wordRe.exec(body)) !== null) {
      const wordText = match[3] ?? '';
      if (!wordText.trim()) continue;
      if (hasControlChars(wordText)) {
        return { ok: false, error: `word in YRC line ${headerStart} contains control characters` };
      }
      tokens.push({
        timeMs: Number(match[1]),
        durationMs: Math.max(50, Number(match[2])),
        text: wordText
      });
    }
    if (!tokens.length) continue;
    tokens.sort((a, b) => a.timeMs - b.timeMs);
    const joined = tokens.map((token) => token.text).join('').trim();
    if (!joined || YRC_CREDIT_RE.test(joined)) continue;

    const lineStart = Math.min(headerStart, tokens[0].timeMs);
    const words: DocWord[] = [];
    for (const token of tokens) {
      if (token.timeMs < lineStart) continue;
      words.push({ text: token.text, timeMs: token.timeMs, durationMs: token.durationMs });
    }
    if (!words.length) continue;
    const lastWordEnd = words[words.length - 1].timeMs + words[words.length - 1].durationMs;
    let endTimeMs = Math.max(headerStart + headerDuration, lastWordEnd);
    if (endTimeMs <= lineStart) endTimeMs = lineStart + 1;
    const line: DocLine = {
      timeMs: lineStart,
      endTimeMs,
      text: joined,
      words,
      mainWords: words.map((word) => ({ ...word }))
    };
    lines.push(line);
  }
  if (!lines.length) return { ok: false, error: 'no timed lyric lines found' };
  return finalize(options.language, lines, trackDurationMs);
}

// ---------------------------------------------------------------------------
// LyricsDocument v1 -> LRC / YRC / JSON
// ---------------------------------------------------------------------------

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function msToLrcStamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalCentis = Math.round(safe / 10);
  const minutes = Math.floor(totalCentis / 6000);
  const seconds = Math.floor((totalCentis % 6000) / 100);
  const centis = totalCentis % 100;
  return `${pad2(minutes)}:${pad2(seconds)}.${pad2(centis)}`;
}

export function exportDocumentToLrc(doc: LyricsDocumentV1): string {
  const out: string[] = [];
  for (const line of doc.lines) {
    const header = `[${msToLrcStamp(line.timeMs)}]`;
    const words = line.mainWords ?? line.words;
    if (words && words.length) {
      const body = words
        .map((word) => `<${msToLrcStamp(word.timeMs)}>${word.text}`)
        .join('');
      out.push(`${header}${body}`);
    } else {
      out.push(`${header}${line.text}`);
    }
  }
  return `${out.join('\n')}\n`;
}

export function exportDocumentToYrc(doc: LyricsDocumentV1): string {
  const out: string[] = [];
  for (let i = 0; i < doc.lines.length; i += 1) {
    const line = doc.lines[i];
    if (!line.text) continue;
    const sourceWords = line.mainWords ?? line.words;
    const nextTime = i + 1 < doc.lines.length ? doc.lines[i + 1].timeMs : null;
    const fallbackEnd = line.endTimeMs ??
      (nextTime !== null && nextTime > line.timeMs ? nextTime : line.timeMs + 2000);
    let words: DocWord[];
    if (sourceWords && sourceWords.length) {
      words = sourceWords;
    } else {
      words = [{
        text: line.text,
        timeMs: line.timeMs,
        durationMs: Math.max(50, fallbackEnd - line.timeMs)
      }];
    }
    const lastEnd = words[words.length - 1].timeMs + words[words.length - 1].durationMs;
    const lineEnd = Math.max(line.endTimeMs ?? lastEnd, lastEnd);
    const duration = Math.max(1, lineEnd - line.timeMs);
    const body = words
      .map((word) => `(${word.timeMs},${word.durationMs},0)${word.text}`)
      .join('');
    out.push(`[${line.timeMs},${duration}]${body}`);
  }
  return `${out.join('\n')}\n`;
}

export function exportDocumentToJson(doc: LyricsDocumentV1): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}
