//! Persistent JSON lyrics cache (multi-entry, keyed by artist|title).

use crate::types::CoreLineV2;

/// Cache entry for a track's lyrics and metadata.
///
/// Persisted to disk JSON file for cross-run persistence.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct CacheEntry {
    /// Track title.
    pub title: String,
    /// Artist name.
    pub artist: String,
    /// Fetched lyrics lines (JSON-serializable).
    pub lines: Vec<LyricLineJson>,
    /// Detected BPM.
    pub bpm: f64,
    /// Vocal sync offset in seconds.
    pub vocal_offset: f64,
    /// Last fetch timestamp (epoch ms).
    pub last_fetch: i64,
}

/// JSON-compatible version of LyricLine for serialization/deserialization.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct LyricLineJson {
    /// Start time in milliseconds.
    pub start_ms: i64,
    /// End time in milliseconds.
    pub end_ms: i64,
    /// Original lyric text (LRC).
    pub text: String,
    /// Romanized text (e.g., Japanese Romaji, Korean RR).
    pub romaji: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub(crate) struct CacheEntryV2 {
    pub(crate) title: String,
    pub(crate) artist: String,
    pub(crate) lines: Vec<CoreLineV2>,
    pub(crate) bpm: f64,
    pub(crate) vocal_offset: f64,
    pub(crate) last_fetch: i64,
    /// Community metadata (D-10). `None` for entries from other sources and for
    /// legacy cache files written before the community client existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) community_revision_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) community_fetched_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) community_web_url: Option<String>,
}

impl Default for CacheEntryV2 {
    fn default() -> Self {
        Self {
            title: String::new(),
            artist: String::new(),
            lines: Vec::new(),
            bpm: 0.0,
            vocal_offset: 0.0,
            last_fetch: 0,
            community_revision_id: None,
            community_fetched_at: None,
            community_web_url: None,
        }
    }
}

/// Cache manager that persists to a JSON file.
///
/// Stored at: `~/.local/share/NotchLyrics/LyricsCache/` (or APP_DATA equivalent)
///
/// # Example
/// ```
/// use notchlyrics_core::{CacheManager, CacheEntry, LyricLineJson};
/// let cache = CacheManager::new("notchlyrics-cache.json");
/// let entry = CacheEntry {
///     title: "Yoru ni Kakeru".to_string(),
///     artist: "Yoasobi".to_string(),
///     lines: vec![LyricLineJson { start_ms: 0, end_ms: 5000, text: "00:00.00".to_string(), romaji: "Yoru ni Kakeru".to_string() }],
///     bpm: 120.0,
///     vocal_offset: 0.0,
///     last_fetch: std::time::SystemTime::now()
///         .duration_since(std::time::UNIX_EPOCH)
///         .unwrap()
///         .as_millis() as i64,
/// };
/// cache.save(&entry);
/// let retrieved = cache.get("Yoasobi", "Yoru ni Kakeru");
/// ```
pub struct CacheManager {
    /// Exact path to the cache file.
    cache_path: std::path::PathBuf,
}

impl CacheManager {
    /// Resolve the legacy application cache location for a filename.
    pub(crate) fn default_path(filename: &str) -> std::path::PathBuf {
        let base_dir = std::env::home_dir().unwrap_or_else(|| std::path::PathBuf::from("."));
        base_dir.join(".notchlyrics_cache").join(filename)
    }

    /// Create a CacheManager with the legacy application cache filename.
    pub fn new(filename: &str) -> Self {
        Self::from_path(Self::default_path(filename))
    }

    /// Create a CacheManager that reads and writes exactly the supplied path.
    ///
    /// This is intended for hosts such as Tauri that own their application
    /// data directory and pass an explicit cache file path.
    pub fn from_path(path: impl Into<std::path::PathBuf>) -> Self {
        let cache_path = path.into();
        if let Some(parent) = cache_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        CacheManager { cache_path }
    }

    pub(crate) fn cache_key(artist: &str, title: &str) -> String {
        format!(
            "{}|{}",
            artist.trim().to_lowercase(),
            title.trim().to_lowercase()
        )
    }

    fn load_map(&self) -> std::collections::HashMap<String, CacheEntryV2> {
        match std::fs::read_to_string(&self.cache_path) {
            Ok(content) => match serde_json::from_str(&content) {
                Ok(map) => map,
                Err(_) => serde_json::from_str::<CacheEntryV2>(&content)
                    .map(|entry| {
                        let key = Self::cache_key(&entry.artist, &entry.title);
                        std::collections::HashMap::from([(key, entry)])
                    })
                    .unwrap_or_default(),
            },
            Err(_) => std::collections::HashMap::new(),
        }
    }

    fn write_map(&self, map: &std::collections::HashMap<String, CacheEntryV2>) {
        if let Some(parent) = self.cache_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(content) = serde_json::to_string_pretty(map) {
            let _ = std::fs::write(&self.cache_path, content);
        }
    }

