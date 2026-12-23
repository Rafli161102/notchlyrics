import {
  documentHasWordTimings,
  validateLyricsDocument,
  type LyricsDocumentV1
} from './lyrics-document';
import {
  COMMUNITY_LICENSE,
  communityPublicBaseUrl,
  trackWebUrl
} from './presentation';

export const LOOKUP_DURATION_TOLERANCE_MS = 3000;

export interface LookupParams {
  title: string;
  artist: string;
  album: string;
  durationMs: number | null;
  language: string | null;
}

export interface LookupTrack {
  id: string;
  slug: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number | null;
}

export interface LookupCandidate {
  lyricId: string;
  revisionId: string;
  language: string;
  kind: string;
  document: unknown;
  track: LookupTrack;
  matchTitles: string[];
  publishedAt: string | null;
  updatedAt: string | null;
}

export interface LookupRepository {
  findCandidates(params: LookupParams): Promise<LookupCandidate[]>;
}

export interface LookupMatch {
  lyricId: string;
  revisionId: string;
  track: LookupTrack;
  language: string;
  kind: string;
  hasWordTimings: boolean;
  document: LyricsDocumentV1;
  translations: [];
  source: 'community';
  license: string;
  webUrl: string;
  updatedAt: string | null;
}

export interface LookupCandidateSummary {
  lyricId: string;
  revisionId: string;
  track: LookupTrack;
  language: string;
  kind: string;
  hasWordTimings: boolean;
  updatedAt: string | null;
}

export interface LookupResponse {
  match: LookupMatch | null;
  candidates: LookupCandidateSummary[];
}

export interface ErrorResponse {
  error: { code: string; message: string };
}

export class LookupValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LookupValidationError';
  }
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function scoreCandidate(
  candidate: LookupCandidate,
  params: LookupParams,
  hasWordTimings: boolean
): number {
  const queryTitle = normalizeText(params.title);
  const queryArtist = normalizeText(params.artist);
  const titles = [candidate.track.title, ...candidate.matchTitles].map(normalizeText);
  let score = 0;
  if (titles.includes(queryTitle)) {
    score += 50;
  } else if (titles.some((title) => title.startsWith(queryTitle) || queryTitle.startsWith(title))) {
    score += 20;
  }
  if (queryArtist) {
    const artist = normalizeText(candidate.track.artist);
    if (artist === queryArtist) score += 30;
    else if (artist.includes(queryArtist) || queryArtist.includes(artist)) score += 10;
  }
  if (params.durationMs !== null && candidate.track.durationMs !== null) {
    const delta = Math.abs(candidate.track.durationMs - params.durationMs);
    if (delta <= LOOKUP_DURATION_TOLERANCE_MS) score += 10;
    if (delta <= 500) score += 2;
  }
  if (hasWordTimings) score += 8;
  return score;
}

function timestampValue(value: string | null): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toTrack(candidate: LookupCandidate): LookupTrack {
  return {
    id: candidate.track.id,
    slug: candidate.track.slug,
    title: candidate.track.title,
    artist: candidate.track.artist,
    album: candidate.track.album,
    durationMs: candidate.track.durationMs
  };
}

