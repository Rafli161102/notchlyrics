# NotchLyrics Community (backend)

Next.js 16 (App Router, TypeScript) + Supabase Postgres backend for
the `/api/v1/*` contract in [`../PRD.md`](../PRD.md) section 9.

## Current status

- Supabase project is linked and the schema + seed are applied (Postgres 17.12
  via the Supavisor pooler).
- Public endpoints implemented:
  - `GET /api/v1/health` -> `{ status, service, supabaseConfigured, time }`
  - `GET /api/v1/lyrics/lookup?title=&artist=&album=&durationMs=&language=`
    -> `{ match, candidates }` (`match: null` when nothing matches).
- Email/password and Google/GitHub sign-in flows are available at `/login`
  (OAuth providers must also be enabled in Supabase). After signing in, members
  land on `/feed` to see recommended tracks without published lyrics or active
  submissions, recent publications and their own submission statuses. Staff
  accounts get a GitHub-inspired moderation dashboard at `/admin`.
- Optional first-admin bootstrap: set `INITIAL_ADMIN_EMAIL` and
  `INITIAL_ADMIN_USERNAME` as server-only variables. A matching account is
  promoted to admin after its email is confirmed and it successfully signs in.
  Username alone is never sufficient to grant admin access. For the initial
  account, set the username to `alplikat`; then sign up with the configured
  email, confirm it, and sign in. Remove both bootstrap variables after the
  first successful promotion so a later manual role change stays effective.
- Moderation decisions are applied transactionally by
  `moderate_pending_lyric` and recorded in `audit_log`. Apply migrations with
  `npm run db:migrate` before using the CMS.
- Row Level Security is enabled on every table; anon/auth can only read the
  published/visible rows listed below.
- The lookup and recommendation RPCs are executable only by `service_role`
  (the server uses `SUPABASE_SECRET_KEY`); calling them with the publishable
  key returns 403.
- For a **single Vercel project** serving both the existing landing page and
  this app, set the `notchlyrics-site` project's Root Directory to `community`
  and deploy with the Next.js framework defaults. `community/vercel.json`
  routes `/` and its static assets to the bundled landing page while Next.js
  serves the community under `/community`. No separate project or subdomain
  is needed. The landing-page files in `public/` mirror `../site/` and should
  be refreshed when the original landing page changes.
- Until that Vercel project setting is changed and redeployed, the production
  domain will continue to return 404 for `/community`. Locally, run
  `npm run dev` from this directory and use `http://127.0.0.1:3000/community`.
- The sign-in flow and first moderation CMS are implemented; lyric editing,
  reports, user/role administration, and the remaining Phase 2 milestones are
  still pending. The public read API and OpenAPI contract are implemented.

## Setup

```powershell
cd community
npm install
Copy-Item .env.example .env.local   # then fill in values from Supabase dashboard
npm run db:setup                    # schema + RPCs + idempotent seed
npm run dev                         # http://127.0.0.1:3000
```

`.env.local` is gitignored and must never be committed. Required server-side
values:

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_PUBLISHABLE_KEY` | Public API key (auth endpoints) |
| `SUPABASE_SECRET_KEY` | Server-only key; lookup and recommendation RPC calls |
| `INITIAL_ADMIN_EMAIL` | Optional verified email for the first-admin bootstrap |
| `INITIAL_ADMIN_USERNAME` | Required with the email; initial profile username |
| `SUPABASE_JWKS_URL` | Auth JWT verification (future auth milestones) |
| `COMMUNITY_PUBLIC_BASE_URL` | Base URL used in `match.webUrl` attribution |
| `SUPABASE_DB_HOST/PORT/NAME/USER/PASSWORD` | Migration connection (`scripts/db-apply.mjs`), or `DATABASE_URL` |

`db.<ref>.supabase.co` is IPv6-only on some networks. Use the IPv4 pooler host
shown in Supabase Connect; the working host for this project is
`aws-1-eu-west-1.pooler.supabase.com` with user `postgres.<ref>`.

## Database

Migrations are plain SQL files in `supabase/migrations/` applied in filename
order by `scripts/db-apply.mjs` (each file in one transaction; credentials are
read from `.env.local` and never printed).

| File | Contents |
|---|---|
| `202612230001_init.sql` | Tables (`profiles`, `tracks`, `track_aliases`, `lyrics`, `lyric_revisions`, reports/comments/feedback/tokens/notifications/audit/rate-limit), `pg_trgm` + full-text indexes, new-user trigger, RLS policies and grants |
| `202612230002_lookup_rpc.sql` | `lookup_lyrics_candidates(title, artist, language)` definer function that resolves direct + alias titles and published revisions in one round trip; execute revoked from `public`/`anon`/`authenticated` |
| `202612230003_moderation.sql` | Transactional staff decisions for pending revisions, publish/supersede behavior and immutable audit entries |
| `202612230004_recommendations.sql` | Service-only query for unlocked tracks without published or active lyric submissions |
| `supabase/seed.sql` | Idempotent seed track `君がひとり` / `Kimi ga Hitori` (edge-06 romaji alias) with word-level timings |

RLS summary:

| Table | anon/authenticated SELECT |
|---|---|
| `profiles` | non-deleted rows |
| `tracks`, `track_aliases` | all rows |
| `lyrics` | `status = 'published'` |
| `lyric_revisions` | published/superseded revisions of published lyrics |
| `comments` | visible comments on published lyrics |
| reports, quality_feedback, api_tokens, notifications, audit_log, rate_limit_events | none |

All writes go through the server (secret key) after application-level
authorization.

## Scripts

- `npm run dev` / `npm run build` / `npm run start`
- `npm run db:migrate` / `npm run db:seed` / `npm run db:setup`
- `npm run lint` / `npm run typecheck` / `npm test`

## Lookup contract notes

- Matching is case-insensitive on title/artist with `%`/`_`/`\` stripped; a
  track alias (e.g. romaji) counts as a title match.
- `durationMs` is optional. Results outside the +/-3000 ms duration tolerance
  are ignored; `language` filters the lyric language.
- Documents are validated server-side against `LyricsDocument v1`
  (`PRD.md` 8.3: schemaVersion 1, BCP-47 language, strictly increasing line
  times, word bounds, 1000 lines / 512 KB caps). Invalid revisions are skipped.
- Ranking prefers exact title, exact artist, close duration and word-level
  timings; remaining valid candidates (max 5) are returned in `candidates`.
- Responses send `ETag` = quoted revision id and answer `If-None-Match` with
  `304`; `Cache-Control: public, max-age=0, s-maxage=60, stale-while-revalidate=300`.
- Repository errors return `500 {"error":{"code":"internal","message":"Lookup failed"}}`
  without leaking database details; missing/invalid query params return `400`
  `validation_failed`.

## Verification

Unit/contract tests (mocked repository) cover document validation, ranking,
duration/language filters, error mapping and error non-leakage. Live checks
against the connected Supabase project confirmed the migration + seed, RLS
read visibility, the publishable key being denied on the RPC, and the Next.js
route returning the seeded word-level match for both the native and romaji
titles with `ETag`/304 behavior.
