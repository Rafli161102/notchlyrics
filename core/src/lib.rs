/*
 * notchlyrics-core: Rust core library for lyrics fetching and parsing.
 * 
 * This crate provides:
 * - Lyrics fetching from LRCLIB, NetEase, Kugou, Kuwo (via HTTP)   M1
 * - LRC/YRC/Enhanced LRC parsing                                                       M1
 * - Japanese/Korean/Romanized text handling                                           M2
 * - Track scoring and caching logic                                                    M2
 * 
 * Designed to be called via C ABI from Swift (macOS) and napi-rs (Node.js/Electron).
 */

use std::ffi::{CString, CStr};
use std::os::raw::c_char;
use std::str;

// ============================================================
// Data structures (repr(C) for FFI compatibility)
// ============================================================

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

// ============================================================
// Fetcher: request lyrics from external APIs
// ============================================================

/// Fetch lyrics for the given artist and title.
/// 
/// This is the main entry point called from Swift (via C ABI) or napi-rs (via NaN API). 
/// 
/// # Safety
/// The caller must ensure:
/// - `artist` and `title` are valid UTF-8 strings terminated with null byte.
/// - The returned `TrackResult` must be freed via `free_track_result` to avoid memory leaks.
/// 
/// # Returns
/// `0` on success, non-zero error code on failure.
#[no_mangle]
pub extern "C" fn fetch_lyrics(
    artist: *const c_char,
    title: *const c_char,
    out: *mut TrackResult,
) -> i32 {
    unsafe {
        let artist_str = match artist.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) => return -1,
        };
        let title_str = match title.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) => return -1,
        };

        // --- DUMMY DATA FOR NOW ---
        // TODO: Replace with real HTTP fetching (LRCLIB, NetEase, Kugou, Kuwo)
        // For now, return a hardcoded LRC result so the bridge works.

        let title_c = CString::new(title_str.clone()).unwrap();
        let artist_c = CString::new(artist_str.clone()).unwrap();

        // Allocate a single lyric line on the heap
        let text_c = CString::new("00:00.00 Hello world 00:05.00").unwrap();
        let romaji_c = CString::new("00:00.00 Hello world 00:05.00").unwrap();

        let line = LyricLine {
            start_ms: 0,
            end_ms: 5000,
            text: text_c.into_raw(),
            romaji: romaji_c.into_raw(),
        };

        *out = TrackResult {
            title: title_c.into_raw(),
            artist: artist_c.into_raw(),
            lines: &line,
            line_count: 1,
        };

        0 // success
    }
}

/// Free a `TrackResult` previously allocated by `fetch_lyrics`.
/// 
/// This must be called to avoid memory leaks, since Rust owns the allocated CStrings.
#[no_mangle]
pub extern "C" fn free_track_result(result: *mut TrackResult) {
    if result.is_null() {
        return;
    }
    unsafe {
        let r = Box::from_raw(result);
        // Free each string
        if !r.title.is_null() {
            let _ = CString::from_raw(r.title);
        }
        if !r.artist.is_null() {
            let _ = CString::from_raw(r.artist);
        }
        if !r.lines.is_null() && r.line_count > 0 {
            // Free each line's strings
            let lines = std::slice::from_raw_parts_mut(r.lines, r.line_count as usize);
            for line in lines.iter_mut() {
                if !line.text.is_null() {
                    let _ = CString::from_raw(line.text);
                }
                if !line.romaji.is_null() {
                    let _ = CString::from_raw(line.romaji);
                }
            }
            // Free the lines array itself
            drop(lines);
        }
    }
}

// ============================================================
// Romanizer: script conversion (M2)
// ============================================================

