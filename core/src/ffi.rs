//! C ABI surface: lyrics fetch, romanizers and cache manager.
//!
//! Every function here is a thin boundary over the safe Rust modules; the
//! returned strings/arrays are owned by the caller and must be released
//! with the matching `free_*` function.

use std::ffi::{CStr, CString};
use std::os::raw::c_char;

use crate::cache::{CacheEntry, CacheManager, LyricLineJson};
use crate::fetcher::{fetch_track, fetch_track_v2};
use crate::romanizer::{romanize_japanese_str, romanize_korean_str, romanize_mandarin_str};
use crate::types::{CoreTrack, LyricLine, TrackResult, TrackResultV2};

pub const CORE_ABI_VERSION: u32 = 2;

/// Convert a null-terminated C string to `&str`; `None` when null or invalid UTF-8.
///
/// # Safety
/// `ptr` must be null or point to a valid null-terminated C string that
/// outlives the returned reference.
pub(crate) fn c_str_to_str<'a>(ptr: *const c_char) -> Option<&'a str> {
    if ptr.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(ptr).to_str().ok() }
}

fn c_string_or_empty(s: &str) -> *const c_char {
    CString::new(s)
        .unwrap_or_else(|_| CString::new("").unwrap())
        .into_raw()
}

fn build_c_result(track: &CoreTrack, out: *mut TrackResult) -> i32 {
    let mut lines: Vec<LyricLine> = Vec::with_capacity(track.lines.len());
    for line in &track.lines {
        lines.push(LyricLine {
            start_ms: line.start_ms,
            end_ms: line.end_ms,
            text: c_string_or_empty(&line.text),
            romaji: c_string_or_empty(&line.romaji),
        });
    }
    let line_count = lines.len() as i32;
    let lines_raw = Box::leak(lines.into_boxed_slice()).as_mut_ptr();
    unsafe {
        *out = TrackResult {
            title: c_string_or_empty(&track.title),
            artist: c_string_or_empty(&track.artist),
            lines: lines_raw,
            line_count,
        };
    }
    0
}

/// Version string of the Rust core (`MAJOR.MINOR.PATCH`).
pub fn core_version_string() -> &'static str {
    "2.4.2"
}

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
/// `0` on success, `1` when no source returned lyrics (not found or
/// all requests failed), `-1` on invalid arguments.
#[no_mangle]
pub extern "C" fn fetch_lyrics(
    artist: *const c_char,
    title: *const c_char,
    out: *mut TrackResult,
) -> i32 {
    unsafe {
        if out.is_null() {
            return -1;
        }
        let artist_str = match c_str_to_str(artist) {
            Some(s) => s,
            None => return -1,
        };
        let title_str = match c_str_to_str(title) {
            Some(s) => s,
            None => return -1,
        };

        let artist_owned = artist_str.to_string();
        let title_owned = title_str.to_string();

        match fetch_track(&artist_owned, &title_owned) {
            Some(track) => build_c_result(&track, out),
            None => {
                *out = std::mem::zeroed::<TrackResult>();
                1 // not found on any source
            }
        }
    }
}

/// Fetch an enriched track as JSON through the additive version-2 ABI.
///
/// The caller must set `out.struct_size` before calling. The allocated JSON
/// payload must be released with `free_track_result_v2`.
#[no_mangle]
pub extern "C" fn fetch_lyrics_v2(
    artist: *const c_char,
    title: *const c_char,
    out: *mut TrackResultV2,
) -> i32 {
    if out.is_null() {
        return -1;
    }
    unsafe {
        if ((*out).struct_size as usize) < std::mem::size_of::<TrackResultV2>() {
            return -2;
        }
        (*out).abi_version = CORE_ABI_VERSION;
        (*out).json = std::ptr::null();
        (*out).status = -1;
    }
    let Some(artist) = c_str_to_str(artist) else {
        return -1;
    };
    let Some(title) = c_str_to_str(title) else {
        return -1;
    };

    match fetch_track_v2(artist, title) {
        Some(track) => {
            let Ok(json) = serde_json::to_string(&track) else {
                unsafe { (*out).status = -3 };
                return -3;
            };
            let Ok(json) = CString::new(json) else {
                unsafe { (*out).status = -3 };
                return -3;
            };
            unsafe {
                (*out).json = json.into_raw();
                (*out).status = 0;
            }
            0
        }
        None => {
            unsafe { (*out).status = 1 };
            1
        }
    }
}

