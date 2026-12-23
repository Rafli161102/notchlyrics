import {
  COMMUNITY_LICENSE,
  trackWebUrl
} from './presentation';
import { validateLyricsDocument, type LyricsDocumentV1 } from './lyrics-document';
import type {
  PublicLyricsRepository,
  PublicProfileRecord
} from './public-repository';
import {
  SearchValidationError,
  parseSearchParams,
  searchPublishedRecords,
  type SearchItem
} from './search';
import {
  buildProfileView,
  buildRecentRecords,
  buildTrackView,
  selectTrackLyric,
  summarizeRecords,
  validatedRecord,
  type ProfileViewData,
  type StatSummary,
  type TrackLyricEntry,
  type TrackViewData
} from './site-view';
import { createSupabasePublicRepository } from './public-repository';
import { getServerSupabaseClient } from './supabase-server';

export const EMPTY_STATS: StatSummary = {
  lyrics: 0,
  languages: 0,
  wordLevel: 0,
  contributors: 0
};

export function getPublicRepository(): PublicLyricsRepository | null {
  const client = getServerSupabaseClient();
  return client ? createSupabasePublicRepository(client) : null;
}

export interface HomeViewData {
  stats: StatSummary;
  recent: Array<{
    lyricId: string;
    slug: string;
    title: string;
    artist: string;
    language: string;
    hasWordTimings: boolean;
    publishedAt: string | null;
    updatedAt: string | null;
    contributor: { username: string; displayName: string | null } | null;
  }>;
  available: boolean;
}

export async function loadHomeData(): Promise<HomeViewData> {
  const repository = getPublicRepository();
  if (!repository) return { stats: EMPTY_STATS, recent: [], available: false };
  try {
    const records = await repository.listPublishedLyrics();
    const stats = summarizeRecords(records);
    const recent = buildRecentRecords(records, 6).flatMap((record) => {
      const contributor = record.contributor
        ? { username: record.contributor.username, displayName: record.contributor.displayName }
        : null;
      return [
        {
          lyricId: record.lyric.id,
          slug: record.track.slug,
          title: record.track.title,
          artist: record.track.artist,
          language: record.lyric.language,
          hasWordTimings: validatedRecord(record)?.hasWordTimings ?? false,
          publishedAt: record.lyric.publishedAt,
          updatedAt: record.revision.reviewedAt ?? record.revision.createdAt,
          contributor
        }
      ];
    });
    return { stats, recent, available: true };
  } catch {
    return { stats: EMPTY_STATS, recent: [], available: false };
  }
}

export interface SearchFilters {
  q: string;
  language: string;
  hasWordTimings: string;
  limit: string;
}

export interface SearchViewData {
  filters: SearchFilters;
  items: SearchItem[];
  nextCursor: string | null;
  invalid: boolean;
  availableLanguages: string[];
  available: boolean;
}

export function readSearchFilters(searchParams: URLSearchParams): SearchFilters {
  return {
    q: (searchParams.get('q') ?? '').slice(0, 200),
    language: (searchParams.get('language') ?? '').slice(0, 35),
    hasWordTimings: searchParams.get('hasWordTimings') ?? '',
    limit: searchParams.get('limit') ?? ''
  };
}

export async function loadSearchData(
  searchParams: URLSearchParams
): Promise<SearchViewData> {
  const filters = readSearchFilters(searchParams);
  const repository = getPublicRepository();
  if (!repository) {
    return {
      filters,
      items: [],
      nextCursor: null,
      invalid: false,
      availableLanguages: [],
      available: false
    };
  }
  try {
    const records = await repository.listPublishedLyrics();
    const availableLanguages = Array.from(
      new Set(records.map((record) => record.lyric.language))
    ).sort();
    try {
      const params = parseSearchParams(searchParams);
      const response = searchPublishedRecords(records, params);
      return {
        filters,
        items: response.items,
        nextCursor: response.nextCursor,
        invalid: false,
        availableLanguages,
        available: true
      };
    } catch (error) {
      if (error instanceof SearchValidationError) {
        return {
          filters,
          items: [],
          nextCursor: null,
          invalid: true,
          availableLanguages,
          available: true
        };
      }
      throw error;
    }
  } catch {
    return {
      filters,
      items: [],
      nextCursor: null,
      invalid: false,
      availableLanguages: [],
      available: false
    };
  }
}

export interface TrackPageData {
  track: TrackViewData;
  selected: TrackLyricEntry;
}

export async function loadTrackPage(
  slug: string,
  requestedLyricId: string | null
): Promise<TrackPageData | null> {
  const repository = getPublicRepository();
  if (!repository) return null;
  try {
    const records = await repository.listPublishedLyrics();
    const track = buildTrackView(records, slug);
    if (!track) return null;
    const selected = selectTrackLyric(track, requestedLyricId);
    if (!selected) return null;
    return { track, selected };
  } catch {
    return null;
  }
}

