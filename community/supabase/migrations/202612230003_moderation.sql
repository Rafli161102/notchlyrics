-- Atomic review decisions for the first moderator CMS.
create or replace function public.moderate_pending_lyric(
  p_lyric_id uuid,
  p_decision text,
  p_note text,
  p_actor_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  lyric_row public.lyrics%rowtype;
  revision_row public.lyric_revisions%rowtype;
  actor_role text;
  clean_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_decision is null or p_decision not in ('approve', 'reject', 'request_changes') then
    raise exception 'invalid moderation decision';
  end if;
  if clean_note is null or char_length(clean_note) > 1000 then
    raise exception 'review note is required and must be at most 1000 characters';
  end if;

  select role into actor_role
  from public.profiles
  where id = p_actor_id
    and deleted_at is null
    and (banned_until is null or banned_until <= now());
  if actor_role is null or actor_role not in ('moderator', 'admin') then
    raise exception 'moderator role required';
  end if;

  select * into lyric_row
  from public.lyrics
  where id = p_lyric_id
  for update;
  if not found or lyric_row.status <> 'pending' or lyric_row.current_revision_id is null then
    raise exception 'lyric is not pending review';
  end if;

  select * into revision_row
  from public.lyric_revisions
  where id = lyric_row.current_revision_id
    and lyric_id = lyric_row.id
  for update;
  if not found or revision_row.status <> 'pending' then
    raise exception 'current revision is not pending review';
  end if;

  if p_decision = 'approve' then
    if lyric_row.current_published_revision_id is not null
       and lyric_row.current_published_revision_id <> revision_row.id then
      update public.lyric_revisions
      set status = 'superseded'
      where id = lyric_row.current_published_revision_id
        and lyric_id = lyric_row.id
        and status = 'published';
    end if;
    update public.lyric_revisions
    set status = 'published',
        reviewed_by = p_actor_id,
        reviewed_at = now(),
        review_note = clean_note
    where id = revision_row.id;
    update public.lyrics
    set status = 'published',
        current_published_revision_id = revision_row.id,
        published_at = coalesce(published_at, now())
    where id = lyric_row.id;
  else
    update public.lyric_revisions
    set status = case when p_decision = 'reject' then 'rejected' else 'changes_requested' end,
        reviewed_by = p_actor_id,
        reviewed_at = now(),
        review_note = clean_note
    where id = revision_row.id;
    update public.lyrics
    set status = case
          when current_published_revision_id is not null then 'published'
          when p_decision = 'reject' then 'rejected'
          else 'changes_requested'
        end
    where id = lyric_row.id;
  end if;

  insert into public.audit_log (actor_id, action, target_type, target_id, metadata)
  values (
    p_actor_id,
    'lyric.' || p_decision,
    'lyric',
    lyric_row.id::text,
    jsonb_build_object(
      'revision_id', revision_row.id,
      'revision_no', revision_row.revision_no,
      'note', clean_note
    )
  );
end;
$$;

revoke all on function public.moderate_pending_lyric(uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.moderate_pending_lyric(uuid, text, text, uuid)
  to service_role;