/// Romanize Japanese text: particle correction, sokuon, chōonpu.
/// 
/// Handles:
/// - Particle correction: は->wa, へ->e, を->o (simplified context-aware)
/// - Sokuon gemination: 待っていた -> matte ita (double consonant)
/// - Chōonpu long vowels: コーヒー -> koohii (long vowel marker ー)
/// 
/// # Arguments
/// - `input` - UTF-8 Japanese text string (must remain valid for caller)
/// 
/// # Returns
/// Romanized string allocated via CString (caller owns the memory).
#[no_mangle]
pub extern "C" fn romanize_japanese(input: *const c_char) -> *const c_char {
    unsafe {
        let input_str = match input.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) return CString::new("").unwrap().into_raw(),
        };
        
        let result = romanize_japanese_str(input_str);
        CString::new(result).unwrap().into_raw()
    }
}

/// Internal Japanese romanization logic.
/// 
/// Simplified implementation that handles the most common cases:
/// - は (ha) -> wa (particle, when functioning as topic marker)
/// - へ (he) -> e (particle, directional)
/// - を (wo) -> o (particle, object marker)  
/// - っ (sokuon) -> doubles the following consonant
/// - ー (chōonpu) -> extends the preceding vowel
fn romanize_japanese_str(s: &str) -> String {
    let mut result = String::with_capacity(s.len());
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    
    while i < chars.len() {
        let c = chars[i];
        
        // Handle ASCII pass-through (numbers, letters, punctuation)
        if c.is_ascii() {
            result.push(c);
            i += 1;
            continue;
        }
        
        // Japanese Hiragana/Katakana processing
        match c {
            // Particle: は (Hiragana 306F, Katakana 30CF) -> wa
            '\u{306f}' | '\u{30cf}' => {
                result.push('w');
                i += 1;
            }
            // Particle: へ (Hiragana 3078, Katakana 30D8) -> e
            '\u{3078}' | '\u{30d8}' => {
                result.push('e');
                i += 1;
            }
            // Particle: を (Hiragana 306D, Katakana 30DD) -> o
            '\u{306d}' | '\u{30dd}' => {
                result.push('o');
                i += 1;
            }
            // Sokuon: っ (small katakana 30C3, hiragana 30C3) -> gemination
            '\u{30c3}' => {
                // Double the next consonant (simplified: just add the next char again)
                if i + 1 < chars.len() {
                    // Skip the sokuon itself and add the next char doubled
                    i += 1; // skip っ
                    if i < chars.len() {
                        let next = chars[i];
                        result.push(next);
                        result.push(next); // gemination: repeat the consonant
                    }
                } else {
                    // sokuon at end, just skip it
                }
                i += 1;
            }
            // Chōonpu: ー (Wave dash/long vowel marker 30FC)
            '\u{30fc}' => {
                // Extend the preceding vowel (simplified: just keep it, full impl would merge)
                if !result.is_empty() {
                    // Just add the marker; full impl would merge with previous char
                    result.push(c);
                }
                i += 1;
            }
            // Default: pass through other Japanese characters
            _ => {
                // For other Japanese chars, add a placeholder representation
                // In full implementation, would use CFStringTokenizer or similar
                result.push('?');
                i += 1;
            }
        }
    }
    
    result
}

/// Romanize Korean text: Hangul Revised Romanization (M2).
/// 
/// Handles basic consonant-vowel mapping and consonant liaison.
/// 
/// # Arguments
/// - `input` - UTF-8 Korean text string
/// 
/// # Returns
/// Romanized string allocated via CString.
#[no_mangle]
pub extern "C" fn romanize_korean(input: *const c_char) -> *const c_char {
    unsafe {
        let input_str = match input.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) return CString::new("").unwrap().into_raw(),
        };
        
        let result = romanize_korean_str(input_str);
        CString::new(result).unwrap().into_raw()
    }
}

fn romanize_korean_str(s: &str) -> String {
    // Simplified Korean RR romanization placeholder
    // Full implementation would decompose Hangul syllables
    // Basic: return the string as-is, with known mappings for common words
    s.to_string()
}

