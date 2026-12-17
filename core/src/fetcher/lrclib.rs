//! LRCLIB source: search first, prefer synced lyrics, fall back to plain.

use crate::lrc::{parse_lrc, plain_lines};
use crate::romanizer::lines_with_romaji;
use crate::types::ParsedTrack;

/// One entry from the LRCLIB `/api/search` JSON response.
#[derive(serde::Deserialize)]
struct LrcLibEntry {
    name: Option<String>,
    #[serde(rename = "artistName")]
    artist_name: Option<String>,
    #[serde(rename = "syncedLyrics")]
    synced_lyrics: Option<String>,
    #[serde(rename = "plainLyrics")]
    plain_lyrics: Option<String>,
}

pub(crate) fn fetch_lrclib(
    client: &reqwest::blocking::Client,
    artist: &str,
    title: &str,
) -> Option<ParsedTrack> {
    let response = client
        .get("https://lrclib.net/api/search")
        .query(&[("track_name", title), ("artist_name", artist)])
        .send()
        .ok()?;
    let entries: Vec<LrcLibEntry> = response.json().ok()?;
    let entry = entries
        .iter()
        .find(|e| e.synced_lyrics.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false))
        .or_else(|| {
            entries
                .iter()
                .find(|e| e.plain_lyrics.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false))
        })?;
    let parsed = match entry.synced_lyrics.as_deref() {
        Some(synced) if !synced.trim().is_empty() => parse_lrc(synced),
        _ => entry.plain_lyrics.as_deref().map(plain_lines).unwrap_or_default(),
    };
    if parsed.is_empty() {
        return None;
    }
    Some(ParsedTrack {
        title: entry.name.clone().unwrap_or_else(|| title.to_string()),
        artist: entry.artist_name.clone().unwrap_or_else(|| artist.to_string()),
        lines: lines_with_romaji(parsed),
    })
}