export interface PublicRevisionEntry {
  id: string;
  revisionNo: number;
  status: string;
  changeSummary: string | null;
  createdAt: string | null;
  reviewedAt: string | null;
  hasWordTimings: boolean;
  document: LyricsDocumentV1;
}

export interface RevisionsPageData {
  track: { slug: string; title: string; artist: string; webUrl: string };
  lyric: {
    id: string;
    language: string;
    kind: string;
    publishedAt: string | null;
    license: string;
  };
  revisions: PublicRevisionEntry[];
}

export async function loadRevisionsPage(
  slug: string,
  requestedLyricId: string | null
): Promise<RevisionsPageData | null> {
  const repository = getPublicRepository();
  if (!repository) return null;
  try {
    const records = await repository.listPublishedLyrics();
    const track = buildTrackView(records, slug);
    if (!track) return null;
    const selected = selectTrackLyric(track, requestedLyricId);
    if (!selected) return null;
    const result = await repository.listPublishedLyricRevisions(selected.lyricId);
    if (!result) return null;
    const revisions: PublicRevisionEntry[] = [];
    for (const revision of result.revisions) {
      const validation = validateLyricsDocument(revision.document, {
        trackDurationMs: result.track.durationMs ?? 0
      });
      if (!validation.ok) continue;
      const document = revision.document as LyricsDocumentV1;
      revisions.push({
        id: revision.id,
        revisionNo: revision.revisionNo,
        status: revision.status,
        changeSummary: revision.changeSummary,
        createdAt: revision.createdAt,
        reviewedAt: revision.reviewedAt,
        hasWordTimings: document.lines.some((line) => (line.words?.length ?? 0) > 0),
        document
      });
    }
    if (!revisions.length) return null;
    return {
      track: {
        slug: track.slug,
        title: track.title,
        artist: track.artist,
        webUrl: track.webUrl
      },
      lyric: {
        id: selected.lyricId,
        language: selected.language,
        kind: selected.kind,
        publishedAt: selected.publishedAt,
        license: COMMUNITY_LICENSE
      },
      revisions
    };
  } catch {
    return null;
  }
}

export async function loadProfilePage(username: string): Promise<ProfileViewData | null> {
  if (!/^[a-z0-9_]{3,30}$/.test(username)) return null;
  const repository = getPublicRepository();
  if (!repository) return null;
  try {
    const [profile, records] = await Promise.all([
      repository.getPublicProfile(username),
      repository.listPublishedLyrics()
    ]);
    if (!profile) return null;
    return buildProfileView(profile, records);
  } catch {
    return null;
  }
}

export async function listSitemapRecords(): Promise<{
  tracks: Array<{ slug: string; updatedAt: string | null }>;
  profiles: string[];
}> {
  const repository = getPublicRepository();
  if (!repository) return { tracks: [], profiles: [] };
  try {
    const records = await repository.listPublishedLyrics();
    const trackMap = new Map<string, string | null>();
    const profiles = new Set<string>();
    for (const record of records) {
      const previous = trackMap.get(record.track.slug);
      const updated = record.lyric.publishedAt;
      if (!previous || (updated && updated > previous)) {
        trackMap.set(record.track.slug, updated);
      }
      if (record.contributor) profiles.add(record.contributor.username);
    }
    return {
      tracks: Array.from(trackMap.entries()).map(([slug, updatedAt]) => ({ slug, updatedAt })),
      profiles: Array.from(profiles).sort()
    };
  } catch {
    return { tracks: [], profiles: [] };
  }
}

export interface ApiEndpointDoc {
  method: string;
  path: string;
  summaryKey:
    | 'apiDescHealth'
    | 'apiDescSearch'
    | 'apiDescLookup'
    | 'apiDescLyric'
    | 'apiDescRevisions'
    | 'apiDescExport';
}

export const API_ENDPOINTS: ApiEndpointDoc[] = [
  { method: 'GET', path: '/api/v1/health', summaryKey: 'apiDescHealth' },
  { method: 'GET', path: '/api/v1/tracks/search', summaryKey: 'apiDescSearch' },
  { method: 'GET', path: '/api/v1/lyrics/lookup', summaryKey: 'apiDescLookup' },
  { method: 'GET', path: '/api/v1/lyrics/{id}', summaryKey: 'apiDescLyric' },
  { method: 'GET', path: '/api/v1/lyrics/{id}/revisions', summaryKey: 'apiDescRevisions' },
  { method: 'GET', path: '/api/v1/lyrics/{id}/export?format=lrc|yrc|json', summaryKey: 'apiDescExport' }
];

export { trackWebUrl };
export type { PublicProfileRecord };
