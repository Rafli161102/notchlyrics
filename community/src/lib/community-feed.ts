import { getAuthUser } from './auth-server';
import { getServerSupabaseClient } from './supabase-server';

const FEED_LIMIT = 12;

const FEED_STATUSES = [
  'draft',
  'pending',
  'published',
  'changes_requested',
  'rejected',
  'archived'
] as const;

export type FeedStatus = (typeof FEED_STATUSES)[number];

interface LyricRow {
  id: string;
  track_id: string;
  language: string;
  kind: string;
  status: string;
  current_revision_id: string | null;
  current_published_revision_id: string | null;
  created_by: string | null;
  created_at: string | null;
  published_at: string | null;
}

interface TrackRow {
  id: string;
  title: string;
  artist: string;
}

interface RevisionRow {
  id: string;
  revision_no: number;
  change_summary: string | null;
}

interface ProfileRow {
  id: string;
  username: string;
  display_name: string | null;
}

interface RecommendedTrackRow {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  duration_ms: number | string | null;
  language_original: string | null;
}

export interface CommunityFeedEntry {
  id: string;
  status: FeedStatus;
  language: string;
  kind: string;
  createdAt: string | null;
  publishedAt: string | null;
  contributor: string;
  track: { title: string; artist: string };
  revision: { number: number; summary: string | null } | null;
}

export interface RecommendedTrack {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number | null;
  languageOriginal: string | null;
}

export interface CommunityFeedData {
  recentPublished: CommunityFeedEntry[];
  mySubmissions: CommunityFeedEntry[];
  recommendedTracks: RecommendedTrack[];
}

function isFeedStatus(value: string): value is FeedStatus {
  return FEED_STATUSES.some((status) => status === value);
}

async function hydrateLyrics(
  userId: string,
  lyrics: LyricRow[]
): Promise<CommunityFeedEntry[]> {
  if (!lyrics.length) return [];
  const supabase = getServerSupabaseClient();
  if (!supabase) throw new Error('Community database is not configured');

  const trackIds = Array.from(new Set(lyrics.map((lyric) => lyric.track_id)));
  const revisionIds = Array.from(new Set(
    lyrics.flatMap((lyric) => [
      lyric.current_revision_id,
      lyric.current_published_revision_id
    ]).filter((id): id is string => Boolean(id))
  ));
  const contributorIds = Array.from(new Set(
    lyrics.map((lyric) => lyric.created_by).filter((id): id is string => Boolean(id))
  ));
  const [trackResult, revisionResult, profileResult] = await Promise.all([
    supabase.from('tracks').select('id, title, artist').in('id', trackIds),
    revisionIds.length
      ? supabase.from('lyric_revisions')
        .select('id, revision_no, change_summary')
        .in('id', revisionIds)
      : Promise.resolve({ data: [], error: null }),
    contributorIds.length
      ? supabase.from('profiles').select('id, username, display_name').in('id', contributorIds)
      : Promise.resolve({ data: [], error: null })
  ]);
  if (trackResult.error || revisionResult.error || profileResult.error) {
    throw new Error('Could not load community feed relations');
  }

  const tracks = new Map(((trackResult.data ?? []) as TrackRow[]).map((row) => [row.id, row]));
  const revisions = new Map(
    ((revisionResult.data ?? []) as RevisionRow[]).map((row) => [row.id, row])
  );
  const profiles = new Map(((profileResult.data ?? []) as ProfileRow[]).map((row) => [row.id, row]));

  return lyrics.map((lyric) => {
    const track = tracks.get(lyric.track_id);
    if (!track) throw new Error(`Community feed lyric ${lyric.id} has no track`);
    if (!isFeedStatus(lyric.status)) {
      throw new Error(`Community feed lyric ${lyric.id} has an invalid status`);
    }

    const revisionId = lyric.status === 'published'
      ? lyric.current_published_revision_id
      : lyric.current_revision_id;
    const revision = revisionId ? revisions.get(revisionId) : null;
    if (revisionId && !revision) {
      throw new Error(`Community feed lyric ${lyric.id} has no current revision`);
    }
    const profile = lyric.created_by ? profiles.get(lyric.created_by) : null;

    return {
      id: lyric.id,
      status: lyric.status,
      language: lyric.language,
      kind: lyric.kind,
      createdAt: lyric.created_at,
      publishedAt: lyric.published_at,
      contributor: lyric.created_by === userId
        ? 'you'
        : profile?.display_name || profile?.username || 'community member',
      track: { title: track.title, artist: track.artist },
      revision: revision
        ? { number: revision.revision_no, summary: revision.change_summary }
        : null
    };
  });
}

export async function loadCommunityFeed(): Promise<CommunityFeedData | null> {
  const user = await getAuthUser();
  if (!user) throw new Error('Authentication is required to load the community feed');
  const userId = user.id;
  const supabase = getServerSupabaseClient();
  if (!supabase) return null;

  const [mineResult, recentResult, recommendationsResult] = await Promise.all([
    supabase
      .from('lyrics')
      .select('id, track_id, language, kind, status, current_revision_id, current_published_revision_id, created_by, created_at, published_at')
      .eq('created_by', userId)
      .order('created_at', { ascending: false })
      .limit(FEED_LIMIT),
    supabase
      .from('lyrics')
      .select('id, track_id, language, kind, status, current_revision_id, current_published_revision_id, created_by, created_at, published_at')
      .eq('status', 'published')
      .order('published_at', { ascending: false })
      .limit(FEED_LIMIT),
    supabase.rpc('recommend_tracks_without_lyrics', { p_limit: FEED_LIMIT })
  ]);
  if (mineResult.error || recentResult.error || recommendationsResult.error) {
    throw new Error('Could not load community feed');
  }

  const myRows = (mineResult.data ?? []) as LyricRow[];
  const recentRows = (recentResult.data ?? []) as LyricRow[];
  const [mySubmissions, recentPublished] = await Promise.all([
    hydrateLyrics(userId, myRows),
    hydrateLyrics(userId, recentRows)
  ]);
  const recommendedTracks = ((recommendationsResult.data ?? []) as RecommendedTrackRow[])
    .map((track) => ({
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationMs: track.duration_ms === null ? null : Number(track.duration_ms),
      languageOriginal: track.language_original
    }));
  return { mySubmissions, recentPublished, recommendedTracks };
}
