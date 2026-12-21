//! Data types shared by the fetcher, parser, cache and FFI layers.

use std::os::raw::c_char;

/// Stable version-1 C ABI line. Do not add fields: callers allocate this type.
#[repr(C)]
pub struct LyricLine {
    /// Start time in milliseconds.
    pub start_ms: i64,
    /// End time in milliseconds.
    pub end_ms: i64,
    /// Original lyric text (LRC).
    pub text: *const c_char,
    /// Romanized text (e.g., Japanese Romaji, Korean RR).
    pub romaji: *const c_char,
}

/// Stable version-1 C ABI result. Do not add fields: callers allocate this type.
#[repr(C)]
pub struct TrackResult {
    /// Track title.
    pub title: *const c_char,
    /// Artist name.
    pub artist: *const c_char,
    /// Pointer to array of lyric lines.
    pub lines: *const LyricLine,
    /// Number of lines in the array.
    pub line_count: i32,
}

/// Version-2 C ABI result containing an owned JSON payload.
///
/// The caller initializes `struct_size` to `sizeof(TrackResultV2)` before
/// calling `fetch_lyrics_v2`. The JSON string is released by
/// `free_track_result_v2`.
#[repr(C)]
pub struct TrackResultV2 {
    pub struct_size: u32,
    pub abi_version: u32,
    pub json: *const c_char,
    pub status: i32,
}

/// A timed word in the version-2 safe API. All timestamps are milliseconds.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct CoreWordV2 {
    pub text: String,
    pub start_ms: i64,
    pub duration_ms: i64,
}

/// An enriched line for the version-2 Rust API and cache format.
///
/// The legacy [`CoreLine`] remains unchanged so existing Rust callers that
/// construct it with a struct literal continue to compile.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct CoreLineV2 {
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
    pub romaji: String,
    pub words: Vec<CoreWordV2>,
    pub main_words: Vec<CoreWordV2>,
    pub backing_text: Option<String>,
    pub backing_start_ms: Option<i64>,
    pub backing_end_ms: Option<i64>,
    pub backing_is_suffix: bool,
    pub backing_words: Vec<CoreWordV2>,
    pub translation: Option<String>,
}

impl CoreLineV2 {
    pub(crate) fn new(start_ms: i64, text: String, romaji: String) -> Self {
        Self {
            start_ms,
            end_ms: start_ms.saturating_add(4000),
            text,
            romaji,
            ..Self::default()
        }
    }

    pub(crate) fn set_main_words(&mut self, words: Vec<CoreWordV2>) {
        self.words = words.clone();
        self.main_words = words;
    }
}

/// A fetched track normalized across sources for the version-2 API.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct CoreTrackV2 {
    pub title: String,
    pub artist: String,
    pub lines: Vec<CoreLineV2>,
}

/// Internal representation used by the fetcher and cache.
pub(crate) struct ParsedTrack {
    pub(crate) title: String,
    pub(crate) artist: String,
    pub(crate) lines: Vec<CoreLineV2>,
}

/// Stable version-1 safe API line.
#[derive(Debug, Clone, PartialEq)]
pub struct CoreLine {
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
    pub romaji: String,
}

/// Stable version-1 safe API track.
#[derive(Debug, Clone, PartialEq)]
pub struct CoreTrack {
    pub title: String,
    pub artist: String,
    pub lines: Vec<CoreLine>,
}

pub(crate) fn track_v2_from_parsed(mut parsed: ParsedTrack) -> CoreTrackV2 {
    parsed.lines.sort_by_key(|line| line.start_ms);
    let starts: Vec<i64> = parsed.lines.iter().map(|line| line.start_ms).collect();
    for index in 0..parsed.lines.len() {
        let line = &mut parsed.lines[index];
        let next_start = starts
            .get(index + 1)
            .copied()
            .unwrap_or_else(|| line.start_ms.saturating_add(4000));
        if line.end_ms <= line.start_ms || line.end_ms > next_start {
            line.end_ms = next_start.max(line.start_ms.saturating_add(1));
        }
    }
    CoreTrackV2 {
        title: parsed.title,
        artist: parsed.artist,
        lines: parsed.lines,
    }
}

pub(crate) fn track_v1_from_v2(track: CoreTrackV2) -> CoreTrack {
    CoreTrack {
        title: track.title,
        artist: track.artist,
        lines: track
            .lines
            .into_iter()
            .map(|line| CoreLine {
                start_ms: line.start_ms,
                end_ms: line.end_ms,
                text: line.text,
                romaji: line.romaji,
            })
            .collect(),
    }
}