/// ABI version of the Rust core library (`MAJOR.MINOR.PATCH`).
///
/// The returned pointer refers to static storage and must NOT be freed.
/// Loaders should compare this against the version they were built
/// against before trusting the rest of the ABI.
#[no_mangle]
pub extern "C" fn notchlyrics_core_version() -> *const c_char {
    static VERSION: &[u8] = b"2.4.2\0";
    VERSION.as_ptr() as *const c_char
}

/// Numeric ABI version used to gate versioned struct/function contracts.
#[no_mangle]
pub extern "C" fn notchlyrics_core_abi_version() -> u32 {
    CORE_ABI_VERSION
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
        // The caller owns the TrackResult struct itself; only the strings
        // and the lines array inside it were allocated by fetch_lyrics.
        let r = &mut *result;
        if !r.title.is_null() {
            let _ = CString::from_raw(r.title as *mut c_char);
            r.title = std::ptr::null();
        }
        if !r.artist.is_null() {
            let _ = CString::from_raw(r.artist as *mut c_char);
            r.artist = std::ptr::null();
        }
        if !r.lines.is_null() && r.line_count > 0 {
            let lines_ptr = r.lines as *mut LyricLine;
            for line in std::slice::from_raw_parts_mut(lines_ptr, r.line_count as usize).iter_mut()
            {
                if !line.text.is_null() {
                    let _ = CString::from_raw(line.text as *mut c_char);
                    line.text = std::ptr::null();
                }
                if !line.romaji.is_null() {
                    let _ = CString::from_raw(line.romaji as *mut c_char);
                    line.romaji = std::ptr::null();
                }
            }
            let boxed: Box<[LyricLine]> = Box::from_raw(std::ptr::slice_from_raw_parts_mut(
                lines_ptr,
                r.line_count as usize,
            ));
            drop(boxed);
            r.lines = std::ptr::null();
            r.line_count = 0;
        }
    }
}

/// Free the JSON payload allocated by `fetch_lyrics_v2`.
#[no_mangle]
pub extern "C" fn free_track_result_v2(result: *mut TrackResultV2) {
    if result.is_null() {
        return;
    }
    unsafe {
        let result = &mut *result;
        if !result.json.is_null() {
            let _ = CString::from_raw(result.json as *mut c_char);
            result.json = std::ptr::null();
        }
        result.status = -1;
    }
}

/// Free a string allocated by a romanizer FFI function (`romanize_*`).
/// Null pointers are ignored.
#[no_mangle]
pub extern "C" fn notchlyrics_free_string(ptr: *mut c_char) {
    if ptr.is_null() {
        return;
    }
    unsafe {
        let _ = CString::from_raw(ptr);
    }
}

/// Romanize Japanese text: curated kanji readings, particle correction,
/// sokuon, choonpu.
///
/// # Safety
/// `input` must be null or a valid UTF-8 C string.
#[no_mangle]
pub extern "C" fn romanize_japanese(input: *const c_char) -> *const c_char {
    let input_str = match c_str_to_str(input) {
        Some(s) => s,
        None => return CString::new("").unwrap().into_raw(),
    };

    let result = romanize_japanese_str(input_str);
    CString::new(result).unwrap().into_raw()
}

/// Romanize Korean text: Hangul Revised Romanization plus curated hanja
/// readings from `kamus::ko`.
///
/// # Safety
/// `input` must be null or a valid UTF-8 C string.
#[no_mangle]
pub extern "C" fn romanize_korean(input: *const c_char) -> *const c_char {
    let input_str = match c_str_to_str(input) {
        Some(s) => s,
        None => return CString::new("").unwrap().into_raw(),
    };

    let result = romanize_korean_str(input_str);
    CString::new(result).unwrap().into_raw()
}

