# Lyrics Engine Contract

The cross-platform regression corpus lives in `tests/fixtures/lyrics-regression.json`.
Each fixture is intentionally provider-independent and represents the minimum normalized
line contract shared by the Swift, Rust, and JavaScript engines.

## Canonical line representation

- `start_ms`: signed integer milliseconds from track start.
- `text`: original lyric text after parser-level metadata/word-tag cleanup.
- Lines are ordered by ascending `start_ms`.
- The corpus uses LRC so every implementation can consume the same source without
  network access or provider-specific fixtures.

## Platform adapters

- Rust `CoreLine` stores `start_ms` and `end_ms` in milliseconds.
- Swift `LyricLine.time` / `endTime` use seconds; tests convert to milliseconds
  at the boundary.
- Windows JavaScript line `time` / `endTime` use seconds; tests convert to
  milliseconds at the boundary.
- Word-level timings, backing vocals, romanized display lines, source metadata,
  and cache metadata are optional extensions; they must not change the canonical
  timestamp/text meaning.

## Regression policy

Changes to parsing, normalization, provider mapping, romanization, or candidate
selection should extend this corpus rather than add unrelated one-off fixtures.
The corpus currently covers Japanese, Korean, Mandarin Chinese, and Indonesian.
It is an offline correctness baseline, not proof of real-world provider matching
quality or synchronization accuracy.
