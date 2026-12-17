//! Fetcher orchestration: cache-through multi-source fallback chain.
//!
//! Order: LRCLIB -> NetEase -> Kugou -> Kuwo.

mod kugou;
mod kuwo;
mod lrclib;
mod netease;

use crate::cache::{CacheEntry, CacheManager, LyricLineJson};
use crate::types::{track_from_parsed, CoreTrack, ParsedTrack};

use self::kugou::fetch_kugou;
use self::kuwo::fetch_kuwo;
use self::lrclib::fetch_lrclib;
use self::netease::fetch_netease;

pub(crate) fn lookup_cache(cache: &CacheManager, artist: &str, title: &str) -> Option<ParsedTrack> {
    let entry = cache.get(artist, title)?;
    if entry.lines.is_empty() {
        return None;
    }
    Some(ParsedTrack {
        title: entry.title,
        artist: entry.artist,
        lines: entry.lines.into_iter().map(|l| (l.start_ms, l.text, l.romaji)).collect(),
    })
}

pub(crate) fn store_cache(cache: &CacheManager, query_artist: &str, query_title: &str, track: &ParsedTrack) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let make_entry = |artist: &str, title: &str| CacheEntry {
        title: title.to_string(),
        artist: artist.to_string(),
        lines: track
            .lines
            .iter()
            .enumerate()
            .map(|(i, (ms, text, romaji))| LyricLineJson {
                start_ms: *ms,
                end_ms: track.lines.get(i + 1).map(|(next, _, _)| *next).unwrap_or(*ms + 4000),
                text: text.clone(),
                romaji: romaji.clone(),
            })
            .collect(),
        bpm: 0.0,
        vocal_offset: 0.0,
        last_fetch: now,
    };
    cache.save(&make_entry(&track.artist, &track.title));
    if CacheManager::cache_key(query_artist, query_title) != CacheManager::cache_key(&track.artist, &track.title) {
        cache.save(&make_entry(query_artist, query_title));
    }
}

/// Fetch a track's lyrics through the multi-source fallback chain
/// (LRCLIB -> NetEase -> Kugou -> Kuwo), reading through the on-disk
/// cache first and storing successful fetches afterwards.
/// Returns `None` when no source has usable lyrics (or the HTTP
/// client could not be built).
pub fn fetch_track(artist: &str, title: &str) -> Option<CoreTrack> {
    fetch_track_with_cache_path(artist, title, "notchlyrics-cache.json")
}

/// Same as [`fetch_track`], but stores/reads the on-disk cache at an
/// explicit path (used by hosts that keep app data in a user-data
/// directory instead of the working directory).
pub fn fetch_track_with_cache_path(
    artist: &str,
    title: &str,
    cache_path: &str,
) -> Option<CoreTrack> {
    let cache = CacheManager::from_path(cache_path);
    if let Some(cached) = lookup_cache(&cache, artist, title) {
        return Some(track_from_parsed(cached));
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("NotchLyrics/2.4.0 (rust-core)")
        .build()
        .ok()?;
    let parsed = fetch_lrclib(&client, artist, title)
        .or_else(|| fetch_netease(&client, artist, title))
        .or_else(|| fetch_kugou(&client, artist, title))
        .or_else(|| fetch_kuwo(&client, artist, title))?;
    store_cache(&cache, artist, title, &parsed);
    Some(track_from_parsed(parsed))
}

#[cfg(test)]
pub(crate) fn live_client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("NotchLyrics/2.4.0 (rust-core)")
        .build()
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fetch_cache_store_lookup() {
        let cm = CacheManager::new("test_m6_fetchcache.json");
        let track = ParsedTrack {
            title: "Canonical Title".to_string(),
            artist: "Canonical Artist".to_string(),
            lines: vec![
                (1000, "Hello".to_string(), "Hello".to_string()),
                (2000, "World".to_string(), "World".to_string()),
            ],
        };
        store_cache(&cm, "query artist", "query title", &track);
        let hit = lookup_cache(&cm, "query artist", "query title").expect("alias lookup should hit");
        assert_eq!(hit.lines.len(), 2);
        assert_eq!(hit.lines[1].1, "World");
        let hit2 = lookup_cache(&cm, "Canonical Artist", "Canonical Title").expect("canonical lookup should hit");
        assert_eq!(hit2.title, "Canonical Title");
        assert!(lookup_cache(&cm, "nobody", "nothing").is_none());
    }

    #[test]
    fn test_fetch_track_uses_cache() {
        // Keep this test isolated from the user's real cache and from other
        // tests that may run concurrently against the legacy default path.
        let path = std::env::temp_dir()
            .join("NotchLyrics fetcher tests")
            .join(format!(
                "cache-{}-{}.json",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
        let cache = CacheManager::from_path(path.clone());
        let parsed = ParsedTrack {
            title: "Spike Canonical".to_string(),
            artist: "Spike Artist".to_string(),
            lines: vec![(1000, "Cached line".to_string(), "Cached line".to_string())],
        };
        store_cache(&cache, "Spike Artist", "Spike Title", &parsed);
        let track = fetch_track_with_cache_path(
            "Spike Artist",
            "Spike Title",
            &path.to_string_lossy(),
        ).expect("cache hit should not need network");
        assert_eq!(track.lines.len(), 1);
        assert_eq!(track.lines[0].text, "Cached line");
        assert_eq!(track.lines[0].end_ms, 5000);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn test_fetch_track_uses_exact_explicit_cache_path() {
        let path = std::env::temp_dir()
            .join("NotchLyrics Tauri P0")
            .join(format!("cache-{}-{}.json", std::process::id(), std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let cache = CacheManager::from_path(path.clone());
        let parsed = ParsedTrack {
            title: "Canonical Explicit".to_string(),
            artist: "Artist Explicit".to_string(),
            lines: vec![(1200, "Explicit path hit".to_string(), "Explicit path hit".to_string())],
        };
        store_cache(&cache, "Artist Explicit", "Query Explicit", &parsed);

        let track = fetch_track_with_cache_path(
            "Artist Explicit",
            "Query Explicit",
            &path.to_string_lossy(),
        ).expect("explicit path cache hit must avoid network");

        assert_eq!(track.lines.len(), 1);
        assert_eq!(track.lines[0].text, "Explicit path hit");
        assert!(path.is_file());
        let _ = std::fs::remove_file(path);
    }
}
