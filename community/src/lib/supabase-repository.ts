import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  LookupCandidate,
  LookupParams,
  LookupRepository
} from './lookup';

interface LookupRpcRow {
  lyric_id: string;
  revision_id: string;
  language: string;
  kind: string;
  document: unknown;
  published_at: string | null;
  updated_at: string | null;
  track_id: string;
  track_slug: string;
  track_title: string;
  track_artist: string;
  track_album: string | null;
  track_duration_ms: number | string | null;
  match_titles: string[] | null;
}

/**
 * Server-side lookup repository backed by the `lookup_lyrics_candidates`
 * Postgres function (one round trip). Pass the admin client (secret key) from
 * the `@supabase/server` context. The RPC is executable only by service_role,
 * while direct table reads stay protected by RLS.
 */
export function createSupabaseLookupRepository(client: SupabaseClient): LookupRepository {
  return {
    async findCandidates(params: LookupParams): Promise<LookupCandidate[]> {
      const { data, error } = await client.rpc('lookup_lyrics_candidates', {
        p_title: params.title,
        p_artist: params.artist,
        p_language: params.language ?? ''
      });
      if (error) throw new Error('Lookup query failed');
      const rows = (data ?? []) as LookupRpcRow[];
      return rows.map((row) => ({
        lyricId: row.lyric_id,
        revisionId: row.revision_id,
        language: row.language,
        kind: row.kind,
        document: row.document,
        track: {
          id: row.track_id,
          slug: row.track_slug,
          title: row.track_title,
          artist: row.track_artist,
          album: row.track_album,
          durationMs: row.track_duration_ms === null ? null : Number(row.track_duration_ms)
        },
        matchTitles: row.match_titles ?? [],
        publishedAt: row.published_at,
        updatedAt: row.updated_at
      }));
    }
  };
}
