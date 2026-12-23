// Canonical Notation LyricsDocument v1 validator (PRD section 8.3).
// Mirrors windows/engine/community.js and core/src/fetcher/community.rs.

export interface DocWord {
  text: string;
  timeMs: number;
  durationMs: number;
}

export interface DocLine {
  timeMs: number;
  endTimeMs?: number;
  text: string;
  romaji?: string;
  words?: DocWord[];
  mainWords?: DocWord[];
  backingText?: string;
  backingTimeMs?: number;
  backingEndTimeMs?: number;
  backingIsSuffix?: boolean;
  backingWords?: DocWord[];
}

export interface LyricsDocumentV1 {
  schemaVersion: 1;
  language: string;
  lines: DocLine[];
}

export type ValidationResult = { ok: true } | { ok: false; error: string };

export const COMMUNITY_MAX_LINES = 1000;
export const COMMUNITY_MAX_DOCUMENT_BYTES = 512 * 1024;
export const COMMUNITY_END_TIME_GRACE_MS = 5000;

const BCP47_RE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const DOC_KEYS = new Set(['schemaVersion', 'language', 'lines']);
const LINE_KEYS = new Set([
  'timeMs', 'endTimeMs', 'text', 'romaji', 'words', 'mainWords',
  'backingText', 'backingTimeMs', 'backingEndTimeMs', 'backingIsSuffix', 'backingWords'
]);
const WORD_KEYS = new Set(['text', 'timeMs', 'durationMs']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function hasUnknownKeys(obj: Record<string, unknown>, allowed: Set<string>): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return key;
  }
  return null;
}

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isValidLanguageTag(language: unknown): language is string {
  return typeof language === 'string' && BCP47_RE.test(language);
}

function validateWords(
  words: unknown,
  label: string,
  minMs: number,
  maxMs: number | null
): string | null {
  if (words === undefined) return null;
  if (!Array.isArray(words)) return `${label} must be an array`;
  let cursor: number | null = null;
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (!isPlainObject(word)) return `${label}[${i}] must be an object`;
    const unknown = hasUnknownKeys(word, WORD_KEYS);
    if (unknown) return `${label}[${i}] has unknown field ${unknown}`;
    if (typeof word.text !== 'string' || !word.text.trim() || hasControlChars(word.text)) {
      return `${label}[${i}].text must be a non-empty single line`;
    }
    if (!isNonNegativeInt(word.timeMs)) {
      return `${label}[${i}].timeMs must be a non-negative integer`;
    }
    if (!isNonNegativeInt(word.durationMs) || word.durationMs < 50) {
      return `${label}[${i}].durationMs must be an integer >= 50`;
    }
    if (word.timeMs < minMs) return `${label}[${i}].timeMs precedes the line start`;
    if (maxMs !== null && word.timeMs + word.durationMs > maxMs) {
      return `${label}[${i}] exceeds the line window`;
    }
    if (cursor !== null && word.timeMs < cursor) {
      return `${label}[${i}] overlaps the previous word`;
    }
    cursor = word.timeMs + word.durationMs;
  }
  return null;
}

export function validateLyricsDocument(
  doc: unknown,
  { trackDurationMs = 0 }: { trackDurationMs?: number } = {}
): ValidationResult {
  if (!isPlainObject(doc)) return { ok: false, error: 'document must be an object' };
  const unknownTop = hasUnknownKeys(doc, DOC_KEYS);
  if (unknownTop) return { ok: false, error: `document has unknown field ${unknownTop}` };
  if (doc.schemaVersion !== 1) return { ok: false, error: 'schemaVersion must be 1' };
  if (!isValidLanguageTag(doc.language)) {
    return { ok: false, error: 'language must be a BCP-47 tag' };
  }
  if (!Array.isArray(doc.lines)) return { ok: false, error: 'lines must be an array' };
  if (doc.lines.length > COMMUNITY_MAX_LINES) return { ok: false, error: 'too many lines' };

  let size: number;
  try {
    size = Buffer.byteLength(JSON.stringify(doc), 'utf8');
  } catch {
    return { ok: false, error: 'document is not serializable' };
  }
  if (size > COMMUNITY_MAX_DOCUMENT_BYTES) {
    return { ok: false, error: 'document exceeds 512 KB' };
  }

  let previousTime: number | null = null;
  for (let i = 0; i < doc.lines.length; i += 1) {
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
    const maxMs = line.endTimeMs !== undefined
      ? line.endTimeMs + COMMUNITY_END_TIME_GRACE_MS
      : null;
    for (const key of ['words', 'mainWords', 'backingWords'] as const) {
      const error = validateWords(line[key], `${label}.${key}`, line.timeMs, maxMs);
      if (error) return { ok: false, error };
    }
    if (line.backingText !== undefined &&
        (typeof line.backingText !== 'string' || hasControlChars(line.backingText))) {
      return { ok: false, error: `${label}.backingText must be a single-line string` };
    }
    const nextLine = i + 1 < doc.lines.length ? doc.lines[i + 1] : null;
    if (nextLine !== null && !isPlainObject(nextLine)) {
      return { ok: false, error: `lines[${i + 1}] must be an object` };
    }
    const nextTime = nextLine !== null && isNonNegativeInt(nextLine.timeMs)
      ? nextLine.timeMs
      : null;
    const backingUpper = i + 1 < doc.lines.length
      ? nextTime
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

export function documentHasWordTimings(doc: Pick<LyricsDocumentV1, 'lines'> | null | undefined): boolean {
  if (!doc || !Array.isArray(doc.lines)) return false;
  return doc.lines.some(
    (line) =>
      line !== null &&
      typeof line === 'object' &&
      ((Array.isArray(line.words) && line.words.length > 0) ||
        (Array.isArray(line.mainWords) && line.mainWords.length > 0) ||
        (Array.isArray(line.backingWords) && line.backingWords.length > 0))
  );
}
