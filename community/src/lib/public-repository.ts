import type { SupabaseClient } from '@supabase/supabase-js';

export interface TrackSummary {
  id: string;
  slug: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number | null;
}

export interface ContributorSummary {
  id: string;
  username: string;
  displayName: string | null;
  avatarColor: string | null;
}

export interface PublicProfileRecord extends ContributorSummary {
  createdAt: string | null;
}

export interface LyricMeta {
  id: string;
  trackId: string;
  language: string;
  kind: string;
  baseLyricId: string | null;
  status: string;
  createdBy: string | null;
  createdAt: string | null;
  publishedAt: string | null;
  currentRevisionId: string | null;
  currentPublishedRevisionId: string | null;
}

export interface RevisionRecord {
  id: string;
  lyricId: string;
  revisionNo: number;
  status: string;
  document: unknown;
  changeSummary: string | null;
  createdBy: string | null;
  reviewedBy: string | null;
  createdAt: string | null;
  reviewedAt: string | null;
}

export interface PublicLyricRecord {
  lyric: LyricMeta;
  track: TrackSummary;
  revision: RevisionRecord;
  contributor: ContributorSummary | null;
  aliasTitles: string[];
  aliasArtists: string[];
}

export interface LyricRevisionsResult {
  lyric: LyricMeta;
  track: TrackSummary;
  revisions: RevisionRecord[];
}

export interface PublicLyricsRepository {
  getPublishedLyric(lyricId: string): Promise<PublicLyricRecord | null>;
  listPublishedLyrics(): Promise<PublicLyricRecord[]>;
  listPublishedLyricRevisions(lyricId: string): Promise<LyricRevisionsResult | null>;
  getPublicProfile(username: string): Promise<PublicProfileRecord | null>;
}

type ThenableRows<T> = PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
}>;

interface LyricRow {
  id: string;
  track_id: string;
  language: string;
  kind: string;
  base_lyric_id: string | null;
  status: string;
  created_by: string | null;
  created_at: string | null;
  published_at: string | null;
  current_revision_id: string | null;
  current_published_revision_id: string | null;
}

interface TrackRow {
  id: string;
  slug: string;
  title: string;
  artist: string;
  album: string | null;
  duration_ms: number | string | null;
}

interface RevisionRow {
  id: string;
  lyric_id: string;
  revision_no: number;
  status: string;
  document: unknown;
  change_summary: string | null;
  created_by: string | null;
  reviewed_by: string | null;
  created_at: string | null;
  reviewed_at: string | null;
}

interface AliasRow {
  track_id: string;
  title: string;
  artist: string;
}

interface ProfileRow {
  id: string;
  username: string;
  display_name: string | null;
  avatar_color: string | null;
  created_at: string | null;
}

const PAGE_SIZE = 1000;
const MAX_ROWS = 10_000;
const IN_CHUNK = 100;

const LYRIC_COLUMNS =
  'id, track_id, language, kind, base_lyric_id, status, created_by, created_at, published_at, current_revision_id, current_published_revision_id';
const TRACK_COLUMNS = 'id, slug, title, artist, album, duration_ms';
const REVISION_COLUMNS =
  'id, lyric_id, revision_no, status, document, change_summary, created_by, reviewed_by, created_at, reviewed_at';
const PROFILE_COLUMNS = 'id, username, display_name, avatar_color, created_at';

async function fetchPaged<T>(page: (from: number, to: number) => ThenableRows<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw new Error('Database query failed');
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) break;
  }
  return rows;
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

async function fetchByIds<Row>(
  ids: string[],
  query: (chunk: string[], from: number, to: number) => ThenableRows<Row>
): Promise<Row[]> {
  const rows: Row[] = [];
  for (const chunk of chunks(ids, IN_CHUNK)) {
    rows.push(...(await fetchPaged<Row>((from, to) => query(chunk, from, to))));
  }
  return rows;
}

function toLyricMeta(row: LyricRow): LyricMeta {
  return {
    id: row.id,
    trackId: row.track_id,
    language: row.language,
    kind: row.kind,
    baseLyricId: row.base_lyric_id,
    status: row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
    publishedAt: row.published_at,
    currentRevisionId: row.current_revision_id,
    currentPublishedRevisionId: row.current_published_revision_id
  };
}

