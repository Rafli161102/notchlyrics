//! Fetcher orchestration: cache-through multi-source fallback chain.
//!
//! Order: LRCLIB -> NetEase -> Kugou -> Kuwo.

mod kugou;
mod kuwo;
mod lrclib;
mod netease;

use crate::cache::{CacheEntryV2, CacheManager};
use crate::timing::synthesize_word_timings;
use crate::types::{track_v1_from_v2, track_v2_from_parsed, CoreTrack, CoreTrackV2};

use self::kugou::fetch_kugou;
use self::kuwo::fetch_kuwo;
use self::lrclib::fetch_lrclib;
use self::netease::fetch_netease;

fn lookup_cache(cache: &CacheManager, artist: &str, title: &str) -> Option<CoreTrackV2> {
    let mut entry = cache.get_v2(artist, title)?;
    if entry.lines.is_empty() {
        return None;
    }
    let needs_migration = entry.lines.iter().any(|line| {
        (line.words.is_empty() && !line.text.is_empty())
            || (line.backing_text.is_some() && line.backing_words.is_empty())
            || (line.backing_text.is_some() && line.backing_start_ms.is_none())
    });
    synthesize_word_timings(&mut entry.lines);
    if needs_migration {
        cache.save_v2(&entry);
    }
    Some(CoreTrackV2 {
        title: entry.title,
        artist: entry.artist,
        lines: entry.lines,
    })
}

fn store_cache(cache: &CacheManager, query_artist: &str, query_title: &str, track: &CoreTrackV2) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0);
    let make_entry = |artist: &str, title: &str| CacheEntryV2 {
        title: title.to_string(),
        artist: artist.to_string(),
        lines: track.lines.clone(),
        bpm: 0.0,
        vocal_offset: 0.0,
        last_fetch: now,
    };
    cache.save_v2(&make_entry(&track.artist, &track.title));
    if CacheManager::cache_key(query_artist, query_title)
        != CacheManager::cache_key(&track.artist, &track.title)
    {
        cache.save_v2(&make_entry(query_artist, query_title));
    }
}

/// Fetch a track's lyrics through the multi-source fallback chain, preserving
/// the original version-1 safe API shape.
pub fn fetch_track(artist: &str, title: &str) -> Option<CoreTrack> {
    fetch_track_with_cache_path(artist, title, "notchlyrics-cache.json")
}

/// Same as [`fetch_track`], but stores/reads the on-disk cache at an
/// explicit filename.
pub fn fetch_track_with_cache_path(
    artist: &str,
    title: &str,
    cache_path: &str,
) -> Option<CoreTrack> {
    fetch_track_with_cache_path_v2(artist, title, cache_path).map(track_v1_from_v2)
}

/// Fetch a track using the enriched version-2 model.
pub fn fetch_track_v2(artist: &str, title: &str) -> Option<CoreTrackV2> {
    fetch_track_with_cache_path_v2(artist, title, "notchlyrics-cache.json")
}

/// Version-2 counterpart to [`fetch_track_with_cache_path`].
pub fn fetch_track_with_cache_path_v2(
    artist: &str,
    title: &str,
    cache_path: &str,
) -> Option<CoreTrackV2> {
    let cache = CacheManager::new(cache_path);
    if let Some(cached) = lookup_cache(&cache, artist, title) {
        return Some(cached);
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("NotchLyrics/2.4.1 (rust-core)")
        .build()
        .ok()?;
    let parsed = fetch_lrclib(&client, artist, title)
        .or_else(|| fetch_netease(&client, artist, title))
        .or_else(|| fetch_kugou(&client, artist, title))
        .or_else(|| fetch_kuwo(&client, artist, title))?;
    let mut track = track_v2_from_parsed(parsed);
    synthesize_word_timings(&mut track.lines);
    store_cache(&cache, artist, title, &track);
    Some(track)
}

#[cfg(test)]
pub(crate) fn live_client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("NotchLyrics/2.4.1 (rust-core)")
        .build()
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::CoreLineV2;

    fn test_line(start_ms: i64, text: &str) -> CoreLineV2 {
        CoreLineV2 {
            start_ms,
            end_ms: start_ms + 1000,
            text: text.to_string(),
            romaji: text.to_string(),
            ..CoreLineV2::default()
        }
    }

    #[test]
    fn test_fetch_cache_store_lookup() {
        let cm = CacheManager::new("test_m6_fetchcache.json");
        let track = CoreTrackV2 {
            title: "Canonical Title".to_string(),
            artist: "Canonical Artist".to_string(),
            lines: vec![test_line(1000, "Hello"), test_line(2000, "World")],
        };
        store_cache(&cm, "query artist", "query title", &track);
        let hit =
            lookup_cache(&cm, "query artist", "query title").expect("alias lookup should hit");
        assert_eq!(hit.lines.len(), 2);
        assert_eq!(hit.lines[1].text, "World");
        let hit2 = lookup_cache(&cm, "Canonical Artist", "Canonical Title")
            .expect("canonical lookup should hit");
        assert_eq!(hit2.title, "Canonical Title");
        assert!(lookup_cache(&cm, "nobody", "nothing").is_none());
    }

    #[test]
    fn test_fetch_track_uses_cache() {
        let cache = CacheManager::new("notchlyrics-cache.json");
        let track = CoreTrackV2 {
            title: "Spike Canonical".to_string(),
            artist: "Spike Artist".to_string(),
            lines: vec![test_line(1000, "Cached line")],
        };
        store_cache(&cache, "Spike Artist", "Spike Title", &track);
        let fetched =
            fetch_track("Spike Artist", "Spike Title").expect("cache hit should not need network");
        assert_eq!(fetched.lines.len(), 1);
        assert_eq!(fetched.lines[0].text, "Cached line");
        assert_eq!(fetched.lines[0].end_ms, 2000);
    }

    #[test]
    fn cached_word_timings_survive_roundtrip() {
        let cache = CacheManager::new("test_m6_v2_words.json");
        let mut line = test_line(1000, "世界");
        line.words.push(crate::types::CoreWordV2 {
            text: "世".into(),
            start_ms: 1000,
            duration_ms: 300,
        });
        line.main_words = line.words.clone();
        let track = CoreTrackV2 {
            title: "Timing".into(),
            artist: "Artist".into(),
            lines: vec![line],
        };
        store_cache(&cache, "Artist", "Timing", &track);
        let restored = lookup_cache(&cache, "Artist", "Timing").unwrap();
        assert_eq!(restored.lines[0].words[0].text, "世");
        assert_eq!(restored.lines[0].words[0].duration_ms, 300);
    }

    #[test]
    fn legacy_line_cache_deserializes_with_empty_v2_fields() {
        let legacy = serde_json::json!({
            "Artist|Title": {
                "title": "Title",
                "artist": "Artist",
                "lines": [{"start_ms": 1000, "end_ms": 2000, "text": "old", "romaji": "old"}],
                "bpm": 0.0,
                "vocal_offset": 0.0,
                "last_fetch": 9999999999999_i64
            }
        });
        let entries: std::collections::HashMap<String, CacheEntryV2> =
            serde_json::from_value(legacy).expect("legacy cache schema remains readable");
        let line = &entries["Artist|Title"].lines[0];
        assert_eq!(line.text, "old");
        assert!(line.words.is_empty());
        assert!(line.backing_text.is_none());
    }
}