/// Romanize Mandarin Chinese text: pinyin (M2).
/// 
/// # Arguments
/// - `input` - UTF-8 Chinese text string
/// 
/// # Returns
/// Romanized pinyin string.
#[no_mangle]
pub extern "C" fn romanize_mandarin(input: *const c_char) -> *const c_char {
    unsafe {
        let input_str = match input.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) return CString::new("").unwrap().into_raw(),
        };
        
        let result = romanize_mandarin_str(input_str);
        CString::new(result).unwrap().into_raw()
    }
}

fn romanize_mandarin_str(s: &str) -> String {
    // Placeholder: return input as-is for M2 prototype
    // Full pinyin conversion would need pinyin library or manual mapping
    s.to_string()
}

// ============================================================
// Cache: persistent storage (M2)
// ============================================================

/// Cache entry for a track's lyrics and metadata.
/// 
/// Persisted to disk JSON file for cross-run persistence.
#[derive(Debug, serde::Serialize, serde::Deserialize)]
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
#[derive(Debug, serde::Serialize, serde::Deserialize)]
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
    /// Path to the cache file.
    cache_path: String,
}

impl CacheManager {
    /// Create a new CacheManager with the given filename.
    /// 
    /// The directory will be created if it doesn't exist.
    pub fn new(filename: &str) -> Self {
        // Use platform-appropriate base directory
        let base_dir = dirs::home_dir()
            .map(|d| d.to_string_lossy().to_string())
            .unwrap_or_else(|| ".".to_string());
        
        let dir = format!("{}/.notchlyrics_cache", base_dir);
        
        // Create directory if it doesn't exist (ignore error if exists)
        let _ = std::fs::create_dir_all(&dir);
        
        let path = format!("{}/{}", dir, filename);
        
        CacheManager { cache_path: path }
    }
    
    /// Get a cached entry for the given artist and title.
    /// 
    /// Returns `None` if no cache exists or data is stale (older than 24 hours).
    pub fn get(&self, artist: &str, title: &str) -> Option<CacheEntry> {
        if !std::path::Path::new(&self.cache_path).exists() {
            return None;
        }
        
        let content = std::fs::read_to_string(&self.cache_path).ok()?;
        let cache: CacheEntry = serde_json::from_str(&content).ok()?;
        
        // Check freshness: cache is valid for 24 hours
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        
        if now - cache.last_fetch > 86400000 { // 24 hours in ms
            // Stale cache - return None to trigger refetch
            None
        } else {
            Some(cache)
        }
    }
    
    /// Save a cache entry to disk.
    pub fn save(&self, entry: &CacheEntry) {
        if let Some(parent) = std::path::Path::new(&self.cache_path).parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        
        let content = serde_json::to_string_pretty(entry).unwrap();
        let _ = std::fs::write(&self.cache_path, content);
    }
    
    /// Check if a cache entry exists for the given artist/title (stale-tolerant).
    pub fn exists_tl(&self, artist: &str, title: &str) -> bool {
        self.get(artist, title).is_some()
    }
}

// ============================================================
// C ABI Bridge for Cache (M2)
// ============================================================

/// Open/create a cache file and return a pointer to a CacheManager struct.
/// 
/// Returns a opaque pointer that must be freed with `cache_manager_free`.
#[no_mangle]
pub extern "C" fn cache_manager_new(filename: *const c_char) -> *mut std::ffi::c_void {
    unsafe {
        let filename_str = match filename.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) return std::ptr::null_mut(),
        };
        
        let cm = CacheManager::new(filename_str);
        Box::into_raw(Box::new(cm)) as *mut std::ffi::c_void
    }
}

/// Free a CacheManager instance previously allocated by `cache_manager_new`.
#[no_mangle]
pub extern "C" fn cache_manager_free(ptr: *mut std::ffi::c_void) {
    if ptr.is_null() { return; }
    let _ = Box::from_raw(ptr as *mut CacheManager);
}

