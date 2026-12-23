-- Idempotent seed data for NotchLyrics Community (P2.1 / EDGE-06 baseline).
-- Fixed UUIDs let the seed run repeatedly without duplicating rows.

insert into public.tracks (
  id, slug, title, artist, album, duration_ms, variant, language_original, fingerprint
)
values (
  '11111111-1111-4111-8111-111111111111',
  'notchlyrics-demo-kimi-ga-hitori',
  '君がひとり',
  'NotchLyrics Demo',
  'Seed',
  210000,
  '',
  'ja',
  ''
)
on conflict (id) do update set
  slug = excluded.slug,
  title = excluded.title,
  artist = excluded.artist,
  album = excluded.album,
  duration_ms = excluded.duration_ms,
  variant = excluded.variant,
  language_original = excluded.language_original;

insert into public.track_aliases (track_id, title, artist, source)
values (
  '11111111-1111-4111-8111-111111111111',
  'Kimi ga Hitori',
  'NotchLyrics Demo',
  'romanized'
)
on conflict (track_id, title, artist) do update set source = excluded.source;

insert into public.lyrics (
  id, track_id, language, kind, status, created_by, created_at, published_at
)
values (
  '22222222-2222-4222-8222-222222222222',
  '11111111-1111-4111-8111-111111111111',
  'ja',
  'original',
  'published',
  null,
  '2026-12-23T00:00:00Z',
  '2026-12-23T00:00:00Z'
)
on conflict (id) do update set
  track_id = excluded.track_id,
  language = excluded.language,
  kind = excluded.kind,
  status = excluded.status,
  published_at = excluded.published_at;

insert into public.lyric_revisions (
  id, lyric_id, revision_no, document, change_summary, status, created_at, reviewed_at
)
values (
  '33333333-3333-4333-8333-333333333333',
  '22222222-2222-4222-8222-222222222222',
  1,
  $json${
    "schemaVersion": 1,
    "language": "ja",
    "lines": [
      {
        "timeMs": 10000,
        "endTimeMs": 14000,
        "text": "君がひとり",
        "romaji": "kimi ga hitori",
        "words": [
          { "text": "君", "timeMs": 10000, "durationMs": 500 },
          { "text": "が", "timeMs": 10500, "durationMs": 300 },
          { "text": "ひとり", "timeMs": 11000, "durationMs": 1200 }
        ],
        "mainWords": [
          { "text": "君", "timeMs": 10000, "durationMs": 500 },
          { "text": "が", "timeMs": 10500, "durationMs": 300 },
          { "text": "ひとり", "timeMs": 11000, "durationMs": 1200 }
        ]
      },
      {
        "timeMs": 20000,
        "endTimeMs": 24000,
        "text": "夜の街",
        "romaji": "yoru no machi"
      }
    ]
  }$json$::jsonb,
  'Seed revision',
  'published',
  '2026-12-23T00:00:00Z',
  '2026-12-23T00:00:00Z'
)
on conflict (id) do update set
  document = excluded.document,
  change_summary = excluded.change_summary,
  status = excluded.status,
  reviewed_at = excluded.reviewed_at;

update public.lyrics
set
  status = 'published',
  current_revision_id = '33333333-3333-4333-8333-333333333333',
  current_published_revision_id = '33333333-3333-4333-8333-333333333333',
  published_at = coalesce(published_at, '2026-12-23T00:00:00Z')
where id = '22222222-2222-4222-8222-222222222222';