export async function lookupLyrics(
  params: LookupParams,
  repository: LookupRepository,
  options: { publicBaseUrl?: string } = {}
): Promise<LookupResponse> {
  const title = params.title.trim();
  if (!title) throw new LookupValidationError('title is required');
  const normalizedParams: LookupParams = {
    title,
    artist: params.artist.trim(),
    album: params.album.trim(),
    durationMs: params.durationMs,
    language: params.language ? params.language.trim() : null
  };

  const rawCandidates = await repository.findCandidates(normalizedParams);
  const valid: Array<{
    candidate: LookupCandidate;
    document: LyricsDocumentV1;
    hasWordTimings: boolean;
    score: number;
  }> = [];

  for (const candidate of rawCandidates) {
    if (!candidate.revisionId || !candidate.lyricId) continue;
    if (normalizedParams.language &&
        candidate.language.toLowerCase() !== normalizedParams.language.toLowerCase()) {
      continue;
    }
    if (normalizedParams.durationMs !== null &&
        normalizedParams.durationMs > 0 &&
        candidate.track.durationMs !== null &&
        candidate.track.durationMs > 0 &&
        Math.abs(candidate.track.durationMs - normalizedParams.durationMs) >
          LOOKUP_DURATION_TOLERANCE_MS) {
      continue;
    }
    const validation = validateLyricsDocument(candidate.document, {
      trackDurationMs: candidate.track.durationMs ?? 0
    });
    if (!validation.ok) continue;
    const document = candidate.document as LyricsDocumentV1;
    if (!document.lines.length) continue;
    const hasWordTimings = documentHasWordTimings(document);
    valid.push({
      candidate,
      document,
      hasWordTimings,
      score: scoreCandidate(candidate, normalizedParams, hasWordTimings)
    });
  }

  valid.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const timeDiff =
      timestampValue(b.candidate.updatedAt ?? b.candidate.publishedAt) -
      timestampValue(a.candidate.updatedAt ?? a.candidate.publishedAt);
    if (timeDiff !== 0) return timeDiff;
    return a.candidate.lyricId.localeCompare(b.candidate.lyricId);
  });

  if (!valid.length) return { match: null, candidates: [] };

  const baseUrl = communityPublicBaseUrl(options.publicBaseUrl);
  const best = valid[0];
  const match: LookupMatch = {
    lyricId: best.candidate.lyricId,
    revisionId: best.candidate.revisionId,
    track: toTrack(best.candidate),
    language: best.candidate.language,
    kind: best.candidate.kind,
    hasWordTimings: best.hasWordTimings,
    document: best.document,
    translations: [],
    source: 'community',
    license: COMMUNITY_LICENSE,
    webUrl: trackWebUrl(best.candidate.track.slug, baseUrl),
    updatedAt: best.candidate.updatedAt
  };

  const candidates: LookupCandidateSummary[] = valid.slice(1, 6).map(({ candidate, hasWordTimings }) => ({
    lyricId: candidate.lyricId,
    revisionId: candidate.revisionId,
    track: toTrack(candidate),
    language: candidate.language,
    kind: candidate.kind,
    hasWordTimings,
    updatedAt: candidate.updatedAt
  }));

  return { match, candidates };
}

export function parseLookupParams(searchParams: URLSearchParams): LookupParams {
  const title = (searchParams.get('title') || '').trim();
  if (!title) throw new LookupValidationError('title is required');
  const rawDuration = searchParams.get('durationMs') ?? searchParams.get('duration_ms');
  let durationMs: number | null = null;
  if (rawDuration !== null && rawDuration.trim() !== '') {
    if (!/^\d+$/.test(rawDuration.trim())) {
      throw new LookupValidationError('durationMs must be a non-negative integer');
    }
    durationMs = Number(rawDuration.trim());
    if (!Number.isSafeInteger(durationMs)) {
      throw new LookupValidationError('durationMs is out of range');
    }
  }
  const language = (searchParams.get('language') || '').trim() || null;
  return {
    title,
    artist: (searchParams.get('artist') || '').trim(),
    album: (searchParams.get('album') || '').trim(),
    durationMs,
    language
  };
}

export interface LookupHttpResult {
  status: number;
  body: LookupResponse | ErrorResponse;
  revisionId: string | null;
}

export async function handleLookupRequest(
  searchParams: URLSearchParams,
  repository: LookupRepository,
  options: { publicBaseUrl?: string } = {}
): Promise<LookupHttpResult> {
  try {
    const params = parseLookupParams(searchParams);
    const response = await lookupLyrics(params, repository, options);
    return {
      status: 200,
      body: response,
      revisionId: response.match?.revisionId ?? null
    };
  } catch (error) {
    if (error instanceof LookupValidationError) {
      return {
        status: 400,
        body: { error: { code: 'validation_failed', message: error.message } },
        revisionId: null
      };
    }
    return {
      status: 500,
      body: { error: { code: 'internal', message: 'Lookup failed' } },
      revisionId: null
    };
  }
}
