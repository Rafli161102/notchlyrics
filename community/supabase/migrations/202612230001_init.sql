-- NotchLyrics Community foundation schema (PRD 8.1 / 8.2).
-- Apply with: npm run db:setup (uses SUPABASE_DB_* env or DATABASE_URL).

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- Profiles (auth.users trigger creates a public-safe profile without email)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,30}$'),
  display_name text,
  avatar_color text,
  role text not null default 'member' check (role in ('member', 'trusted', 'moderator', 'admin')),
  locale text not null default 'en',
  banned_until timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_username text;
  candidate text;
  suffix integer := 0;
begin
  base_username := lower(regexp_replace(coalesce(new.raw_user_meta_data ->> 'username', ''), '[^a-z0-9_]', '', 'g'));
  if length(base_username) < 3 or length(base_username) > 30 then
    base_username := 'user_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  candidate := base_username;
  while exists (select 1 from public.profiles where username = candidate) loop
    suffix := suffix + 1;
    candidate := left(base_username, 30 - length('_' || suffix::text)) || '_' || suffix::text;
  end loop;
  insert into public.profiles (id, username, display_name, locale)
  values (
    new.id,
    candidate,
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(nullif(new.raw_user_meta_data ->> 'locale', ''), 'en')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Tracks
-- ---------------------------------------------------------------------------
create table if not exists public.tracks (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  artist text not null,
  album text,
  duration_ms bigint check (duration_ms is null or duration_ms >= 0),
  variant text not null default '',
  language_original text,
  fingerprint text not null unique,
  merged_into_id uuid references public.tracks(id) on delete set null,
  locked boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.tracks_before_write()
returns trigger
language plpgsql
as $$
begin
  new.variant := coalesce(new.variant, '');
  new.fingerprint := encode(
    digest(
      lower(btrim(new.artist)) || '|' || lower(btrim(new.title)) || '|' || lower(btrim(new.variant)),
      'sha256'
    ),
    'hex'
  );
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists tracks_before_write on public.tracks;
create trigger tracks_before_write
  before insert or update of title, artist, variant on public.tracks
  for each row execute function public.tracks_before_write();

create table if not exists public.track_aliases (
  id bigserial primary key,
  track_id uuid not null references public.tracks(id) on delete cascade,
  title text not null,
  artist text not null default '',
  source text,
  created_at timestamptz not null default now(),
  unique (track_id, title, artist)
);

-- ---------------------------------------------------------------------------
-- Lyrics & revisions
-- ---------------------------------------------------------------------------
create table if not exists public.lyrics (
  id uuid primary key default gen_random_uuid(),
  track_id uuid not null references public.tracks(id) on delete cascade,
  language text not null,
  kind text not null default 'original' check (kind in ('original', 'translation')),
  base_lyric_id uuid references public.lyrics(id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'pending', 'published', 'changes_requested', 'rejected', 'archived')),
  current_revision_id uuid,
  current_published_revision_id uuid,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  constraint lyrics_translation_requires_base check (kind = 'original' or base_lyric_id is not null)
);

create table if not exists public.lyric_revisions (
  id uuid primary key default gen_random_uuid(),
  lyric_id uuid not null references public.lyrics(id) on delete cascade,
  revision_no integer not null check (revision_no > 0),
  document jsonb not null,
  change_summary text,
  forked_from_revision_id uuid references public.lyric_revisions(id) on delete set null,
  status text not null default 'draft'
    check (status in ('draft', 'pending', 'changes_requested', 'rejected', 'published', 'superseded', 'withdrawn', 'archived')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  unique (lyric_id, revision_no)
);

alter table public.lyrics
  drop constraint if exists lyrics_current_revision_id_fkey;
alter table public.lyrics
  add constraint lyrics_current_revision_id_fkey
  foreign key (current_revision_id) references public.lyric_revisions(id) on delete set null
  deferrable initially deferred;

alter table public.lyrics
  drop constraint if exists lyrics_current_published_revision_id_fkey;
alter table public.lyrics
  add constraint lyrics_current_published_revision_id_fkey
  foreign key (current_published_revision_id) references public.lyric_revisions(id) on delete set null
  deferrable initially deferred;

-- ---------------------------------------------------------------------------
-- Moderation, engagement, tokens, audit
-- ---------------------------------------------------------------------------
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('track', 'lyric', 'revision', 'comment', 'user')),
  target_id uuid not null,
  reason text not null check (reason in ('spam', 'wrong_timing', 'copyright', 'abuse', 'other')),
  details text,
  reporter_id uuid references auth.users(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by uuid references auth.users(id) on delete set null,
  resolution_note text,
  created_at timestamptz not null default now()
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  lyric_id uuid not null references public.lyrics(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  parent_id uuid references public.comments(id) on delete cascade,
  body text not null check (char_length(body) <= 2000),
  status text not null default 'visible' check (status in ('visible', 'hidden', 'deleted')),
  created_at timestamptz not null default now()
);

create table if not exists public.quality_feedback (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references public.lyric_revisions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('accurate', 'needs_work')),
  created_at timestamptz not null default now(),
  unique (revision_id, user_id)
);

create table if not exists public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  prefix text not null,
  scopes text[] not null default '{}',
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id bigserial primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.rate_limit_events (
  id bigserial primary key,
  scope text not null,
  subject text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  unique (scope, subject, window_start)
);

-- ---------------------------------------------------------------------------
-- Required indexes (PRD 8.2)
-- ---------------------------------------------------------------------------
create index if not exists lyrics_track_status_idx on public.lyrics (track_id, status);
create unique index if not exists lyrics_one_published_original_idx
  on public.lyrics (track_id, language)
  where status = 'published' and kind = 'original';
create index if not exists lyric_revisions_lyric_status_idx on public.lyric_revisions (lyric_id, status);
create index if not exists lyric_revisions_status_created_idx on public.lyric_revisions (status, created_at);
create index if not exists lyric_revisions_document_gin_idx on public.lyric_revisions using gin (document jsonb_path_ops);
create index if not exists reports_status_created_idx on public.reports (status, created_at);
create index if not exists audit_log_created_idx on public.audit_log (created_at desc);
create index if not exists api_tokens_user_idx on public.api_tokens (user_id);
create index if not exists tracks_title_trgm_idx on public.tracks using gin (title gin_trgm_ops);
create index if not exists tracks_artist_trgm_idx on public.tracks using gin (artist gin_trgm_ops);
create index if not exists tracks_search_tsv_idx on public.tracks
  using gin (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(artist, '') || ' ' || coalesce(album, '')));

