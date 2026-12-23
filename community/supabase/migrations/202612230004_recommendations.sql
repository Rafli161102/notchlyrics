-- Recommended tracks have no published or active lyric submission.
create or replace function public.recommend_tracks_without_lyrics(p_limit integer default 12)
returns table (
  id uuid,
  title text,
  artist text,
  album text,
  duration_ms bigint,
  language_original text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    t.id,
    t.title,
    t.artist,
    t.album,
    t.duration_ms,
    t.language_original
  from public.tracks t
  where t.merged_into_id is null
    and not t.locked
    and not exists (
      select 1
      from public.lyrics l
      where l.track_id = t.id
        and l.status in ('draft', 'pending', 'published', 'changes_requested')
    )
  order by t.created_at desc, t.id
  limit greatest(1, least(coalesce(p_limit, 12), 50));
$$;

revoke all on function public.recommend_tracks_without_lyrics(integer)
  from public, anon, authenticated;
grant execute on function public.recommend_tracks_without_lyrics(integer)
  to service_role;