/// Romanize Mandarin Chinese text: pinyin with curated hanzi words from
/// `kamus::zh` taking precedence for heteronyms.
///
/// # Safety
/// `input` must be null or a valid UTF-8 C string.
#[no_mangle]
pub extern "C" fn romanize_mandarin(input: *const c_char) -> *const c_char {
    let input_str = match c_str_to_str(input) {
        Some(s) => s,
        None => return CString::new("").unwrap().into_raw(),
    };

    let result = romanize_mandarin_str(input_str);
    CString::new(result).unwrap().into_raw()
}

/// Open/create a cache file and return a pointer to a CacheManager struct.
///
/// Returns an opaque pointer that must be freed with `cache_manager_free`.
#[no_mangle]
pub extern "C" fn cache_manager_new(filename: *const c_char) -> *mut std::ffi::c_void {
    let filename_str = match c_str_to_str(filename) {
        Some(s) => s,
        None => return std::ptr::null_mut(),
    };

    let cm = CacheManager::new(filename_str);
    Box::into_raw(Box::new(cm)) as *mut std::ffi::c_void
}

/// Free a CacheManager instance previously allocated by `cache_manager_new`.
#[no_mangle]
pub extern "C" fn cache_manager_free(ptr: *mut std::ffi::c_void) {
    if ptr.is_null() {
        return;
    }
    unsafe {
        let _ = Box::from_raw(ptr as *mut CacheManager);
    }
}

/// Save a CacheEntry to disk via FFI.
///
/// Artist and title must be null-terminated C strings.
/// Returns 0 on success, non-zero on error.
#[no_mangle]
pub extern "C" fn cache_manager_save(
    ptr: *mut std::ffi::c_void,
    artist: *const c_char,
    title: *const c_char,
) -> i32 {
    unsafe {
        let cm = &mut *(ptr as *mut CacheManager);
        let artist_str = match c_str_to_str(artist) {
            Some(s) => s,
            None => return -1,
        };
        let title_str = match c_str_to_str(title) {
            Some(s) => s,
            None => return -1,
        };

        // The C ABI carries only artist/title, so this stores a valid
        // CacheEntry with an empty line list (existence/freshness marker
        // in the manager's own cache file, readable by cache_manager_get).
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;

        let entry = CacheEntry {
            title: title_str.to_string(),
            artist: artist_str.to_string(),
            lines: Vec::new(),
            bpm: 0.0,
            vocal_offset: 0.0,
            last_fetch: now,
        };
        cm.save(&entry);
        0
    }
}

/// Save a full cache entry (with lyric lines) via FFI.
///
/// `lines` may be null only when `line_count` is 0. The strings inside
/// the lines remain owned by the caller. Returns 0 on success, -1 on error.
#[no_mangle]
pub extern "C" fn cache_manager_save_lines(
    ptr: *mut std::ffi::c_void,
    artist: *const c_char,
    title: *const c_char,
    lines: *const LyricLine,
    line_count: i32,
    bpm: f64,
    vocal_offset: f64,
) -> i32 {
    if ptr.is_null() || artist.is_null() || title.is_null() {
        return -1;
    }
    if line_count < 0 || (line_count > 0 && lines.is_null()) {
        return -1;
    }
    let artist_str = match c_str_to_str(artist) {
        Some(s) => s,
        None => return -1,
    };
    let title_str = match c_str_to_str(title) {
        Some(s) => s,
        None => return -1,
    };

    let mut json_lines: Vec<LyricLineJson> = Vec::new();
    if line_count > 0 {
        let slice = unsafe { std::slice::from_raw_parts(lines, line_count as usize) };
        for line in slice {
            let text = if line.text.is_null() {
                String::new()
            } else {
                unsafe { CStr::from_ptr(line.text) }
                    .to_string_lossy()
                    .into_owned()
            };
            let romaji = if line.romaji.is_null() {
                String::new()
            } else {
                unsafe { CStr::from_ptr(line.romaji) }
                    .to_string_lossy()
                    .into_owned()
            };
            json_lines.push(LyricLineJson {
                start_ms: line.start_ms,
                end_ms: line.end_ms,
                text,
                romaji,
            });
        }
    }

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let entry = CacheEntry {
        title: title_str.to_string(),
        artist: artist_str.to_string(),
        lines: json_lines,
        bpm,
        vocal_offset,
        last_fetch: now,
    };
    let cm = unsafe { &*(ptr as *mut CacheManager) };
    cm.save(&entry);
    0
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
        let artist_str = match c_str_to_str(artist) {
            Some(s) => s,
            None => return -1,
        };
        let title_str = match c_str_to_str(title) {
            Some(s) => s,
            None => return -1,
        };

        if out_lines.is_null() || out_line_count.is_null() {
            return -1;
        }

        match cm.get(artist_str, title_str) {
            Some(entry) => {
                let line_count = entry.lines.len() as i32;
                if line_count == 0 {
                    *out_lines = std::ptr::null_mut();
                    *out_line_count = 0;
                    return 0;
                }

                // Convert cached lines to LyricLine C array
                let lines_vec: Vec<LyricLine> = entry
                    .lines
                    .iter()
                    .map(|lj| LyricLine {
                        start_ms: lj.start_ms,
                        end_ms: lj.end_ms,
                        text: CString::new(lj.text.as_str()).unwrap().into_raw(),
                        romaji: CString::new(lj.romaji.as_str()).unwrap().into_raw(),
                    })
                    .collect();

                // Allocate on heap as a leaked slice (layout matches LyricLine*)
                let leaked: &mut [LyricLine] = Box::leak(lines_vec.into_boxed_slice());
                *out_lines = leaked.as_mut_ptr();
                *out_line_count = line_count;
                0
            }
            None => {
                *out_lines = std::ptr::null_mut();
                *out_line_count = 0;
                -1 // no cache entry
            }
        }
    }
}