    /// Get a cached entry for the given artist and title.
    ///
    /// Returns `None` if no entry exists or it is stale (older than 24 hours).
    pub fn get(&self, artist: &str, title: &str) -> Option<CacheEntry> {
        let entry = self.get_v2(artist, title)?;
        Some(CacheEntry {
            title: entry.title,
            artist: entry.artist,
            lines: entry
                .lines
                .into_iter()
                .map(|line| LyricLineJson {
                    start_ms: line.start_ms,
                    end_ms: line.end_ms,
                    text: line.text,
                    romaji: line.romaji,
                })
                .collect(),
            bpm: entry.bpm,
            vocal_offset: entry.vocal_offset,
            last_fetch: entry.last_fetch,
        })
    }

    pub(crate) fn get_v2(&self, artist: &str, title: &str) -> Option<CacheEntryV2> {
        let map = self.load_map();
        let entry = map.get(&Self::cache_key(artist, title))?.clone();

        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;

        if now - entry.last_fetch > 86400000 {
            // 24 hours in ms
            None
        } else {
            Some(entry)
        }
    }

    /// Get a cached entry for the given artist and title regardless of its age.
    ///
    /// The fetcher uses this for the 7-day community soft TTL and stale
    /// fallback (D-10); other sources keep the 24-hour TTL in [`Self::get_v2`].
    pub(crate) fn get_v2_any_age(&self, artist: &str, title: &str) -> Option<CacheEntryV2> {
        self.load_map()
            .get(&Self::cache_key(artist, title))
            .cloned()
    }

    /// Save a cache entry to disk, keyed by its artist/title.
    pub fn save(&self, entry: &CacheEntry) {
        self.save_v2(&CacheEntryV2 {
            title: entry.title.clone(),
            artist: entry.artist.clone(),
            lines: entry
                .lines
                .iter()
                .map(|line| CoreLineV2 {
                    start_ms: line.start_ms,
                    end_ms: line.end_ms,
                    text: line.text.clone(),
                    romaji: line.romaji.clone(),
                    ..CoreLineV2::default()
                })
                .collect(),
            bpm: entry.bpm,
            vocal_offset: entry.vocal_offset,
            last_fetch: entry.last_fetch,
            ..CacheEntryV2::default()
        });
    }

    pub(crate) fn save_v2(&self, entry: &CacheEntryV2) {
        self.save_v2_with_key(entry, &entry.artist, &entry.title);
    }

    /// Save an entry under an explicit lookup key while keeping the canonical
    /// title/artist fields inside the stored value.
    pub(crate) fn save_v2_with_key(&self, entry: &CacheEntryV2, artist: &str, title: &str) {
        let mut map = self.load_map();
        map.insert(Self::cache_key(artist, title), entry.clone());
        self.write_map(&map);
    }

    /// Check if a cache entry exists for the given artist/title (stale-tolerant).
    pub fn exists_tl(&self, artist: &str, title: &str) -> bool {
        self.get(artist, title).is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_cache_multi_entry() {
        let cm = CacheManager::new("test_m6_multi.json");
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        let mk = |artist: &str, title: &str, text: &str| CacheEntry {
            title: title.to_string(),
            artist: artist.to_string(),
            lines: vec![LyricLineJson {
                start_ms: 0,
                end_ms: 1000,
                text: text.to_string(),
                romaji: text.to_string(),
            }],
            bpm: 0.0,
            vocal_offset: 0.0,
            last_fetch: now,
        };
        cm.save(&mk("Artist A", "Title A", "Alpha"));
        cm.save(&mk("Artist B", "Title B", "Beta"));
        assert_eq!(
            cm.get("Artist A", "Title A").unwrap().lines[0].text,
            "Alpha"
        );
        assert_eq!(
            cm.get("artist a", "title a").unwrap().lines[0].text,
            "Alpha"
        );
        assert_eq!(cm.get("Artist B", "Title B").unwrap().lines[0].text, "Beta");
        assert!(cm.get("Nobody", "Nothing").is_none());
    }

    #[test]
    fn reads_legacy_single_entry_cache_file() {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        let path = std::env::temp_dir().join(format!(
            "notchlyrics-single-cache-{}-{now}.json",
            std::process::id()
        ));
        let legacy = serde_json::json!({
            "title": "Title",
            "artist": "Artist",
            "lines": [{"start_ms": 1000, "end_ms": 2000, "text": "old line", "romaji": "old"}],
            "bpm": 0.0,
            "vocal_offset": 0.0,
            "last_fetch": now
        });
        std::fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let manager = CacheManager {
            cache_path: path.to_string_lossy().to_string(),
        };
        let entry = manager
            .get("Artist", "Title")
            .expect("legacy cache entry loads");
        assert_eq!(entry.lines[0].text, "old line");
        let _ = std::fs::remove_file(path);
    }
}