function toTrack(row: TrackRow): TrackSummary {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    artist: row.artist,
    album: row.album,
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms)
  };
}

function toRevision(row: RevisionRow): RevisionRecord {
  return {
    id: row.id,
    lyricId: row.lyric_id,
    revisionNo: row.revision_no,
    status: row.status,
    document: row.document,
    changeSummary: row.change_summary,
    createdBy: row.created_by,
    reviewedBy: row.reviewed_by,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at
  };
}

function toContributor(row: ProfileRow): ContributorSummary {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color
  };
}

export function createSupabasePublicRepository(client: SupabaseClient): PublicLyricsRepository {
  async function fetchAliases(trackIds: string[]): Promise<Map<string, AliasRow[]>> {
    const map = new Map<string, AliasRow[]>();
    if (!trackIds.length) return map;
    const rows = await fetchByIds<AliasRow>(trackIds, (chunk, from, to) =>
      client
        .from('track_aliases')
        .select('track_id, title, artist')
        .in('track_id', chunk)
        .order('id', { ascending: true })
        .range(from, to) as unknown as ThenableRows<AliasRow>
    );
    for (const row of rows) {
      const list = map.get(row.track_id) ?? [];
      list.push(row);
      map.set(row.track_id, list);
    }
    return map;
  }

  async function fetchProfiles(userIds: string[]): Promise<Map<string, ContributorSummary>> {
    const map = new Map<string, ContributorSummary>();
    const unique = Array.from(new Set(userIds));
    if (!unique.length) return map;
    const rows = await fetchByIds<ProfileRow>(unique, (chunk, from, to) =>
      client
        .from('profiles')
        .select(PROFILE_COLUMNS)
        .in('id', chunk)
        .is('deleted_at', null)
        .order('id', { ascending: true })
        .range(from, to) as unknown as ThenableRows<ProfileRow>
    );
    for (const row of rows) map.set(row.id, toContributor(row));
    return map;
  }

  async function fetchTracks(trackIds: string[]): Promise<Map<string, TrackRow>> {
    const rows = await fetchByIds<TrackRow>(trackIds, (chunk, from, to) =>
      client
        .from('tracks')
        .select(TRACK_COLUMNS)
        .in('id', chunk)
        .order('id', { ascending: true })
        .range(from, to) as unknown as ThenableRows<TrackRow>
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  async function fetchRevisions(revisionIds: string[]): Promise<Map<string, RevisionRow>> {
    const rows = await fetchByIds<RevisionRow>(revisionIds, (chunk, from, to) =>
      client
        .from('lyric_revisions')
        .select(REVISION_COLUMNS)
        .in('id', chunk)
        .in('status', ['published', 'superseded'])
        .order('id', { ascending: true })
        .range(from, to) as unknown as ThenableRows<RevisionRow>
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  return {
    async getPublishedLyric(lyricId: string): Promise<PublicLyricRecord | null> {
      const { data: lyricData, error: lyricError } = await client
        .from('lyrics')
        .select(LYRIC_COLUMNS)
        .eq('id', lyricId)
        .eq('status', 'published')
        .maybeSingle();
      if (lyricError) throw new Error('Lyric query failed');
      const lyricRow = lyricData as LyricRow | null;
      if (!lyricRow || !lyricRow.current_published_revision_id) return null;

      const [trackResult, revisionResult, aliasMap, profileMap] = await Promise.all([
        client
          .from('tracks')
          .select(TRACK_COLUMNS)
          .eq('id', lyricRow.track_id)
          .maybeSingle(),
        client
          .from('lyric_revisions')
          .select(REVISION_COLUMNS)
          .eq('id', lyricRow.current_published_revision_id)
          .in('status', ['published', 'superseded'])
          .maybeSingle(),
        fetchAliases([lyricRow.track_id]),
        lyricRow.created_by
          ? fetchProfiles([lyricRow.created_by])
          : Promise.resolve(new Map<string, ContributorSummary>())
      ]);
      if (trackResult.error || revisionResult.error) throw new Error('Lyric relation query failed');
      const trackRow = trackResult.data as TrackRow | null;
      const revisionRow = revisionResult.data as RevisionRow | null;
      if (!trackRow || !revisionRow) return null;
      const aliases = aliasMap.get(trackRow.id) ?? [];
      return {
        lyric: toLyricMeta(lyricRow),
        track: toTrack(trackRow),
        revision: toRevision(revisionRow),
        contributor: lyricRow.created_by
          ? profileMap.get(lyricRow.created_by) ?? null
          : null,
        aliasTitles: aliases.map((alias) => alias.title),
        aliasArtists: aliases.map((alias) => alias.artist).filter(Boolean)
      };
    },

    async listPublishedLyrics(): Promise<PublicLyricRecord[]> {
      const lyricRows = await fetchPaged<LyricRow>((from, to) =>
        client
          .from('lyrics')
          .select(LYRIC_COLUMNS)
          .eq('status', 'published')
          .not('current_published_revision_id', 'is', null)
          .order('id', { ascending: true })
          .range(from, to) as unknown as ThenableRows<LyricRow>
      );
      if (!lyricRows.length) return [];
      const trackIds = Array.from(new Set(lyricRows.map((row) => row.track_id)));
      const revisionIds = Array.from(
        new Set(
          lyricRows
            .map((row) => row.current_published_revision_id)
            .filter((id): id is string => Boolean(id))
        )
      );
      const creatorIds = lyricRows
        .map((row) => row.created_by)
        .filter((id): id is string => Boolean(id));

      const [tracks, revisions, aliasMap, profileMap] = await Promise.all([
        fetchTracks(trackIds),
        fetchRevisions(revisionIds),
        fetchAliases(trackIds),
        fetchProfiles(creatorIds)
      ]);

      const records: PublicLyricRecord[] = [];
      for (const lyricRow of lyricRows) {
        if (!lyricRow.current_published_revision_id) continue;
        const trackRow = tracks.get(lyricRow.track_id);
        const revisionRow = revisions.get(lyricRow.current_published_revision_id);
        if (!trackRow || !revisionRow) continue;
        const aliases = aliasMap.get(trackRow.id) ?? [];
        records.push({
          lyric: toLyricMeta(lyricRow),
          track: toTrack(trackRow),
          revision: toRevision(revisionRow),
          contributor: lyricRow.created_by
            ? profileMap.get(lyricRow.created_by) ?? null
            : null,
          aliasTitles: aliases.map((alias) => alias.title),
          aliasArtists: aliases.map((alias) => alias.artist).filter(Boolean)
        });
      }
      return records;
    },

    async listPublishedLyricRevisions(lyricId: string): Promise<LyricRevisionsResult | null> {
      const { data: lyricData, error: lyricError } = await client
        .from('lyrics')
        .select(LYRIC_COLUMNS)
        .eq('id', lyricId)
        .eq('status', 'published')
        .maybeSingle();
      if (lyricError) throw new Error('Lyric query failed');
      const lyricRow = lyricData as LyricRow | null;
      if (!lyricRow) return null;
      const [trackResult, revisions] = await Promise.all([
        client
          .from('tracks')
          .select(TRACK_COLUMNS)
          .eq('id', lyricRow.track_id)
          .maybeSingle(),
        fetchPaged<RevisionRow>((from, to) =>
          client
            .from('lyric_revisions')
            .select(REVISION_COLUMNS)
            .eq('lyric_id', lyricId)
            .in('status', ['published', 'superseded'])
            .order('revision_no', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to) as unknown as ThenableRows<RevisionRow>
        )
      ]);
      if (trackResult.error) throw new Error('Track query failed');
      const trackRow = trackResult.data as TrackRow | null;
      if (!trackRow) return null;
      return {
        lyric: toLyricMeta(lyricRow),
        track: toTrack(trackRow),
        revisions: revisions.map(toRevision)
      };
    },

    async getPublicProfile(username: string): Promise<PublicProfileRecord | null> {
      const { data, error } = await client
        .from('profiles')
        .select(PROFILE_COLUMNS)
        .eq('username', username)
        .is('deleted_at', null)
        .maybeSingle();
      if (error) throw new Error('Profile query failed');
      const row = data as ProfileRow | null;
      if (!row) return null;
      return { ...toContributor(row), createdAt: row.created_at };
    }
  };
}
