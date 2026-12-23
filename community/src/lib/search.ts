import type { ErrorCode, JsonApiResult } from './http';
import type { DocLine } from './lyrics-document';
import {
  COMMUNITY_LICENSE,
  trackWebUrl,
  validateRecordDocument
} from './presentation';
import type {
  PublicLyricRecord,
  PublicLyricsRepository,
  TrackSummary
} from './public-repository';

export const SEARCH_DURATION_TOLERANCE_MS = 3000;
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;

const BCP47_RE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const MAX_QUERY_LENGTH = 200;

export class SearchValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchValidationError';
  }
}

export interface SearchCursor {
  /** publishedAt in epoch milliseconds (0 when unknown). */
  t: number;
  /** lyric id tie-breaker. */
  l: string;
}

export interface SearchParams {
  q: string;
  title: string;
  artist: string;
  durationMs: number | null;
  language: string | null;
  hasWordTimings: boolean | null;
  limit: number;
  cursor: SearchCursor | null;
}

export interface SearchItem {
  lyricId: string;
  revisionId: string;
  track: TrackSummary;
  language: string;
  kind: string;
  hasWordTimings: boolean;
  publishedAt: string | null;
  updatedAt: string | null;
  license: string;
  webUrl: string;
}

export interface SearchResponse {
  items: SearchItem[];
  nextCursor: string | null;
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function readText(searchParams: URLSearchParams, key: string): string {
  const value = (searchParams.get(key) ?? '').trim();
  if (value.length > MAX_QUERY_LENGTH) {
    throw new SearchValidationError(`${key} must be at most ${MAX_QUERY_LENGTH} characters`);
  }
  return value;
}

export function encodeSearchCursor(cursor: SearchCursor): string {
  return Buffer.from(JSON.stringify({ t: cursor.t, l: cursor.l }), 'utf8').toString('base64url');
}

export function decodeSearchCursor(raw: string): SearchCursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw new SearchValidationError('cursor is invalid');
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed)
  ) {
    throw new SearchValidationError('cursor is invalid');
  }
  const record = parsed as Record<string, unknown>;
  const t = record.t;
  const l = record.l;
  if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || !Number.isInteger(t)) {
    throw new SearchValidationError('cursor is invalid');
  }
  if (typeof l !== 'string' || !l || l.length > 64) {
    throw new SearchValidationError('cursor is invalid');
  }
  return { t, l };
}

export function parseSearchParams(searchParams: URLSearchParams): SearchParams {
  const q = readText(searchParams, 'q');
  const title = readText(searchParams, 'title');
  const artist = readText(searchParams, 'artist');

  const rawDuration = (searchParams.get('durationMs') ?? '').trim();
  let durationMs: number | null = null;
  if (rawDuration) {
    if (!/^\d+$/.test(rawDuration)) {
      throw new SearchValidationError('durationMs must be a non-negative integer');
    }
    durationMs = Number(rawDuration);
    if (!Number.isSafeInteger(durationMs)) {
      throw new SearchValidationError('durationMs is out of range');
    }
  }

  const rawLanguage = (searchParams.get('language') ?? '').trim();
  let language: string | null = null;
  if (rawLanguage) {
    if (!BCP47_RE.test(rawLanguage)) {
      throw new SearchValidationError('language must be a BCP-47 tag');
    }
    language = rawLanguage;
  }

  const rawHasWords = (searchParams.get('hasWordTimings') ?? '').trim();
  let hasWordTimings: boolean | null = null;
  if (rawHasWords) {
    if (rawHasWords !== 'true' && rawHasWords !== 'false') {
      throw new SearchValidationError('hasWordTimings must be true or false');
    }
    hasWordTimings = rawHasWords === 'true';
  }

  const rawLimit = (searchParams.get('limit') ?? '').trim();
  let limit = DEFAULT_SEARCH_LIMIT;
  if (rawLimit) {
    if (!/^\d+$/.test(rawLimit)) {
      throw new SearchValidationError('limit must be an integer');
    }
    limit = Number(rawLimit);
    if (limit < 1 || limit > MAX_SEARCH_LIMIT) {
      throw new SearchValidationError(`limit must be between 1 and ${MAX_SEARCH_LIMIT}`);
    }
  }

  const rawCursor = (searchParams.get('cursor') ?? '').trim();
  const cursor = rawCursor ? decodeSearchCursor(rawCursor) : null;

  return { q, title, artist, durationMs, language, hasWordTimings, limit, cursor };
}

