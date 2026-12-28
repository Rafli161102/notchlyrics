//! Fetcher orchestration: cache-through multi-source fallback chain.
//!
//! Order: NotchLyrics Community (1500 ms deadline) -> LRCLIB -> NetEase -> Kugou -> Kuwo.

mod community;
mod kugou;
mod kuwo;
mod lrclib;
mod netease;

use std::time::{Duration, Instant};

use crate::cache::{CacheEntryV2, CacheManager};
use crate::resolver::{
    race_sources, resolve_candidates, LyricCandidate, ResolverQuery, SourceKind, SourceTask,
    LOOKUP_DEADLINE_MS,
};
use crate::timing::synthesize_word_timings;
use crate::types::{track_v1_from_v2, track_v2_from_parsed, CoreTrack, CoreTrackV2, ParsedTrack};

use self::community::{community_base_url, fetch_community, CommunityMeta, COMMUNITY_SOFT_TTL_MS};
use self::kugou::fetch_kugou;
use self::kuwo::fetch_kuwo;
use self::lrclib::fetch_lrclib;
use self::netease::fetch_netease;

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn prepare_cached_entry(cache: &CacheManager, mut entry: CacheEntryV2) -> Option<CoreTrackV2> {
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

fn lookup_cache(cache: &CacheManager, artist: &str, title: &str) -> Option<CoreTrackV2> {
    let entry = cache.get_v2(artist, title)?;
    prepare_cached_entry(cache, entry)
}

fn is_community_entry(entry: &CacheEntryV2) -> bool {
    entry.community_revision_id.is_some() || entry.community_fetched_at.is_some()
}

/// Returns `(fresh_track, stale_entry)` for a cached community result using
/// the 7-day soft TTL (D-10). Non-community entries are left to `lookup_cache`.
fn cached_community_state(
    cache: &CacheManager,
    artist: &str,
    title: &str,
    now: i64,
) -> (Option<CoreTrackV2>, Option<CacheEntryV2>) {
    let Some(entry) = cache.get_v2_any_age(artist, title) else {
        return (None, None);
    };
    if entry.lines.is_empty() || !is_community_entry(&entry) {
        return (None, None);
    }
    let fetched_at = entry.community_fetched_at.unwrap_or(entry.last_fetch);
    if now.saturating_sub(fetched_at) <= COMMUNITY_SOFT_TTL_MS {
        (prepare_cached_entry(cache, entry), None)
    } else {
        (None, Some(entry))
    }
}

fn store_cache_with_meta(
    cache: &CacheManager,
    query_artist: &str,
    query_title: &str,
    track: &CoreTrackV2,
    meta: Option<&CommunityMeta>,
    now: i64,
) {
    // Store the canonical track under both the canonical key and the query key
    // (matching the Windows disk cache), so alias lookups keep the canonical
    // title/artist. The map key is artist|title, independent of entry fields.
    let entry = CacheEntryV2 {
        title: track.title.clone(),
        artist: track.artist.clone(),
        lines: track.lines.clone(),
        bpm: 0.0,
        vocal_offset: 0.0,
        last_fetch: now,
        community_revision_id: meta
            .map(|m| m.revision_id.trim().to_string())
            .filter(|id| !id.is_empty()),
        community_fetched_at: meta.map(|_| now),
        community_web_url: meta.and_then(|m| m.web_url.clone()),
        ..CacheEntryV2::default()
    };
    cache.save_v2(&entry);
    if CacheManager::cache_key(query_artist, query_title)
        != CacheManager::cache_key(&track.artist, &track.title)
    {
        cache.save_v2_with_key(&entry, query_artist, query_title);
    }
}

fn store_cache(cache: &CacheManager, query_artist: &str, query_title: &str, track: &CoreTrackV2) {
    store_cache_with_meta(cache, query_artist, query_title, track, None, now_ms());
}

/// Fetch a track's lyrics through the multi-source fallback chain, preserving
/// the original version-1 safe API shape.
pub fn fetch_track(artist: &str, title: &str) -> Option<CoreTrack> {
    let path = CacheManager::default_path("notchlyrics-cache.json");
    fetch_track_with_cache_path(artist, title, &path.to_string_lossy())
}

/// Same as [`fetch_track`], but reads/writes the cache at the exact
/// filesystem path supplied by the host.
pub fn fetch_track_with_cache_path(
    artist: &str,
    title: &str,
    cache_path: &str,
) -> Option<CoreTrack> {
    fetch_track_with_cache_path_v2(artist, title, cache_path).map(track_v1_from_v2)
}

/// Fetch a track using the enriched version-2 model.
pub fn fetch_track_v2(artist: &str, title: &str) -> Option<CoreTrackV2> {
    let path = CacheManager::default_path("notchlyrics-cache.json");
    fetch_track_with_cache_path_v2(artist, title, &path.to_string_lossy())
}

/// Version-2 counterpart to [`fetch_track_with_cache_path`].
///
/// Cache flow:
/// 1. Fresh community entry within the 7-day soft TTL (D-10) returns immediately.
/// 2. Other fresh entries (24-hour TTL) return immediately.
/// 3. The community lookup is tried first with a 1500 ms deadline.
/// 4. If the refresh fails and a stale community entry exists, it is served.
/// 5. Otherwise LRCLIB, NetEase, Kugou and Kuwo are raced concurrently within
///    the remaining lookup budget and the deterministic resolver picks the best
///    eligible candidate.
pub fn fetch_track_with_cache_path_v2(
    artist: &str,
    title: &str,
    cache_path: &str,
) -> Option<CoreTrackV2> {
    fetch_track_with_context(artist, title, cache_path, &community_base_url())
}

type ProviderFetcher = fn(&reqwest::blocking::Client, &str, &str) -> Option<ParsedTrack>;

fn provider_client(timeout: Duration) -> Option<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .timeout(timeout)
        .connect_timeout(timeout)
        .user_agent(format!(
            "NotchLyrics/{} (rust-core)",
            env!("CARGO_PKG_VERSION")
        ))
        .build()
        .ok()
}