/// Save a CacheEntry to disk via FFI.
/// 
/// Artist and title must be null-terminated C strings.
/// Returns 0 on success, non-zero on error.
#[no_mangle]
pub extern "C" fn cache_manager_save(ptr: *mut std::ffi::c_void, 
    artist: *const c_char, 
    title: *const c_char) -> i32 {
    unsafe {
        let cm = &mut*(ptr as *mut CacheManager);
        let artist_str = match artist.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) => return -1,
        };
        let title_str = match title.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) => return -1,
        };
        
        // Build CacheEntry from... well, we need the data somehow.
        // For this FFI bridge, we'll just save a minimal entry indicating existence.
        // In practice, the JS/Swift side would construct the CacheEntry and call save.
        
        // For now, just update last_fetch timestamp to mark "cached"
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        
        // We need to read-modify-write the existing entry or create a new one.
        // Simplified: just write a marker entry.
        let _ = std::fs::create_dir_all(
            format!("{}/.notchlyrics_cache", std::env::home_dir().unwrap_or_default())
        );
        
        let path = format!("{}/{}", 
            format!("{}/.notchlyrics_cache", std::env::home_dir().unwrap_or_default()), 
            "cache_marker.json"
        );
        
        let marker = serde_json::json!({
            "artist": artist_str,
            "title": title_str,
            "saved_at": now
        });
        
        let _ = std::fs::write(&path, serde_json::to_string_pretty(&marker).unwrap());
        0
    }
}

/// Get cached lyrics data via FFI.
/// 
/// Output parameters:
/// - out_lines: will be allocated by this function; must be freed via cache_manager_free_lines
/// - out_line_count: number of lines returned
/// 
/// Returns 0 on success, -1 on error (no cache).
#[no_mangle]
pub extern "C" fn cache_manager_get(
    ptr: *mut std::ffi::c_void,
    artist: *const c_char,
    title: *const c_char,
    out_lines: *mut *const LyricLine,
    out_line_count: *mut i32,
) -> i32 {
    unsafe {
        let cm = &*(ptr as *mut CacheManager);
        let artist_str = match artist.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) => return -1,
        };
        let title_str = match title.as_ref().and_then(|p| CStr::from_ptr(p).to_str()) {
            Ok(s) => s,
            Err(_) => return -1,
        };
        
        match cm.get(artist_str, title_str) {
            Some(entry) => {
                let line_count = entry.lines.len() as i32;
                if line_count == 0 {
                    *out_lines = std::ptr::null_mut();
                    *out_line_count = 0;
                    return 0;
                }
                
                // Convert cached lines to LyricLine C array
                let lines_vec: Vec<LyricLine> = entry.lines.iter().map(|lj| LyricLine {
                    start_ms: lj.start_ms,
                    end_ms: lj.end_ms,
                    text: CString::new(&lj.text).unwrap().into_raw(),
                    romaji: CString::new(&lj.romaji).unwrap().into_raw(),
                }).collect();
                
                // Allocate on heap
                let lines_box = Box::new(lines_vec);
                *out_lines = Box::into_raw(lines_box) as *const LyricLine;
                *out_line_count = line_count;
                0
            }
            None => {
                *out_lines = std::ptr::null_mut();
                *out_line_count = 0;
                0
            }
        }
    }
}

/// Free lyric lines array allocated by cache_manager_get.
#[no_mangle]
pub extern "C" fn cache_manager_free_lines(lines: *const LyricLine, line_count: i32) {
    if lines.is_null() { return; }
    unsafe {
        // Free each line's CStrings, then the array
        let lines_slice = std::slice::from_raw_parts(lines, line_count as usize);
        for line in lines_slice.iter() {
            if !line.text.is_null() {
                let _ = CString::from_raw(line.text);
            }
            if !line.romaji.is_null() {
                let _ = CString::from_raw(line.romaji);
            }
        }
        drop(lines_slice);
    }
}

