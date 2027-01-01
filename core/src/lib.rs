/*
 * notchlyrics-core: Rust core library for lyrics fetching and parsing.
 *
 * This crate provides:
 * - Lyrics fetching from LRCLIB, NetEase, Kugou, Kuwo (via HTTP)   M1
 * - LRC/YRC/Enhanced LRC parsing                                  M1
 * - Japanese/Korean/Mandarin romanization + kamus tables          M2
 * - Track scoring and caching logic                               M2
 * - C ABI for Swift (macOS) hosts
 *
 * Module layout (by function):
 * - `types`      shared data structures (repr(C) FFI + safe API)
 * - `lrc`        LRC / enhanced LRC / YRC parsing
 * - `fetcher/`   per-source fetchers + cache-through fallback chain
 * - `romanizer/` script romanizers (Japanese, Korean, Mandarin)
 * - `kamus/`     per-language dictionary tables (kanji, hanzi, hanja, kana, Hangul)
 * - `cache`      persistent JSON lyrics cache
 * - `ffi`        C ABI exports (fetch, romanize, cache manager)
 */

mod cache;
mod fetcher;
mod ffi;
pub mod kamus;
mod lrc;
pub mod resolver;
mod romanizer;
mod timing;
mod types;

pub use cache::{CacheEntry, CacheManager, LyricLineJson};
pub use fetcher::{
    fetch_track, fetch_track_v2, fetch_track_with_cache_path, fetch_track_with_cache_path_v2,
};
pub use ffi::{
    cache_manager_free, cache_manager_free_lines, cache_manager_get, cache_manager_new,
    cache_manager_save, cache_manager_save_lines, core_version_string, fetch_lyrics,
    fetch_lyrics_v2, free_track_result, free_track_result_v2, notchlyrics_core_abi_version,
    notchlyrics_core_version, notchlyrics_free_string, romanize_japanese, romanize_korean,
    romanize_mandarin, CORE_ABI_VERSION,
};
pub use resolver::{
    race_sources, resolve_candidates, CandidateScore, LyricCandidate, RaceResult,
    RejectedCandidate, Resolution, ResolverQuery, ScoreReason, SourceKind, SourceOutcome,
    SourceTask, TimingOrigin, Variant, DURATION_TOLERANCE_MS, LOOKUP_DEADLINE_MS,
};
pub use types::{
    CoreLine, CoreLineV2, CoreTrack, CoreTrackV2, CoreWordV2, LyricLine, TrackResult, TrackResultV2,
};