fn provider_task(
    source: SourceKind,
    fetcher: ProviderFetcher,
    artist: &str,
    title: &str,
    timeout: Duration,
) -> (SourceKind, SourceTask<LyricCandidate>) {
    let artist = artist.to_string();
    let title = title.to_string();
    let task = Box::new(move || {
        let client = provider_client(timeout)?;
        let parsed = fetcher(&client, &artist, &title)?;
        Some(LyricCandidate::from_parsed(source, parsed))
    });
    (source, task)
}

fn fetch_from_providers(artist: &str, title: &str, budget: Duration) -> Option<CoreTrackV2> {
    if budget.is_zero() {
        return None;
    }
    let tasks = vec![
        provider_task(SourceKind::Lrclib, fetch_lrclib, artist, title, budget),
        provider_task(SourceKind::Netease, fetch_netease, artist, title, budget),
        provider_task(SourceKind::Kugou, fetch_kugou, artist, title, budget),
        provider_task(SourceKind::Kuwo, fetch_kuwo, artist, title, budget),
    ];
    let race = race_sources(tasks, budget);
    let candidates = race
        .completed
        .into_iter()
        .filter_map(|outcome| outcome.value)
        .collect();
    let resolution = resolve_candidates(&ResolverQuery::new(artist, title), candidates);
    let selected = resolution.selected?;
    let mut track = track_v2_from_parsed(ParsedTrack {
        title: selected.title,
        artist: selected.artist,
        lines: selected.lines,
    });
    synthesize_word_timings(&mut track.lines);
    Some(track)
}

fn fetch_track_with_context(
    artist: &str,
    title: &str,
    cache_path: &str,
    community_base_url: &str,
) -> Option<CoreTrackV2> {
    let cache = CacheManager::from_path(cache_path);
    let now = now_ms();
    let (fresh_community, stale_community) = cached_community_state(&cache, artist, title, now);
    if let Some(track) = fresh_community {
        return Some(track);
    }
    if stale_community.is_none() {
        if let Some(cached) = lookup_cache(&cache, artist, title) {
            return Some(cached);
        }
    }
    let lookup_started = Instant::now();
    if let Some(found) = fetch_community(artist, title, community_base_url) {
        let mut track = track_v2_from_parsed(found.parsed);
        synthesize_word_timings(&mut track.lines);
        store_cache_with_meta(&cache, artist, title, &track, Some(&found.meta), now);
        return Some(track);
    }
    if let Some(stale) = stale_community {
        return prepare_cached_entry(&cache, stale);
    }
    let budget = Duration::from_millis(LOOKUP_DEADLINE_MS).saturating_sub(lookup_started.elapsed());
    let track = fetch_from_providers(artist, title, budget)?;
    store_cache(&cache, artist, title, &track);
    Some(track)
}

