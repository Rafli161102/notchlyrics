//! Data types shared by the fetcher, parser, cache and FFI layers.

use std::os::raw::c_char;

/// A single line of lyrics with timestamps.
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

/// Result of a lyrics search/fetch operation.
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

/// A fetched track normalized across sources: (start_ms, text, romaji) triples.
pub(crate) struct ParsedTrack {
    pub(crate) title: String,
    pub(crate) artist: String,
    pub(crate) lines: Vec<(i64, String, String)>,
}

/// One lyric line in the safe public API.
#[derive(Debug, Clone, PartialEq)]
pub struct CoreLine {
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
    pub romaji: String,
}

/// A fetched track in the safe public API.
#[derive(Debug, Clone, PartialEq)]
pub struct CoreTrack {
    pub title: String,
    pub artist: String,
    pub lines: Vec<CoreLine>,
}

/// Convert an internal fetched track into the safe public shape.
pub(crate) fn track_from_parsed(parsed: ParsedTrack) -> CoreTrack {
    let lines = parsed
        .lines
        .iter()
        .enumerate()
        .map(|(i, (ms, text, romaji))| CoreLine {
            start_ms: *ms,
            end_ms: parsed.lines.get(i + 1).map(|(next, _, _)| *next).unwrap_or(*ms + 4000),
            text: text.clone(),
            romaji: romaji.clone(),
        })
        .collect();
    CoreTrack { title: parsed.title, artist: parsed.artist, lines }
}

/// Convert a safe public track back into the internal fetched shape.
pub(crate) fn parsed_from_track(track: &CoreTrack) -> ParsedTrack {
    ParsedTrack {
        title: track.title.clone(),
        artist: track.artist.clone(),
        lines: track.lines.iter().map(|l| (l.start_ms, l.text.clone(), l.romaji.clone())).collect(),
    }
}