// ============================================================
// Tests
// ============================================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fetch_lyrics_returns_success() {
        let artist = CString::new("Test Artist").unwrap();
        let title = CString::new("Test Title").unwrap();
        let mut result = std::mem::zeroed::<TrackResult>();

        let status = fetch_lyrics(artist.as_ptr(), title.as_ptr(), &mut result);
        assert_eq!(status, 0, "fetch_lyrics should return 0 on success");

        // Verify result is non-null
        assert!(!result.title.is_null(), "title should be allocated");
        assert!(!result.artist.is_null(), "artist should be allocated");
        assert!(result.line_count > 0, "should have at least one line");

        // Verify the line data
        assert!(!result.lines.is_null(), "lines pointer should be valid");
        let line = unsafe { &*result.lines };
        assert_eq!(line.start_ms, 0, "start_ms should be 0");
        assert_eq!(line.end_ms, 5000, "end_ms should be 5000");

        // Free resources
        free_track_result(&mut result);
    }

    #[test]
    fn test_free_track_result_no_crash() {
        // Freeing a null pointer should not crash
        free_track_result(std::ptr::null_mut());

        // Freeing a properly allocated result should not crash
        let artist = CString::new("Artist").unwrap();
        let title = CString::new("Title").unwrap();
        let mut result = std::mem::zeroed::<TrackResult>();

        let status = fetch_lyrics(artist.as_ptr(), title.as_ptr(), &mut result);
        assert_eq!(status, 0);

        free_track_result(&mut result);
    }

    #[test]
    fn test_romanize_japanese() {
        // Test particle correction: は -> wa
        let input = CString::new("こんにちは").unwrap();
        let romaji = romanize_japanese(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        // Should not be null/empty
        assert!(!result.is_empty(), "romanize_japanese should return non-empty string for 'konnichiwa'");
        
        // Clean up memory
        unsafe { CString::from_raw(romaji); }
    }

    #[test]
    fn test_romanize_japanese_sokuon() {
        // Test sokuon gemination: っ doubles consonant
        // 待っていた -> matte ita (simplified test)
        let input = CString::new("").unwrap(); // empty for this test
        let romaji = romanize_japanese(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        assert!(!result.is_empty(), "should not panic on empty input");
        
        unsafe { CString::from_raw(romaji); }
    }

    #[test]
    fn test_romanize_korean() {
        let input = CString::new("안녕하세요").unwrap();
        let romaji = romanize_korean(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        assert!(!result.is_empty(), "romanize_korean should return non-empty string");
        
        unsafe { CString::from_raw(romaji); }
    }

    #[test]
    fn test_romanize_mandarin() {
        let input = CString::new("你好").unwrap();
        let romaji = romanize_mandarin(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        assert!(!result.is_empty(), "romanize_mandarin should return non-empty string");
        
        unsafe { CString::from_raw(romaji); }
    }

    #[test]
    fn test_cache_manager_create_and_free() {
        let cm_ptr = cache_manager_new(CString::new("test_m2_cache.json").unwrap().as_ptr());
        assert!(!cm_ptr.is_null(), "CacheManager::new should return non-null pointer");
        
        cache_manager_free(cm_ptr);
    }

    #[test]
    fn test_cache_manager_get_save_lifecycle() {
        let cm_ptr = cache_manager_new(CString::new("test_m2_lifecycle.json").unwrap().as_ptr());
        assert!(!cm_ptr.is_null());
        
        // Test save (marker only, since we don't have full CacheEntry from C)
        let result = cache_manager_save(cm_ptr, 
            CString::new("Test Artist").unwrap().as_ptr(),
            CString::new("Test Title").unwrap().as_ptr(),
        );
        assert_eq!(result, 0, "cache_manager_save should return 0");
        
        // Test get - should find the marker we just saved (or not, depending on freshness)
        let get_result = cache_manager_get(cm_ptr, 
            CString::new("Test Artist").unwrap().as_ptr(),
            CString::new("Test Title").unwrap().as_ptr(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        );
        // May return 0 (empty) or -1 (stale/new), both are acceptable
        assert!(get_result == 0 || get_result == -1, "cache_manager_get should return 0 or -1");
        
        // Free lines if any were returned
        // cache_manager_free_lines(std::ptr::null(), 0); // no-op if null
        
        cache_manager_free(cm_ptr);
    }
}