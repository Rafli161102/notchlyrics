-- Single-round-trip lookup for GET /api/v1/lyrics/lookup.
-- Runs as the function owner (bypasses RLS) so only the server's secret key
-- may execute it; execute is revoked from anon/authenticated.
-- Mirrors the matching rules in community/src/lib/supabase-repository.ts.

create or replace function public.lookup_lyrics_candidates(
  p_title text,
  p_artist text default '',
  p_language text default ''
)
returns table (
  lyric_id uuid,
  revision_id uuid,
  language text,
  kind text,
  document jsonb,
  published_at timestamptz,
  updated_at timestamptz,
  track_id uuid,
  track_slug text,
  track_title text,
  track_artist text,
  track_album text,
  track_duration_ms bigint,
  match_titles text[]
)
language sql
stable
security definer
set search_path = public
as $$
  with params as (
    select
      nullif(translate(btrim(coalesce(p_title, '')), '%_\', ''), '') as title,
      nullif(translate(btrim(coalesce(p_artist, '')), '%_\', ''), '') as artist,
      nullif(btrim(coalesce(p_language, '')), '') as language
  ),
  matched_tracks as (
    select t.id, t.slug, t.title, t.artist, t.album, t.duration_ms
    from public.tracks t
    cross join params p
    where p.title is not null
      and t.merged_into_id is null
      and t.title ilike '%' || p.title || '%'
      and (p.artist is null or t.artist ilike '%' || p.artist || '%')
    union
    select t.id, t.slug, t.title, t.artist, t.album, t.duration_ms
    from public.track_aliases a
    join public.tracks t on t.id = a.track_id
    cross join params p
    where p.title is not null
      and t.merged_into_id is null
      and a.title ilike '%' || p.title || '%'
      and (p.artist is null or a.artist ilike '%' || p.artist || '%')
  )
  select
    l.id as lyric_id,
    r.id as revision_id,
    l.language,
    l.kind,
    r.document,
    l.published_at,
    coalesce(r.reviewed_at, r.created_at) as updated_at,
    t.id as track_id,
    t.slug as track_slug,
    t.title as track_title,
    t.artist as track_artist,
    t.album as track_album,
    t.duration_ms as track_duration_ms,
    coalesce(
      (select array_agg(a.title order by a.title) from public.track_aliases a where a.track_id = t.id),
      '{}'::text[]
    ) as match_titles
  from matched_tracks t
  join public.lyrics l
    on l.track_id = t.id
   and l.status = 'published'
   and l.kind = 'original'
  join public.lyric_revisions r
    on r.id = l.current_published_revision_id
   and r.status in ('published', 'superseded')
  cross join params p
  where p.language is null or l.language = p.language
  limit 100;
$$;

revoke all on function public.lookup_lyrics_candidates(text, text, text) from public, anon, authenticated;
grant execute on function public.lookup_lyrics_candidates(text, text, text) to service_role;
