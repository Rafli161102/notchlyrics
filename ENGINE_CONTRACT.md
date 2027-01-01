# Lyrics Engine Contract

This contract describes the line and word timing shapes shared by the Windows
JavaScript engine, the macOS Swift engine, and the Rust core. The fixture at
`tests/fixtures/lyrics-regression.json` is the shared parser/synthesis regression
corpus.

## Time units

- Rust core types and the C FFI use integer milliseconds (`i64`).
- Swift lyric models and the Windows engine/renderer use seconds (`TimeInterval`
  and JavaScript `Number`, respectively).
- Convert only at an explicit adapter boundary: milliseconds to seconds by
  dividing by 1000; seconds to milliseconds by rounding to the nearest integer.
- Never infer units from the magnitude of a timestamp.

## Community source (contract-first)

- The Windows/Linux JS engine (`windows/engine/community.js`) and the Rust core
  (`core/src/fetcher/community.rs`) consume `GET /api/v1/lyrics/lookup` and
  validate the canonical `LyricsDocument v1` (PRD section 8.3) before use:
  schema version 1, BCP-47 language, strictly increasing line starts, bounds for
  lines/words/backing windows, and a 512 KB document limit. Unknown document,
  line or word fields are rejected; additive envelope fields are ignored.
- The JS client converts to seconds and attaches `sourceName:
  "NotchLyrics Community"` plus `communityRevisionId`, `communityFetchedAt`
  and `community` metadata. The Rust client converts to `CoreLineV2`
  (`start_ms`/`end_ms`, `words`, `main_words`, `backing_text`,
  `backing_start_ms`/`backing_end_ms`, `backing_is_suffix`, `backing_words`)
  and stores community metadata on the cache entry.
- Both clients use a 1500 ms deadline, treat every failure as no result, and
  never block the other lyric sources. Community cache entries use a 7-day soft
  TTL; stale entries are refreshed on the next lookup and served if the lookup
  fails. Base URL is configurable (`communityBaseUrl` /
  `NOTCHLYRICS_COMMUNITY_BASE_URL`; Rust also accepts `COMMUNITY_API_BASE`).
- The community backend lives in `community/` (Next.js on Supabase, see
  `community/README.md`). It is connected to Supabase locally but not deployed
  to a public URL yet; client contracts are verified with mocked transports and
  loopback HTTP mock servers, and the Next.js lookup route was verified live
  against the Supabase project.

## Line shape

- `time` / `start_ms` is a non-negative line start.
- Lines are ordered by nondecreasing start time; equal starts are allowed for
  simultaneous vocals.
- `mainText` / `text` is plain text, not markup.
- `endTime` / `end_ms` is optional. When present it must be after the line start
  and no later than the next strictly later line start. Equal-start rows may
  represent simultaneous vocals and can have overlapping windows.
- Empty LRC timestamps may define an instrumental-break boundary; they are not
  rendered lyric lines.

## Word and backing shape

- A timed word has non-empty `text`, a non-negative start, and a positive
  `duration`. Word starts are ordered and words in one vocal track do not
  overlap.
- Main words are represented by `words` or `mainWords`. `backingWords` and
  `backingTime` / `backingEndTime` describe a separate backing-vocal window.
- Word timing is either supplied by a source/parser or deterministically
  synthesized from line-level timing. CJK text without spaces is tokenized into
  character units for synthesis; Latin text remains tokenized by whitespace.
- A line-level `endTime` does not replace individual word timing.

## Timing metadata and adapters

- `hasWordTimings` describes whether the selected result actually contains
  word timing (native or estimated). It must be recomputed after synthesis and
  when normalizing a legacy cache entry; a stale serialized flag is not authoritative.
- Swift additionally tracks `hasNativeWordTimings` and
  `hasEstimatedWordTimings`. UI that claims exact/provider-supplied timing must
  use the native flag; the general renderer may use either kind of timing.
- JS and Swift renderers consume seconds. Rust's legacy `CoreLine` and C ABI v1
  remain line-only for compatibility. `CoreLineV2`/`CoreTrackV2` and C ABI v2
  expose millisecond word/backing timing; the Swift bridge detects v2 and falls
  back to v1 when needed.
- Parsers must preserve source text and stable line order. They may discard
  metadata/credit rows, but must not silently reinterpret lyric text as HTML.

## Source resolver (D4/D14 foundation)

- The Rust resolver (`core/src/resolver.rs`) evaluates `LyricCandidate` values
  against a `ResolverQuery` and returns a `Resolution` containing the selected
  candidate, an ordered score trace (`CandidateScore` with `ScoreReason` codes
  and points), and rejected candidates with reason codes.
- Hard eligibility: language must match when both sides are known (case-insensitive
  BCP-47 tag or primary subtag), duration must be within ±3000 ms when both
  sides are known, title/artist must not contradict the query, and explicit
  variant markers (`live`, `cover`, `remix`, `acoustic`, `instrumental`, plus
  `studio`) must not conflict. Variant markers are read only from bracket groups
  and ` - ` suffixes so titles such as "Live Forever" stay studio/unspecified.
- Ranking is deterministic and independent of candidate input order: score
  descending, then timing origin (native > synthesized > line-only), then source
  priority (local > community > LRCLIB > NetEase > Kugou > Kuwo > other), then
  newer `updated_at_ms`, then stable candidate id/content. Score components are
  title/artist match, duration proximity, variant match, native vs synthesized
  timing, backing vocals, and source provenance; popularity and play counts are
  never inputs.
- Missing metadata (duration, language, artist, variant) is unknown, not a
  mismatch and not a penalty. Synthesized timing never receives the native timing
  score.
- Provider lookups race concurrently via `race_sources` and only results that
  arrive within the remaining 1500 ms client lookup budget are eligible; slow
  or hung sources are reported as timed out and cannot block a completed source.

## Shared regression corpus

The fixture records canonical millisecond starts and expected text for Japanese,
Korean, Chinese, Indonesian, and English examples. JS and Swift tests additionally
assert synthesized word counts and timing bounds. Rust tests assert parser output,
word-count floors, positive durations, a dense-line window bound, and focused
Enhanced LRC, YRC, backing-vocal, and cache-migration cases.
