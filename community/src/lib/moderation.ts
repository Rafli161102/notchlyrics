import { validateLyricsDocument, type LyricsDocumentV1 } from './lyrics-document';
import { getServerSupabaseClient } from './supabase-server';

interface PendingLyricRow {
  id: string;
  track_id: string;
  language: string;
  kind: string;
  current_revision_id: string | null;
  created_by: string | null;
  created_at: string | null;
}

interface TrackRow {
  id: string;
  title: string;
  artist: string;
  duration_ms: number | null;
}

interface RevisionRow {
  id: string;
  lyric_id: string;
  revision_no: number;
  document: unknown;
  change_summary: string | null;
  created_at: string | null;
}

interface ProfileRow {
  id: string;
  username: string;
}

export interface PendingLyric {
  id: string;
  language: string;
  kind: string;
  createdAt: string | null;
  contributor: string;
  track: { title: string; artist: string };
  revision: {
    id: string;
    number: number;
    createdAt: string | null;
    changeSummary: string | null;
    document: LyricsDocumentV1 | null;
    validationError: string | null;
  };
}

export async function listPendingLyrics(): Promise<PendingLyric[]> {
  const supabase = getServerSupabaseClient();
  if (!supabase) throw new Error('Community database is not configured');

  const { data: rawLyrics, error: lyricsError } = await supabase
    .from('lyrics')
    .select('id, track_id, language, kind, current_revision_id, created_by, created_at')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(50);
  if (lyricsError) throw new Error(`Could not load moderation queue: ${lyricsError.message}`);
  const lyrics = (rawLyrics ?? []) as PendingLyricRow[];
  if (!lyrics.length) return [];

  const trackIds = Array.from(new Set(lyrics.map((lyric) => lyric.track_id)));
  const revisionIds = Array.from(new Set(
    lyrics.map((lyric) => lyric.current_revision_id).filter((id): id is string => Boolean(id))
  ));
  const contributorIds = Array.from(new Set(
    lyrics.map((lyric) => lyric.created_by).filter((id): id is string => Boolean(id))
  ));
  const [trackResult, revisionResult, profileResult] = await Promise.all([
    supabase.from('tracks').select('id, title, artist, duration_ms').in('id', trackIds),
    revisionIds.length
      ? supabase.from('lyric_revisions')
        .select('id, lyric_id, revision_no, document, change_summary, created_at')
        .in('id', revisionIds)
      : Promise.resolve({ data: [], error: null }),
    contributorIds.length
      ? supabase.from('profiles').select('id, username').in('id', contributorIds)
      : Promise.resolve({ data: [], error: null })
  ]);
  if (trackResult.error || revisionResult.error || profileResult.error) {
    throw new Error('Could not load moderation queue relations');
  }

  const tracks = new Map(((trackResult.data ?? []) as TrackRow[]).map((row) => [row.id, row]));
  const revisions = new Map(((revisionResult.data ?? []) as RevisionRow[]).map((row) => [row.id, row]));
  const profiles = new Map(((profileResult.data ?? []) as ProfileRow[]).map((row) => [row.id, row]));

  const result = lyrics.flatMap((lyric) => {
    const track = tracks.get(lyric.track_id);
    const revision = lyric.current_revision_id ? revisions.get(lyric.current_revision_id) : null;
    if (!track || !revision || revision.lyric_id !== lyric.id) return [];
    const validation = validateLyricsDocument(revision.document, {
      trackDurationMs: track.duration_ms ?? 0
    });
    const validatedDocument = validation.ok
      ? revision.document as LyricsDocumentV1
      : null;
    const document = validatedDocument && validatedDocument.lines.length
      ? validatedDocument
      : null;
    return [{
      id: lyric.id,
      language: lyric.language,
      kind: lyric.kind,
      createdAt: lyric.created_at,
      contributor: lyric.created_by
        ? profiles.get(lyric.created_by)?.username ?? 'unknown'
        : 'deleted account',
      track: { title: track.title, artist: track.artist },
      revision: {
        id: revision.id,
        number: revision.revision_no,
        createdAt: revision.created_at,
        changeSummary: revision.change_summary,
        document,
        validationError: document ? null : validation.ok ? 'Document has no lyric lines' : validation.error
      }
    }];
  });
  if (result.length !== lyrics.length) {
    throw new Error('Moderation queue contains a lyric with missing track or revision data');
  }
  return result;
}