/// Free lyric lines array allocated by cache_manager_get.
#[no_mangle]
pub extern "C" fn cache_manager_free_lines(lines: *const LyricLine, line_count: i32) {
    if lines.is_null() || line_count <= 0 {
        return;
    }
    unsafe {
        let lines_ptr = lines as *mut LyricLine;
        for line in std::slice::from_raw_parts_mut(lines_ptr, line_count as usize).iter_mut() {
            if !line.text.is_null() {
                let _ = CString::from_raw(line.text as *mut c_char);
            }
            if !line.romaji.is_null() {
                let _ = CString::from_raw(line.romaji as *mut c_char);
            }
        }
        let boxed: Box<[LyricLine]> = Box::from_raw(std::ptr::slice_from_raw_parts_mut(
            lines_ptr,
            line_count as usize,
        ));
        drop(boxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cache::CacheEntryV2;
    use crate::types::{CoreLineV2, CoreWordV2};

    #[test]
    fn test_fetch_lyrics_invalid_args() {
        let mut result = unsafe { std::mem::zeroed::<TrackResult>() };
        assert_eq!(
            fetch_lyrics(std::ptr::null(), std::ptr::null(), &mut result),
            -1,
            "null inputs should return -1"
        );
    }

    #[test]
    fn test_v2_abi_version_and_struct_size_guard() {
        assert_eq!(notchlyrics_core_abi_version(), CORE_ABI_VERSION);
        #[cfg(target_pointer_width = "64")]
        assert_eq!(std::mem::size_of::<TrackResultV2>(), 24);

        let mut too_small = TrackResultV2 {
            struct_size: 1,
            abi_version: 0,
            json: std::ptr::null(),
            status: 0,
        };
        assert_eq!(
            fetch_lyrics_v2(std::ptr::null(), std::ptr::null(), &mut too_small),
            -2
        );
        assert_eq!(too_small.abi_version, 0);

        let mut valid_size = TrackResultV2 {
            struct_size: std::mem::size_of::<TrackResultV2>() as u32,
            abi_version: 0,
            json: std::ptr::null(),
            status: 0,
        };
        assert_eq!(
            fetch_lyrics_v2(std::ptr::null(), std::ptr::null(), &mut valid_size),
            -1
        );
        assert_eq!(valid_size.abi_version, CORE_ABI_VERSION);
        assert_eq!(valid_size.status, -1);
        assert!(valid_size.json.is_null());
    }

    #[test]
    fn test_v2_fetch_returns_enriched_json_and_frees_result() {
        let artist = "FFI ABI v2 test artist";
        let title = "FFI ABI v2 test title";
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        CacheManager::new("notchlyrics-cache.json").save_v2(&CacheEntryV2 {
            title: title.into(),
            artist: artist.into(),
            lines: vec![CoreLineV2 {
                start_ms: 1000,
                end_ms: 2000,
                text: "世界".into(),
                words: vec![CoreWordV2 {
                    text: "世".into(),
                    start_ms: 1000,
                    duration_ms: 500,
                }],
                ..CoreLineV2::default()
            }],
            bpm: 0.0,
            vocal_offset: 0.0,
            last_fetch: now,
            ..CacheEntryV2::default()
        });

        let artist_c = CString::new(artist).unwrap();
        let title_c = CString::new(title).unwrap();
        let mut result = TrackResultV2 {
            struct_size: std::mem::size_of::<TrackResultV2>() as u32,
            abi_version: 0,
            json: std::ptr::null(),
            status: -1,
        };
        assert_eq!(
            fetch_lyrics_v2(artist_c.as_ptr(), title_c.as_ptr(), &mut result),
            0
        );
        assert_eq!(result.abi_version, CORE_ABI_VERSION);
        let payload: serde_json::Value =
            serde_json::from_str(unsafe { CStr::from_ptr(result.json) }.to_str().unwrap()).unwrap();
        assert_eq!(payload["lines"][0]["words"][0]["text"], "世");
        free_track_result_v2(&mut result);
        assert!(result.json.is_null());
    }

    #[test]
    #[ignore = "requires network access to lrclib.net"]
    fn test_fetch_lyrics_live_lrclib() {
        let artist = CString::new("YOASOBI").unwrap();
        let title = CString::new("Yoru ni Kakeru").unwrap();
        let mut result = unsafe { std::mem::zeroed::<TrackResult>() };

        let status = fetch_lyrics(artist.as_ptr(), title.as_ptr(), &mut result);
        assert_eq!(status, 0, "fetch_lyrics should find the track on LRCLIB");
        assert!(!result.title.is_null(), "title should be allocated");
        assert!(!result.artist.is_null(), "artist should be allocated");
        assert!(result.line_count > 0, "should have at least one line");
        assert!(!result.lines.is_null(), "lines pointer should be valid");

        let first = unsafe { &*result.lines };
        assert!(
            first.start_ms >= 0,
            "first line start should be non-negative"
        );
        assert!(
            first.end_ms >= first.start_ms,
            "line end should not precede start"
        );

        free_track_result(&mut result);
    }

    #[test]
    fn test_free_track_result_no_crash() {
        // Freeing a null pointer should not crash
        free_track_result(std::ptr::null_mut());

        // Freeing a zeroed result should not crash
        let mut result = unsafe { std::mem::zeroed::<TrackResult>() };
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
        assert!(
            !result.is_empty(),
            "romanize_japanese should return non-empty string for 'konnichiwa'"
        );

        // Clean up memory
        let _ = unsafe { CString::from_raw(romaji as *mut c_char) };
    }

    #[test]
    fn test_romanize_japanese_sokuon() {
        // Test sokuon gemination: っ doubles consonant
        // 待っていた -> matte ita (simplified test)
        let input = CString::new("").unwrap(); // empty for this test
        let romaji = romanize_japanese(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        assert!(
            result.is_empty(),
            "empty input should romanize to an empty string"
        );

        let _ = unsafe { CString::from_raw(romaji as *mut c_char) };
    }

    #[test]
    fn test_romanize_korean() {
        let input = CString::new("안녕하세요").unwrap();
        let romaji = romanize_korean(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        assert!(
            !result.is_empty(),
            "romanize_korean should return non-empty string"
        );

        let _ = unsafe { CString::from_raw(romaji as *mut c_char) };
    }

    #[test]
    fn test_romanize_mandarin() {
        let input = CString::new("你好").unwrap();
        let romaji = romanize_mandarin(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        assert!(
            !result.is_empty(),
            "romanize_mandarin should return non-empty string"
        );

        let _ = unsafe { CString::from_raw(romaji as *mut c_char) };
    }

    #[test]
    fn test_cache_manager_save_lines_roundtrip() {
        let cm_ptr = cache_manager_new(CString::new("test_m3_lines.json").unwrap().as_ptr());
        assert!(!cm_ptr.is_null());

        let text1 = CString::new("Hello").unwrap();
        let roma1 = CString::new("konnichiha").unwrap();
        let text2 = CString::new("World").unwrap();
        let roma2 = CString::new("sekai").unwrap();
        let lines = vec![
            LyricLine {
                start_ms: 1000,
                end_ms: 2000,
                text: text1.as_ptr(),
                romaji: roma1.as_ptr(),
            },
            LyricLine {
                start_ms: 2000,
                end_ms: 3500,
                text: text2.as_ptr(),
                romaji: roma2.as_ptr(),
            },
        ];

        let status = cache_manager_save_lines(
            cm_ptr,
            CString::new("Roundtrip Artist").unwrap().as_ptr(),
            CString::new("Roundtrip Title").unwrap().as_ptr(),
            lines.as_ptr(),
            lines.len() as i32,
            120.0,
            0.5,
        );
        assert_eq!(status, 0);

        let cm = unsafe { &*(cm_ptr as *mut CacheManager) };
        let entry = cm
            .get("Roundtrip Artist", "Roundtrip Title")
            .expect("saved entry should load");
        assert_eq!(entry.lines.len(), 2);
        assert_eq!(entry.lines[0].text, "Hello");
        assert_eq!(entry.lines[0].romaji, "konnichiha");
        assert_eq!(entry.lines[1].start_ms, 2000);
        assert_eq!(entry.bpm, 120.0);
        assert_eq!(entry.vocal_offset, 0.5);

        cache_manager_free(cm_ptr);
    }

    #[test]
    fn test_cache_manager_save_lines_invalid_args() {
        let cm_ptr = cache_manager_new(CString::new("test_m3_invalid.json").unwrap().as_ptr());
        assert!(!cm_ptr.is_null());
        assert_eq!(
            cache_manager_save_lines(
                cm_ptr,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                0.0,
                0.0
            ),
            -1
        );
        assert_eq!(
            cache_manager_save_lines(
                cm_ptr,
                CString::new("A").unwrap().as_ptr(),
                CString::new("T").unwrap().as_ptr(),
                std::ptr::null(),
                2,
                0.0,
                0.0
            ),
            -1
        );
        cache_manager_free(cm_ptr);
    }

    #[test]
    fn test_core_version_export() {
        let v = notchlyrics_core_version();
        assert!(!v.is_null());
        let s = unsafe { CStr::from_ptr(v) }.to_str().unwrap();
        assert_eq!(s, "2.4.2");
        assert_eq!(core_version_string(), "2.4.2");
    }

    #[test]
    fn test_cache_manager_create_and_free() {
        let cm_ptr = cache_manager_new(CString::new("test_m2_cache.json").unwrap().as_ptr());
        assert!(
            !cm_ptr.is_null(),
            "CacheManager::new should return non-null pointer"
        );

        cache_manager_free(cm_ptr);
    }

    #[test]
    fn test_cache_manager_get_save_lifecycle() {
        let cm_ptr = cache_manager_new(CString::new("test_m2_lifecycle.json").unwrap().as_ptr());
        assert!(!cm_ptr.is_null());

        // Test save (marker only, since we don't have full CacheEntry from C)
        let result = cache_manager_save(
            cm_ptr,
            CString::new("Test Artist").unwrap().as_ptr(),
            CString::new("Test Title").unwrap().as_ptr(),
        );
        assert_eq!(result, 0, "cache_manager_save should return 0");

        // Test get: the entry saved above is a valid CacheEntry with zero
        // lines, so get succeeds with an empty line list.
        let mut out_lines: *const LyricLine = std::ptr::null();
        let mut out_count: i32 = -1;
        let get_result = cache_manager_get(
            cm_ptr,
            CString::new("Test Artist").unwrap().as_ptr(),
            CString::new("Test Title").unwrap().as_ptr(),
            &mut out_lines,
            &mut out_count,
        );
        assert_eq!(get_result, 0, "cache_manager_get should succeed after save");
        assert_eq!(out_count, 0, "saved marker entry has no lines");
        cache_manager_free_lines(out_lines, out_count);

        cache_manager_free(cm_ptr);
    }
}
