//! Persistent JSON lyrics cache (multi-entry, keyed by artist|title).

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
    /// Create a new CacheManager with the given filename.
    ///
    /// The directory will be created if it doesn't exist.
    pub fn new(filename: &str) -> Self {
        // Preserve the legacy default location for callers that provide a filename.
        let base_dir = std::env::home_dir().unwrap_or_else(|| std::path::PathBuf::from("."));
        let path = base_dir.join(".notchlyrics_cache").join(filename);
        Self::from_path(path)
    }

    /// Create a cache manager for an exact file path.
    ///
    /// Unlike CacheManager::new, this does not reinterpret the supplied
    /// path as a filename or append an application-specific directory.
    pub fn from_path(path: impl Into<std::path::PathBuf>) -> Self {
        let cache_path = path.into();
        if let Some(parent) = cache_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        CacheManager { cache_path }
    }

    pub(crate) fn cache_key(artist: &str, title: &str) -> String {
        format!("{}|{}", artist.trim().to_lowercase(), title.trim().to_lowercase())
    }

    fn load_map(&self) -> std::collections::HashMap<String, CacheEntry> {
        // Older single-entry files fail to parse as a map and are
        // treated as an empty cache (entries regenerate on next fetch).
        match std::fs::read_to_string(&self.cache_path) {
            Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
            Err(_) => std::collections::HashMap::new(),
        }
    }

    fn write_map(&self, map: &std::collections::HashMap<String, CacheEntry>) {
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
        let map = self.load_map();
        let entry = map.get(&Self::cache_key(artist, title))?.clone();

        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;

        if now - entry.last_fetch > 86400000 { // 24 hours in ms
            None
        } else {
            Some(entry)
        }
    }

    /// Save a cache entry to disk, keyed by its artist/title.
    pub fn save(&self, entry: &CacheEntry) {
        let mut map = self.load_map();
        map.insert(Self::cache_key(&entry.artist, &entry.title), entry.clone());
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
            lines: vec![LyricLineJson { start_ms: 0, end_ms: 1000, text: text.to_string(), romaji: text.to_string() }],
            bpm: 0.0,
            vocal_offset: 0.0,
            last_fetch: now,
        };
        cm.save(&mk("Artist A", "Title A", "Alpha"));
        cm.save(&mk("Artist B", "Title B", "Beta"));
        assert_eq!(cm.get("Artist A", "Title A").unwrap().lines[0].text, "Alpha");
        assert_eq!(cm.get("artist a", "title a").unwrap().lines[0].text, "Alpha");
        assert_eq!(cm.get("Artist B", "Title B").unwrap().lines[0].text, "Beta");
        assert!(cm.get("Nobody", "Nothing").is_none());
    }

    #[test]
    fn test_cache_uses_exact_explicit_path() {
        let unique = format!(
            "notchlyrics-cache-{}-{}.json",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let path = std::env::temp_dir().join("NotchLyrics P0").join(unique);
        let cm = CacheManager::from_path(path.clone());
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        let entry = CacheEntry {
            title: "Exact Path".to_string(),
            artist: "P0 Test".to_string(),
            lines: vec![LyricLineJson {
                start_ms: 0,
                end_ms: 1000,
                text: "Path works".to_string(),
                romaji: "Path works".to_string(),
            }],
            bpm: 0.0,
            vocal_offset: 0.0,
            last_fetch: now,
        };

        cm.save(&entry);

        assert!(path.is_file(), "cache must be written to the exact supplied path");
        let loaded = CacheManager::from_path(path.clone())
            .get("P0 Test", "Exact Path")
            .expect("cache should be readable from the exact supplied path");
        assert_eq!(loaded.lines[0].text, "Path works");
        let _ = std::fs::remove_file(&path);
    }

}