#[cfg(test)]
pub(crate) fn live_client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("NotchLyrics/2.4.2 (rust-core)")
        .build()
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fetcher::community::test_support::spawn_mock_server;
    use crate::types::{CoreLineV2, CoreWordV2};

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
    fn provider_race_skips_when_lookup_budget_is_exhausted() {
        assert!(fetch_from_providers("Artist", "Title", Duration::ZERO).is_none());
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
    fn explicit_cache_path_is_used_by_v2_fetch_entrypoint() {
        let path = std::env::temp_dir()
            .join("NotchLyrics exact cache path")
            .join(format!(
                "cache-{}-{}.json",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
        let cache = CacheManager::from_path(path.clone());
        let track = CoreTrackV2 {
            title: "Explicit Path Title".to_string(),
            artist: "Explicit Path Artist".to_string(),
            lines: vec![test_line(1200, "Exact path cache hit")],
        };
        store_cache(&cache, "Explicit Path Artist", "Explicit Path Title", &track);

        let fetched = fetch_track_with_cache_path_v2(
            "Explicit Path Artist",
            "Explicit Path Title",
            path.to_str().expect("temporary path must be valid UTF-8"),
        )
        .expect("explicit path cache hit should avoid network requests");

        assert_eq!(fetched.lines.len(), 1);
        assert_eq!(fetched.lines[0].text, "Exact path cache hit");
        assert!(path.is_file(), "cache must remain at the exact supplied path");
        let _ = std::fs::remove_file(&path);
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

    fn unique_cache_file(label: &str) -> String {
        static COUNTER: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        std::env::temp_dir()
            .join(format!(
                "test_community_{label}_{}_{}.json",
                std::process::id(),
                COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            ))
            .to_string_lossy()
            .into_owned()
    }

    fn closed_loopback_url() -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        format!("http://127.0.0.1:{port}")
    }

    fn community_meta(revision: &str) -> CommunityMeta {
        CommunityMeta {
            lyric_id: "lyr-1".into(),
            revision_id: revision.into(),
            language: "en".into(),
            has_word_timings: true,
            license: Some("CC-BY-SA-4.0".into()),
            web_url: Some("https://notchlyrics.mrr.my.id/community/tracks/old".into()),
            updated_at: None,
        }
    }

    fn community_lookup_body(revision: &str) -> String {
        serde_json::json!({
            "match": {
                "lyricId": "lyr-1",
                "revisionId": revision,
                "track": { "title": "Community Title", "artist": "Community Artist", "durationMs": 200000 },
                "language": "en",
                "kind": "original",
                "hasWordTimings": true,
                "document": {
                    "schemaVersion": 1,
                    "language": "en",
                    "lines": [
                        {
                            "timeMs": 10000, "endTimeMs": 14000, "text": "line one",
                            "words": [
                                { "text": "line", "timeMs": 10000, "durationMs": 500 },
                                { "text": "one", "timeMs": 10500, "durationMs": 400 }
                            ],
                            "mainWords": [
                                { "text": "line", "timeMs": 10000, "durationMs": 500 },
                                { "text": "one", "timeMs": 10500, "durationMs": 400 }
                            ]
                        },
                        {
                            "timeMs": 20000, "endTimeMs": 24000, "text": "line two",
                            "words": [
                                { "text": "line", "timeMs": 20000, "durationMs": 500 },
                                { "text": "two", "timeMs": 20500, "durationMs": 400 }
                            ]
                        }
                    ]
                },
                "license": "CC-BY-SA-4.0",
                "webUrl": "https://notchlyrics.mrr.my.id/community/tracks/community-title-community-artist",
                "updatedAt": "2026-12-19T10:00:00Z"
            },
            "candidates": []
        })
        .to_string()
    }

    #[test]
    fn community_cache_within_soft_ttl_is_served_past_24h() {
        let cache_file = unique_cache_file("fresh");
        let cache = CacheManager::from_path(&cache_file);
        let now = now_ms();
        let fetched_at = now - 3 * 24 * 60 * 60 * 1000;
        let mut line = CoreLineV2::new(1000, "Hello".into(), "Hello".into());
        line.set_main_words(vec![CoreWordV2 {
            text: "Hello".into(),
            start_ms: 1000,
            duration_ms: 500,
        }]);
        let track = CoreTrackV2 {
            title: "Community Title".into(),
            artist: "Community Artist".into(),
            lines: vec![line],
        };
        store_cache_with_meta(
            &cache,
            "Query Artist",
            "Query Title",
            &track,
            Some(&community_meta("rev-fresh")),
            fetched_at,
        );
        assert!(
            cache.get_v2("Query Artist", "Query Title").is_none(),
            "entry is older than the legacy 24h TTL"
        );
        let entry = cache
            .get_v2_any_age("Query Artist", "Query Title")
            .expect("entry exists regardless of age");
        assert_eq!(entry.community_revision_id.as_deref(), Some("rev-fresh"));
        assert_eq!(entry.community_fetched_at, Some(fetched_at));
        assert_eq!(
            entry.community_web_url.as_deref(),
            Some("https://notchlyrics.mrr.my.id/community/tracks/old")
        );

        let fetched = fetch_track_with_context(
            "Query Artist",
            "Query Title",
            &cache_file,
            &closed_loopback_url(),
        )
        .expect("fresh community cache is served without network");
        assert_eq!(fetched.title, "Community Title");
        assert_eq!(fetched.lines[0].text, "Hello");
        assert_eq!(fetched.lines[0].words[0].start_ms, 1000);
        assert_eq!(fetched.lines[0].main_words[0].text, "Hello");
    }

    #[test]
    fn stale_community_cache_refreshes_and_updates_metadata() {
        let cache_file = unique_cache_file("refresh");
        let cache = CacheManager::from_path(&cache_file);
        let old_time = now_ms() - 8 * 24 * 60 * 60 * 1000;
        let old_track = CoreTrackV2 {
            title: "Old Title".into(),
            artist: "Old Artist".into(),
            lines: vec![test_line(1000, "Old line")],
        };
        store_cache_with_meta(
            &cache,
            "Query Artist",
            "Query Title",
            &old_track,
            Some(&community_meta("rev-old")),
            old_time,
        );

        let mut server = spawn_mock_server("200 OK", community_lookup_body("rev-new"), 0);
        let started = now_ms();
        let fetched =
            fetch_track_with_context("Query Artist", "Query Title", &cache_file, &server.base_url)
                .expect("stale community cache is refreshed");
        assert_eq!(fetched.title, "Community Title");
        assert_eq!(fetched.artist, "Community Artist");
        assert_eq!(fetched.lines.len(), 2);
        assert_eq!(fetched.lines[0].start_ms, 10000);
        assert_eq!(fetched.lines[0].words.len(), 2);
        assert_eq!(fetched.lines[0].main_words.len(), 2);
        assert_eq!(fetched.lines[1].start_ms, 20000);
        let request_line = server
            .request_line
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("mock server received the lookup request");
        assert!(
            request_line.starts_with(
                "GET /api/v1/lyrics/lookup?title=Query%20Title&artist=Query%20Artist "
            ),
            "unexpected request line: {request_line}"
        );
        server.join();

        let updated = cache
            .get_v2_any_age("Query Artist", "Query Title")
            .expect("updated query entry");
        assert_eq!(updated.title, "Community Title");
        assert_eq!(updated.community_revision_id.as_deref(), Some("rev-new"));
        assert_eq!(
            updated.community_web_url.as_deref(),
            Some("https://notchlyrics.mrr.my.id/community/tracks/community-title-community-artist")
        );
        let new_fetched_at = updated.community_fetched_at.expect("fetched_at recorded");
        assert!(new_fetched_at >= started, "fetched_at is refreshed to now");
        assert!(updated.last_fetch >= started);
        let canonical = cache
            .get_v2("Community Artist", "Community Title")
            .expect("canonical entry is stored as well");
        assert_eq!(canonical.community_revision_id.as_deref(), Some("rev-new"));

        // The refreshed entry is served from cache within the soft TTL window.
        let mut aged = updated.clone();
        aged.last_fetch = now_ms() - 3 * 24 * 60 * 60 * 1000;
        aged.community_fetched_at = Some(aged.last_fetch);
        cache.save_v2(&aged);
        let cached_again = fetch_track_with_context(
            "Query Artist",
            "Query Title",
            &cache_file,
            &closed_loopback_url(),
        )
        .expect("refreshed entry is fresh within the soft TTL");
        assert_eq!(cached_again.title, "Community Title");
    }

    #[test]
    fn stale_community_cache_survives_api_outage() {
        let cache_file = unique_cache_file("stale");
        let cache = CacheManager::from_path(&cache_file);
        let old_time = now_ms() - 8 * 24 * 60 * 60 * 1000;
        let old_track = CoreTrackV2 {
            title: "Old Community Title".into(),
            artist: "Old Community Artist".into(),
            lines: vec![test_line(1000, "Old line"), test_line(5000, "Second line")],
        };
        store_cache_with_meta(
            &cache,
            "Old Community Artist",
            "Old Community Title",
            &old_track,
            Some(&community_meta("rev-old")),
            old_time,
        );

        let started = std::time::Instant::now();
        let stale = fetch_track_with_context(
            "Old Community Artist",
            "Old Community Title",
            &cache_file,
            &closed_loopback_url(),
        )
        .expect("stale cache is served when the community API is unreachable");
        assert!(
            started.elapsed() < std::time::Duration::from_secs(3),
            "closed loopback port fails fast"
        );
        assert_eq!(stale.title, "Old Community Title");
        assert_eq!(stale.lines.len(), 2);
        assert_eq!(stale.lines[1].text, "Second line");
        assert!(
            !stale.lines[0].words.is_empty(),
            "stale cache gets synthesized word timings"
        );
        let entry = cache
            .get_v2_any_age("Old Community Artist", "Old Community Title")
            .expect("stale entry remains on disk");
        assert_eq!(
            entry.community_revision_id.as_deref(),
            Some("rev-old"),
            "stale metadata is preserved"
        );
        let (fresh, still_stale) = cached_community_state(
            &cache,
            "Old Community Artist",
            "Old Community Title",
            now_ms(),
        );
        assert!(
            fresh.is_none() && still_stale.is_some(),
            "stale entries keep getting revalidated on the next lookup"
        );
    }

    #[test]
    fn stale_community_cache_survives_invalid_refresh_response() {
        let cache_file = unique_cache_file("stale-500");
        let cache = CacheManager::from_path(&cache_file);
        let old_time = now_ms() - 8 * 24 * 60 * 60 * 1000;
        let old_track = CoreTrackV2 {
            title: "Old Community Title".into(),
            artist: "Old Community Artist".into(),
            lines: vec![test_line(1000, "Old line")],
        };
        store_cache_with_meta(
            &cache,
            "Old Community Artist",
            "Old Community Title",
            &old_track,
            Some(&community_meta("rev-old")),
            old_time,
        );
        let mut server = spawn_mock_server(
            "500 Internal Server Error",
            "{\"error\":\"boom\"}".to_string(),
            0,
        );
        let stale = fetch_track_with_context(
            "Old Community Artist",
            "Old Community Title",
            &cache_file,
            &server.base_url,
        )
        .expect("stale cache is served when refresh returns an error");
        server.join();
        assert_eq!(stale.title, "Old Community Title");
        assert_eq!(stale.lines[0].text, "Old line");
        assert_eq!(
            cache
                .get_v2_any_age("Old Community Artist", "Old Community Title")
                .and_then(|entry| entry.community_revision_id),
            Some("rev-old".to_string())
        );
    }

    #[test]
    fn expired_non_community_cache_falls_through_to_community_lookup() {
        let cache_file = unique_cache_file("expired");
        let cache = CacheManager::from_path(&cache_file);
        let old_time = now_ms() - 25 * 60 * 60 * 1000;
        cache.save_v2(&CacheEntryV2 {
            title: "Query Title".into(),
            artist: "Query Artist".into(),
            lines: vec![test_line(1000, "Old LRC line")],
            bpm: 0.0,
            vocal_offset: 0.0,
            last_fetch: old_time,
            ..CacheEntryV2::default()
        });
        let mut server = spawn_mock_server("200 OK", community_lookup_body("rev-expired"), 0);
        let fetched =
            fetch_track_with_context("Query Artist", "Query Title", &cache_file, &server.base_url)
                .expect("community lookup replaces an expired non-community cache");
        server.join();
        assert_eq!(fetched.title, "Community Title");
        assert_eq!(fetched.artist, "Community Artist");
        assert_eq!(fetched.lines[0].start_ms, 10000);
        assert_eq!(fetched.lines[0].words[0].text, "line");
        let entry = cache
            .get_v2_any_age("Query Artist", "Query Title")
            .expect("query entry updated");
        assert_eq!(entry.community_revision_id.as_deref(), Some("rev-expired"));
        assert_eq!(entry.title, "Community Title");
        assert!(entry.last_fetch >= old_time);
    }
}