function documentSearchText(document: { lines: DocLine[] }): string {
  const parts: string[] = [];
  for (const line of document.lines) {
    if (line.text) parts.push(line.text);
    if (line.romaji) parts.push(line.romaji);
    if (line.backingText) parts.push(line.backingText);
  }
  return parts.join(' ');
}

function matchesTerm(needle: string, values: Array<string | null | undefined>): boolean {
  if (!needle) return true;
  return values.some((value) => typeof value === 'string' && normalizeSearchText(value).includes(needle));
}

interface RankedItem {
  item: SearchItem;
  publishedAtMs: number;
}

export function searchPublishedRecords(
  records: PublicLyricRecord[],
  params: SearchParams,
  options: { publicBaseUrl?: string } = {}
): SearchResponse {
  const needleQ = normalizeSearchText(params.q);
  const qTokens = needleQ ? needleQ.split(' ').filter(Boolean) : [];
  const needleTitle = normalizeSearchText(params.title);
  const needleArtist = normalizeSearchText(params.artist);
  const wantedLanguage = params.language ? params.language.toLowerCase() : null;

  const matched: RankedItem[] = [];
  for (const record of records) {
    const validated = validateRecordDocument(record);
    if (!validated) continue;
    const { document, hasWordTimings } = validated;

    if (wantedLanguage && record.lyric.language.toLowerCase() !== wantedLanguage) continue;
    if (params.hasWordTimings !== null && hasWordTimings !== params.hasWordTimings) continue;
    if (params.durationMs !== null) {
      const trackDuration = record.track.durationMs;
      if (trackDuration === null || trackDuration <= 0) continue;
      if (Math.abs(trackDuration - params.durationMs) > SEARCH_DURATION_TOLERANCE_MS) continue;
    }
    if (!matchesTerm(needleTitle, [record.track.title, ...record.aliasTitles])) continue;
    if (!matchesTerm(needleArtist, [record.track.artist, ...record.aliasArtists])) continue;
    if (qTokens.length) {
      const haystack = normalizeSearchText(
        [
          record.track.title,
          record.track.artist,
          record.track.album ?? '',
          ...record.aliasTitles,
          ...record.aliasArtists,
          documentSearchText(document)
        ].join(' ')
      );
      if (!qTokens.every((token) => haystack.includes(token))) continue;
    }

    const parsedPublished = record.lyric.publishedAt ? Date.parse(record.lyric.publishedAt) : 0;
    const publishedAtMs = Number.isFinite(parsedPublished) ? parsedPublished : 0;
    matched.push({
      publishedAtMs,
      item: {
        lyricId: record.lyric.id,
        revisionId: record.revision.id,
        track: record.track,
        language: record.lyric.language,
        kind: record.lyric.kind,
        hasWordTimings,
        publishedAt: record.lyric.publishedAt,
        updatedAt: record.revision.reviewedAt ?? record.revision.createdAt,
        license: COMMUNITY_LICENSE,
        webUrl: trackWebUrl(record.track.slug, options.publicBaseUrl)
      }
    });
  }

  matched.sort((a, b) => {
    if (b.publishedAtMs !== a.publishedAtMs) return b.publishedAtMs - a.publishedAtMs;
    return a.item.lyricId.localeCompare(b.item.lyricId);
  });

  let afterCursor = matched;
  if (params.cursor) {
    const cursor = params.cursor;
    afterCursor = matched.filter(
      (entry) =>
        entry.publishedAtMs < cursor.t ||
        (entry.publishedAtMs === cursor.t && entry.item.lyricId > cursor.l)
    );
  }

  const page = afterCursor.slice(0, params.limit + 1);
  const hasMore = page.length > params.limit;
  const visible = page.slice(0, params.limit);
  const last = visible[visible.length - 1];
  const nextCursor = hasMore && last
    ? encodeSearchCursor({ t: last.publishedAtMs, l: last.item.lyricId })
    : null;
  return { items: visible.map((entry) => entry.item), nextCursor };
}

export function handleTracksSearchResult(
  searchParams: URLSearchParams,
  repository: PublicLyricsRepository,
  options: { publicBaseUrl?: string } = {}
): Promise<JsonApiResult> {
  return (async () => {
    try {
      const params = parseSearchParams(searchParams);
      const records = await repository.listPublishedLyrics();
      const response = searchPublishedRecords(records, params, options);
      return { status: 200, body: response, revisionId: null };
    } catch (error) {
      if (error instanceof SearchValidationError) {
        return {
          status: 400,
          body: { error: { code: 'validation_failed' as ErrorCode, message: error.message } },
          revisionId: null
        };
      }
      return {
        status: 500,
        body: { error: { code: 'internal' as ErrorCode, message: 'Search failed' } },
        revisionId: null
      };
    }
  })();
}