-- ---------------------------------------------------------------------------
-- Row level security: public read only for published/visible rows.
-- Writes go through the server (secret/service role bypasses RLS).
-- ---------------------------------------------------------------------------
create or replace function public.is_published_lyric(p_lyric_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.lyrics where id = p_lyric_id and status = 'published'
  );
$$;
grant execute on function public.is_published_lyric(uuid) to anon, authenticated;

alter table public.profiles enable row level security;
alter table public.tracks enable row level security;
alter table public.track_aliases enable row level security;
alter table public.lyrics enable row level security;
alter table public.lyric_revisions enable row level security;
alter table public.reports enable row level security;
alter table public.comments enable row level security;
alter table public.quality_feedback enable row level security;
alter table public.api_tokens enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_log enable row level security;
alter table public.rate_limit_events enable row level security;

drop policy if exists profiles_public_read on public.profiles;
create policy profiles_public_read on public.profiles
  for select using (deleted_at is null);

drop policy if exists tracks_public_read on public.tracks;
create policy tracks_public_read on public.tracks
  for select using (true);

drop policy if exists track_aliases_public_read on public.track_aliases;
create policy track_aliases_public_read on public.track_aliases
  for select using (true);

drop policy if exists lyrics_published_read on public.lyrics;
create policy lyrics_published_read on public.lyrics
  for select using (status = 'published');

drop policy if exists lyric_revisions_published_read on public.lyric_revisions;
create policy lyric_revisions_published_read on public.lyric_revisions
  for select using (
    status in ('published', 'superseded') and public.is_published_lyric(lyric_id)
  );

drop policy if exists comments_visible_read on public.comments;
create policy comments_visible_read on public.comments
  for select using (status = 'visible' and public.is_published_lyric(lyric_id));

revoke insert, update, delete on all tables in schema public from anon, authenticated;
grant select on public.profiles, public.tracks, public.track_aliases, public.lyrics,
  public.lyric_revisions, public.comments to anon, authenticated;
