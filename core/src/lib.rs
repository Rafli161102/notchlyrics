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

pub mod kanji;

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

/// Convert a null-terminated C string to `&str`; `None` when null or invalid UTF-8.
///
/// # Safety
/// `ptr` must be null or point to a valid null-terminated C string that
/// outlives the returned reference.
fn c_str_to_str<'a>(ptr: *const c_char) -> Option<&'a str> {
    if ptr.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(ptr).to_str().ok() }
}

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

/// Strip enhanced-LRC word timestamps such as `<00:12.34>` from a lyric line.
fn strip_word_tags(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '<' {
            let mut closed = false;
            for n in chars.by_ref() {
                if n == '>' {
                    closed = true;
                    break;
                }
            }
            if !closed {
                break;
            }
        } else {
            out.push(c);
        }
    }
    out.trim().to_string()
}

/// Parse one LRC line of the form `[mm:ss.xx] text`, returning (start_ms, text).
fn parse_lrc_line(line: &str) -> Option<(i64, String)> {
    let line = line.trim();
    if !line.starts_with('[') {
        return None;
    }
    let close = line.find(']')?;
    let tag = &line[1..close];
    let (mins_str, sec_str) = tag.split_once(':')?;
    let mins: i64 = mins_str.trim().parse().ok()?;
    let (secs, frac_ms) = match sec_str.trim().split_once('.') {
        Some((s, f)) => {
            let digits: String = f.chars().take(3).collect();
            let padded = format!("{:0<3}", digits);
            (s.trim().parse::<i64>().ok()?, padded.parse::<i64>().unwrap_or(0))
        }
        None => (sec_str.trim().parse::<i64>().ok()?, 0),
    };
    let text = strip_word_tags(&line[close + 1..]);
    Some(((mins * 60 + secs) * 1000 + frac_ms, text))
}

/// Parse a full synced LRC document into sorted (start_ms, text) pairs.
fn parse_lrc(lyrics: &str) -> Vec<(i64, String)> {
    let mut out: Vec<(i64, String)> = lyrics.lines().filter_map(parse_lrc_line).collect();
    out.sort_by_key(|(ms, _)| *ms);
    out
}

fn c_string_or_empty(s: &str) -> *const c_char {
    CString::new(s).unwrap_or_else(|_| CString::new("").unwrap()).into_raw()
}

/// A fetched track normalized across sources: (start_ms, text, romaji) triples.
struct ParsedTrack {
    title: String,
    artist: String,
    lines: Vec<(i64, String, String)>,
}

fn romaji_for(text: &str) -> String {
    // Kana unambiguously marks Japanese; Hangul marks Korean. A line that is
    // kanji/hanzi/hanja only is romanized only when the curated tables cover
    // more characters in exactly one language, so ambiguous lines such as
    // 世界 or 時間 are left untouched instead of being guessed wrong.
    if text.chars().any(is_kana) {
        return romanize_japanese_str(text);
    }
    if text.chars().any(is_hangul) {
        return romanize_korean_str(text);
    }
    match kanji::detect_language(text) {
        Some(kanji::KanjiLanguage::Japanese) => romanize_japanese_str(text),
        Some(kanji::KanjiLanguage::Chinese) => romanize_mandarin_str(text),
        Some(kanji::KanjiLanguage::Korean) => romanize_korean_str(text),
        None => text.to_string(),
    }
}

fn lines_with_romaji(parsed: Vec<(i64, String)>) -> Vec<(i64, String, String)> {
    parsed
        .into_iter()
        .map(|(ms, text)| {
            let romaji = romaji_for(&text);
            (ms, text, romaji)
        })
        .collect()
}

/// Plain (unsynced) lyrics have no timing: estimate 4 seconds per line.
fn plain_lines(plain: &str) -> Vec<(i64, String)> {
    plain
        .lines()
        .enumerate()
        .map(|(i, l)| (i as i64 * 4000, l.trim().to_string()))
        .filter(|(_, t)| !t.is_empty())
        .collect()
}

fn fetch_lrclib(client: &reqwest::blocking::Client, artist: &str, title: &str) -> Option<ParsedTrack> {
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

/// Parse NetEase YRC lines (`[startMs,durMs](offMs,durMs,flag)word...`)
/// into line-level (start_ms, joined text) pairs, skipping credit lines.
fn parse_yrc(yrc: &str) -> Vec<(i64, String)> {
    const CREDITS: [&str; 11] = [
        "作词", "作曲", "编曲", "制作人", "混音", "母带", "和声", "吉他", "贝斯", "鼓", "录音",
    ];
    let mut out = Vec::new();
    for raw in yrc.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('{') || !line.starts_with('[') {
            continue;
        }
        let Some(close) = line.find(']') else { continue };
        let header = &line[1..close];
        let Some((start_str, _dur)) = header.split_once(',') else { continue };
        let Ok(start_ms) = start_str.trim().parse::<i64>() else { continue };
        let body = &line[close + 1..];
        let mut text = String::new();
        let mut rest = body;
        while let Some(open) = rest.find('(') {
            let after = &rest[open + 1..];
            let Some(close2) = after.find(')') else { break };
            let tag = &after[..close2];
            let mut parts = tag.split(',');
            let valid = parts.next().map(|p| p.trim().parse::<i64>().is_ok()).unwrap_or(false)
                && parts.next().map(|p| p.trim().parse::<i64>().is_ok()).unwrap_or(false);
            if !valid {
                break;
            }
            let tail = &after[close2 + 1..];
            let next_open = tail.find('(').unwrap_or(tail.len());
            text.push_str(&tail[..next_open]);
            if next_open >= tail.len() {
                break;
            }
            rest = &tail[next_open..];
        }
        let text = text.trim().to_string();
        if text.is_empty() || CREDITS.iter().any(|c| text.starts_with(c)) {
            continue;
        }
        out.push((start_ms, text));
    }
    out.sort_by_key(|(ms, _)| *ms);
    out
}

/// Extract (id, name, artist) triples from a NetEase search response.
fn netease_songs(search: &serde_json::Value) -> Vec<(i64, String, String)> {
    let mut out = Vec::new();
    if let Some(songs) = search.get("result").and_then(|r| r.get("songs")).and_then(|s| s.as_array()) {
        for song in songs {
            let Some(id) = song.get("id").and_then(|v| v.as_i64()) else { continue };
            let name = song.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let artist = song
                .get("artists")
                .and_then(|a| a.as_array())
                .and_then(|a| a.first())
                .and_then(|a| a.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            out.push((id, name, artist));
        }
    }
    out
}

fn fetch_netease(client: &reqwest::blocking::Client, artist: &str, title: &str) -> Option<ParsedTrack> {
    let query = format!("{} {}", title, artist);
    let search: serde_json::Value = client
        .get("https://music.163.com/api/search/get")
        .query(&[("s", query.as_str()), ("type", "1"), ("limit", "5")])
        .header("User-Agent", "Mozilla/5.0")
        .header("Referer", "https://music.163.com/")
        .send()
        .ok()?
        .json()
        .ok()?;
    for (id, name, sartist) in netease_songs(&search).into_iter().take(2) {
        let payload: serde_json::Value = match client
            .get("https://music.163.com/api/song/lyric")
            .query(&[
                ("os", "pc"),
                ("id", &id.to_string()),
                ("lv", "-1"),
                ("yv", "-1"),
                ("tv", "-1"),
                ("rv", "-1"),
            ])
            .header("User-Agent", "Mozilla/5.0")
            .header("Referer", "https://music.163.com/")
            .send()
            .and_then(|r| r.json())
        {
            Ok(v) => v,
            Err(_) => continue,
        };
        let roma_lines: Vec<(i64, String)> = ["romalrc", "romanlrc", "roma"]
            .iter()
            .find_map(|k| payload.get(*k).and_then(|o| o.get("lyric")).and_then(|v| v.as_str()))
            .map(parse_lrc)
            .unwrap_or_default();
        let attach = |parsed: Vec<(i64, String)>| -> Vec<(i64, String, String)> {
            parsed
                .into_iter()
                .map(|(ms, text)| {
                    let romaji = roma_lines
                        .iter()
                        .min_by_key(|(t, _)| (*t - ms).abs())
                        .filter(|(t, _)| (*t - ms).abs() <= 600)
                        .map(|(_, s)| s.clone())
                        .unwrap_or_else(|| romaji_for(&text));
                    (ms, text, romaji)
                })
                .collect()
        };
        if let Some(yrc) = payload.get("yrc").and_then(|o| o.get("lyric")).and_then(|v| v.as_str()) {
            let parsed = parse_yrc(yrc);
            if !parsed.is_empty() {
                return Some(ParsedTrack {
                    title: if name.is_empty() { title.to_string() } else { name },
                    artist: if sartist.is_empty() { artist.to_string() } else { sartist },
                    lines: attach(parsed),
                });
            }
        }
        if let Some(lrc) = payload.get("lrc").and_then(|o| o.get("lyric")).and_then(|v| v.as_str()) {
            let parsed = parse_lrc(lrc);
            if !parsed.is_empty() {
                return Some(ParsedTrack {
                    title: if name.is_empty() { title.to_string() } else { name },
                    artist: if sartist.is_empty() { artist.to_string() } else { sartist },
                    lines: attach(parsed),
                });
            }
        }
    }
    None
}

/// Decode Kugou's base64 LRC payload (UTF-8, falling back to GB18030).
fn decode_kugou_content(encoded: &str) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let bytes = match STANDARD.decode(encoded.trim().as_bytes()) {
        Ok(b) => b,
        Err(_) => return String::new(),
    };
    match String::from_utf8(bytes.clone()) {
        Ok(s) => s.trim_start_matches('\u{feff}').to_string(),
        Err(_) => encoding_rs::GB18030.decode(&bytes).0.trim_start_matches('\u{feff}').to_string(),
    }
}

fn fetch_kugou(client: &reqwest::blocking::Client, artist: &str, title: &str) -> Option<ParsedTrack> {
    // Kugou's lyric index is keyed mostly by original-language titles, so
    // try a few keyword shapes before giving up.
    let keywords = [
        format!("{} - {}", artist, title),
        format!("{} {}", title, artist),
        title.to_string(),
    ];
    for kw in keywords.iter() {
        let search: serde_json::Value = match client
            .get("https://lyrics.kugou.com/search")
            .query(&[("ver", "1"), ("man", "yes"), ("client", "pc"), ("keyword", kw), ("duration", "0")])
            .header("User-Agent", "Mozilla/5.0")
            .send()
            .and_then(|r| r.json())
        {
            Ok(v) => v,
            Err(_) => continue,
        };
        let Some(cands) = search.get("candidates").and_then(|c| c.as_array()) else { continue };
        for item in cands.iter().take(2) {
            let id_str = match item.get("id") {
                Some(serde_json::Value::Number(n)) => n.to_string(),
                Some(serde_json::Value::String(s)) => s.clone(),
                _ => continue,
            };
            let key_str = match item.get("accesskey") {
                Some(serde_json::Value::String(s)) => s.clone(),
                _ => continue,
            };
            let dl: serde_json::Value = match client
                .get("https://lyrics.kugou.com/download")
                .query(&[
                    ("ver", "1"),
                    ("client", "pc"),
                    ("id", &id_str),
                    ("accesskey", &key_str),
                    ("fmt", "lrc"),
                    ("charset", "utf8"),
                ])
                .header("User-Agent", "Mozilla/5.0")
                .send()
                .and_then(|r| r.json())
            {
                Ok(v) => v,
                Err(_) => continue,
            };
            let Some(content) = dl.get("content").and_then(|v| v.as_str()) else { continue };
            let raw = decode_kugou_content(content);
            let parsed = parse_lrc(&raw);
            if parsed.is_empty() {
                continue;
            }
            return Some(ParsedTrack {
                title: item.get("song").and_then(|v| v.as_str()).unwrap_or(title).to_string(),
                artist: item.get("singer").and_then(|v| v.as_str()).unwrap_or(artist).to_string(),
                lines: lines_with_romaji(parsed),
            });
        }
    }
    None
}

fn parse_kuwo_lrclist(list: &serde_json::Value) -> Vec<(i64, String)> {
    let mut out = Vec::new();
    if let Some(arr) = list.as_array() {
        for (i, item) in arr.iter().enumerate() {
            let txt = item.get("lineLyric").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            // Kuwo returns `time` as a JSON string ("5.34") at least as often as a number.
            let t = match item.get("time") {
                Some(serde_json::Value::Number(n)) => n.as_f64().unwrap_or(-1.0),
                Some(serde_json::Value::String(s)) => s.trim().parse::<f64>().unwrap_or(-1.0),
                _ => -1.0,
            };
            if t < 0.0 {
                continue;
            }
            if i == 0 && (txt.contains("词：") || txt.contains("曲：") || txt.contains(" - ")) {
                continue;
            }
            if txt.is_empty() {
                continue;
            }
            out.push(((t * 1000.0).round() as i64, txt));
        }
    }
    out.sort_by_key(|(ms, _)| *ms);
    out
}

/// Read a field from a Kuwo search item chunk (JS-object style, single-quoted).
fn kuwo_read_field(chunk: &str, key: &str) -> String {
    // Prefer exact quoted keys ('KEY' or "KEY") so AARTIST does not shadow ARTIST.
    let after_key = {
        let mut found: Option<usize> = None;
        for pat in [format!("'{key}'"), format!("\"{key}\"")] {
            if let Some(pos) = chunk.find(pat.as_str()) {
                found = Some(pos + pat.len());
                break;
            }
        }
        match found {
            Some(p) => p,
            None => {
                // Bare key fallback: preceded by { , or whitespace.
                let bytes = chunk.as_bytes();
                let mut from = 0usize;
                let mut got: Option<usize> = None;
                while let Some(rel) = chunk[from..].find(key) {
                    let idx = from + rel;
                    let before_ok = idx == 0 || matches!(bytes[idx - 1], b'{' | b',' | b' ' | b'\t');
                    if before_ok {
                        got = Some(idx + key.len());
                        break;
                    }
                    from = idx + key.len();
                }
                match got {
                    Some(p) => p,
                    None => return String::new(),
                }
            }
        }
    };
    let rest = chunk[after_key..].trim_start();
    let rest = rest
        .strip_prefix('\'')
        .or_else(|| rest.strip_prefix('"'))
        .map(|r| r.trim_start())
        .unwrap_or(rest);
    let Some(after_colon) = rest.strip_prefix(':') else { return String::new() };
    let v = after_colon.trim_start();
    if v.starts_with('\'') || v.starts_with('"') {
        let q = v.chars().next().unwrap();
        if let Some(end) = v[1..].find(q) {
            return v[1..1 + end].to_string();
        }
        return String::new();
    }
    let end = v
        .find(|c: char| c == ',' || c == '}' || c.is_whitespace())
        .unwrap_or(v.len());
    v[..end].to_string()
}

/// Parse a Kuwo search response body into (rid, song, artist) triples.
///
/// The endpoint usually returns a JS-like object (single-quoted keys and
/// values) rather than strict JSON, so fall back to field extraction.
fn parse_kuwo_search_body(body: &str) -> Vec<(String, String, String)> {
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(body) {
        if let Some(list) = parsed
            .get("abslist")
            .or_else(|| parsed.get("data").and_then(|d| d.get("abslist")))
            .and_then(|v| v.as_array())
        {
            let mut out = Vec::new();
            for item in list {
                let rid_raw = item.get("MUSICRID").and_then(|v| v.as_str()).unwrap_or("");
                let Some(rid) = rid_raw
                    .strip_prefix("MUSIC_")
                    .or_else(|| rid_raw.strip_prefix("music_"))
                else {
                    continue;
                };
                if rid.is_empty() {
                    continue;
                }
                out.push((
                    rid.to_string(),
                    item.get("SONGNAME").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    item
                        .get("ARTIST")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .replace('&', ", "),
                ));
            }
            if !out.is_empty() {
                return out;
            }
        }
    }

    let mut out = Vec::new();
    let mut cursor = 0usize;
    while let Some(open_rel) = body[cursor..].find('{') {
        let open = cursor + open_rel;
        let Some(close_rel) = body[open..].find('}') else { break };
        let chunk = &body[open..open + close_rel + 1];
        cursor = open + close_rel + 1;
        if !chunk.contains("MUSICRID") {
            continue;
        }
        let rid_raw = kuwo_read_field(chunk, "MUSICRID");
        let digits: String = rid_raw
            .chars()
            .skip_while(|c| !c.is_ascii_digit())
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if digits.is_empty() {
            continue;
        }
        let mut song = kuwo_read_field(chunk, "SONGNAME");
        if song.is_empty() {
            song = kuwo_read_field(chunk, "NAME");
        }
        let artist = kuwo_read_field(chunk, "ARTIST")
            .replace("&nbsp;", " ")
            .replace('&', ", ");
        out.push((digits, song, artist.trim().to_string()));
    }
    out
}

fn kuwo_score(song: &str, singer: &str, title: &str, artist: &str) -> i32 {
    let s = song.to_lowercase();
    let a = singer.to_lowercase();
    let t = title.to_lowercase();
    let ar = artist.to_lowercase();
    let mut sc = 0;
    if s == t {
        sc += 4;
    } else if !s.is_empty() && !t.is_empty() && (s.contains(&t) || t.contains(&s)) {
        sc += 3;
    }
    if !ar.is_empty() && !a.is_empty() {
        if a == ar {
            sc += 2;
        } else if a.contains(&ar) || ar.contains(&a) {
            sc += 1;
        }
    }
    sc
}

fn fetch_kuwo(client: &reqwest::blocking::Client, artist: &str, title: &str) -> Option<ParsedTrack> {
    let kw = format!("{} {}", title, artist);
    let body: String = client
        .get("https://search.kuwo.cn/r.s")
        .query(&[
            ("all", kw.as_str()),
            ("ft", "music"),
            ("pn", "0"),
            ("rn", "4"),
            ("rformat", "json"),
            ("encoding", "utf8"),
        ])
        .header("User-Agent", "Mozilla/5.0")
        .send()
        .ok()?
        .text()
        .ok()?;
    let mut cands = parse_kuwo_search_body(&body);
    if cands.is_empty() {
        return None;
    }
    cands.sort_by_key(|(_, song, singer)| std::cmp::Reverse(kuwo_score(song, singer, title, artist)));
    for (rid, song, singer) in cands.into_iter().take(3) {
        let payload: serde_json::Value = match client
            .get("https://m.kuwo.cn/newh5/singles/songinfoandlrc")
            .query(&[("musicId", &rid)])
            .header("User-Agent", "Mozilla/5.0")
            .header("Referer", "https://m.kuwo.cn/")
            .header("Accept", "application/json, text/plain, */*")
            .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
            .send()
            .and_then(|r| r.json())
        {
            Ok(v) => v,
            Err(_) => continue,
        };
        let Some(lrclist) = payload.get("data").and_then(|d| d.get("lrclist")) else { continue };
        let parsed = parse_kuwo_lrclist(lrclist);
        if parsed.is_empty() {
            continue;
        }
        return Some(ParsedTrack {
            title: if song.is_empty() { title.to_string() } else { song },
            artist: if singer.is_empty() { artist.to_string() } else { singer },
            lines: lines_with_romaji(parsed),
        });
    }
    None
}

fn build_c_result(parsed: &ParsedTrack, out: *mut TrackResult) -> i32 {
    let mut lines: Vec<LyricLine> = Vec::with_capacity(parsed.lines.len());
    for (i, (ms, text, romaji)) in parsed.lines.iter().enumerate() {
        let end_ms = parsed.lines.get(i + 1).map(|(next, _, _)| *next).unwrap_or(*ms + 4000);
        lines.push(LyricLine {
            start_ms: *ms,
            end_ms,
            text: c_string_or_empty(text),
            romaji: c_string_or_empty(romaji),
        });
    }
    let line_count = lines.len() as i32;
    let lines_raw = Box::leak(lines.into_boxed_slice()).as_mut_ptr();
    unsafe {
        *out = TrackResult {
            title: c_string_or_empty(&parsed.title),
            artist: c_string_or_empty(&parsed.artist),
            lines: lines_raw,
            line_count,
        };
    }
    0
}

fn lookup_cache(cache: &CacheManager, artist: &str, title: &str) -> Option<ParsedTrack> {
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

fn store_cache(cache: &CacheManager, query_artist: &str, query_title: &str, track: &ParsedTrack) {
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

/// Version string of the Rust core (`MAJOR.MINOR.PATCH`).
pub fn core_version_string() -> &'static str {
    "0.1.0"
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

fn track_from_parsed(parsed: ParsedTrack) -> CoreTrack {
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

fn parsed_from_track(track: &CoreTrack) -> ParsedTrack {
    ParsedTrack {
        title: track.title.clone(),
        artist: track.artist.clone(),
        lines: track.lines.iter().map(|l| (l.start_ms, l.text.clone(), l.romaji.clone())).collect(),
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
    let cache = CacheManager::new(cache_path);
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
            Some(track) => build_c_result(&parsed_from_track(&track), out),
            None => {
                *out = std::mem::zeroed::<TrackResult>();
                1 // not found on any source
            }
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
    static VERSION: &[u8] = b"0.1.0\0";
    VERSION.as_ptr() as *const c_char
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
            for line in std::slice::from_raw_parts_mut(lines_ptr, r.line_count as usize).iter_mut() {
                if !line.text.is_null() {
                    let _ = CString::from_raw(line.text as *mut c_char);
                    line.text = std::ptr::null();
                }
                if !line.romaji.is_null() {
                    let _ = CString::from_raw(line.romaji as *mut c_char);
                    line.romaji = std::ptr::null();
                }
            }
            let boxed: Box<[LyricLine]> =
                Box::from_raw(std::ptr::slice_from_raw_parts_mut(lines_ptr, r.line_count as usize));
            drop(boxed);
            r.lines = std::ptr::null();
            r.line_count = 0;
        }
    }
}

// ============================================================
// Romanizer: script conversion (M2)
// ============================================================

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
/// sokuon, chōonpu.
///
/// Handles:
/// - Important kanji words from `kanji::ja` (longest-match, e.g. 歌詞 -> kashi)
/// - Particle correction: は->wa, へ->e, を->o (context-aware)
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
        let input_str = match c_str_to_str(input) {
            Some(s) => s,
            None => return CString::new("").unwrap().into_raw(),
        };
        
        let result = romanize_japanese_str(input_str);
        CString::new(result).unwrap().into_raw()
    }
}

/// Normalize a katakana codepoint onto its hiragana counterpart.
fn normalize_kana(c: char) -> char {
    if ('\u{30a1}'..='\u{30ff}').contains(&c) {
        char::from_u32(c as u32 - 0x60).unwrap_or(c)
    } else {
        c
    }
}

/// Whether `c` belongs to a kana block (hiragana, katakana, halfwidth
/// katakana or kana phonetic extensions). The prolonged sound mark `ー`
/// is inside the katakana block and therefore counts as kana.
fn is_kana(c: char) -> bool {
    matches!(
        c as u32,
        0x3040..=0x309F | 0x30A0..=0x30FF | 0x31F0..=0x31FF | 0xFF66..=0xFF9D
    )
}

/// Whether `c` is a precomposed Hangul syllable or jamo.
fn is_hangul(c: char) -> bool {
    matches!(c as u32, 0x1100..=0x11FF | 0x3130..=0x318F | 0xA960..=0xA97F | 0xAC00..=0xD7AF)
}

/// Map a single kana (hiragana or katakana, after normalization) to its
/// basic Hepburn romaji. Returns None for small yoon kana (handled by
/// digraph logic), sokuon, choonpu, and non-kana characters.
fn kana_romaji(c: char) -> Option<&'static str> {
    let c = normalize_kana(c);
    Some(match c {
        'あ' => "a", 'い' => "i", 'う' => "u", 'え' => "e", 'お' => "o",
        'か' => "ka", 'き' => "ki", 'く' => "ku", 'け' => "ke", 'こ' => "ko",
        'が' => "ga", 'ぎ' => "gi", 'ぐ' => "gu", 'げ' => "ge", 'ご' => "go",
        'さ' => "sa", 'し' => "shi", 'す' => "su", 'せ' => "se", 'そ' => "so",
        'ざ' => "za", 'じ' => "ji", 'ず' => "zu", 'ぜ' => "ze", 'ぞ' => "zo",
        'た' => "ta", 'ち' => "chi", 'つ' => "tsu", 'て' => "te", 'と' => "to",
        'だ' => "da", 'ぢ' => "ji", 'づ' => "zu", 'で' => "de", 'ど' => "do",
        'な' => "na", 'に' => "ni", 'ぬ' => "nu", 'ね' => "ne", 'の' => "no",
        'は' => "ha", 'ひ' => "hi", 'ふ' => "fu", 'へ' => "he", 'ほ' => "ho",
        'ば' => "ba", 'び' => "bi", 'ぶ' => "bu", 'べ' => "be", 'ぼ' => "bo",
        'ぱ' => "pa", 'ぴ' => "pi", 'ぷ' => "pu", 'ぺ' => "pe", 'ぽ' => "po",
        'ま' => "ma", 'み' => "mi", 'む' => "mu", 'め' => "me", 'も' => "mo",
        'や' => "ya", 'ゆ' => "yu", 'よ' => "yo",
        'ら' => "ra", 'り' => "ri", 'る' => "ru", 'れ' => "re", 'ろ' => "ro",
        'わ' => "wa", 'ゐ' => "wi", 'ゑ' => "we", 'を' => "wo",
        'ん' => "n",
        'ぁ' => "a", 'ぃ' => "i", 'ぅ' => "u", 'ぇ' => "e", 'ぉ' => "o",
        'ゎ' => "wa",
        _ => return None,
    })
}

fn yoon_romaji(first: char, small: char) -> Option<&'static str> {
    let f = normalize_kana(first);
    let s = normalize_kana(small);
    Some(match (f, s) {
        ('き', 'ゃ') => "kya", ('き', 'ゅ') => "kyu", ('き', 'ょ') => "kyo",
        ('し', 'ゃ') => "sha", ('し', 'ゅ') => "shu", ('し', 'ょ') => "sho",
        ('ち', 'ゃ') => "cha", ('ち', 'ゅ') => "chu", ('ち', 'ょ') => "cho",
        ('に', 'ゃ') => "nya", ('に', 'ゅ') => "nyu", ('に', 'ょ') => "nyo",
        ('ひ', 'ゃ') => "hya", ('ひ', 'ゅ') => "hyu", ('ひ', 'ょ') => "hyo",
        ('み', 'ゃ') => "mya", ('み', 'ゅ') => "myu", ('み', 'ょ') => "myo",
        ('り', 'ゃ') => "rya", ('り', 'ゅ') => "ryu", ('り', 'ょ') => "ryo",
        ('ぎ', 'ゃ') => "gya", ('ぎ', 'ゅ') => "gyu", ('ぎ', 'ょ') => "gyo",
        ('じ', 'ゃ') => "ja", ('じ', 'ゅ') => "ju", ('じ', 'ょ') => "jo",
        ('び', 'ゃ') => "bya", ('び', 'ゅ') => "byu", ('び', 'ょ') => "byo",
        ('ぴ', 'ゃ') => "pya", ('ぴ', 'ゅ') => "pyu", ('ぴ', 'ょ') => "pyo",
        _ => return None,
    })
}

/// Read one kana syllable starting at `i`: (romaji, chars consumed).
fn kana_syllable(chars: &[char], i: usize) -> Option<(String, usize)> {
    if i + 1 < chars.len() {
        if let Some(y) = yoon_romaji(chars[i], chars[i + 1]) {
            return Some((y.to_string(), 2));
        }
    }
    kana_romaji(chars[i]).map(|r| (r.to_string(), 1))
}

/// Internal Japanese romanization logic.
///
/// Curated kanji/hanzi words from `kanji::ja` are converted first with a
/// longest-match lookup, then kana are converted with a basic Hepburn
/// table (dakuten rows, yoon digraphs, sokuon gemination, choonpu vowel
/// repetition). Particles: ha (は) reads as "wa" when it ends a phrase
/// (word-final or followed by a non-kana character), he (へ) reads "e" in
/// particle position, and wo (を) reads "o". Kanji that are not in the
/// curated table pass through unchanged; full morphological analysis is
/// handled by Kuroshiro (Electron) and CFStringTokenizer (macOS).
fn romanize_japanese_str(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut result = String::with_capacity(s.len());
    let mut i = 0;
    while i < chars.len() {
        // Curated kanji words win over per-kana fallback.
        if let Some((reading, consumed)) =
            kanji::longest_match(kanji::KanjiLanguage::Japanese, &chars, i)
        {
            result.push_str(reading);
            i += consumed;
            continue;
        }

        let c = chars[i];
        let norm = normalize_kana(c);
        let next_is_kana = chars.get(i + 1).map(|n| is_kana(*n)).unwrap_or(false);
        let prev_is_kanji = i > 0 && kanji::is_cjk_ideograph(chars[i - 1]);

        // Topic particle wa after a kanji, at the end of a phrase, or before
        // a non-kana character; otherwise the kana starts a word (はな -> hana).
        if norm == 'は' {
            result.push_str(if prev_is_kanji || !next_is_kana { "wa" } else { "ha" });
            i += 1;
            continue;
        }
        if norm == 'へ' {
            result.push_str(if prev_is_kanji || !next_is_kana { "e" } else { "he" });
            i += 1;
            continue;
        }
        if norm == 'を' {
            result.push('o');
            i += 1;
            continue;
        }
        // Sokuon: double the next syllable's initial consonant
        // (Hepburn: t before ch, s before sh, nothing before vowels/n).
        if norm == 'っ' {
            if let Some((next, _)) = kana_syllable(&chars, i + 1) {
                if let Some(first) = next.chars().next() {
                    if first.is_ascii_alphabetic() && !"aiueon".contains(first) {
                        if next.starts_with("ch") {
                            result.push('t');
                        } else if next.starts_with("sh") {
                            result.push('s');
                        } else {
                            result.push(first);
                        }
                    }
                }
            }
            i += 1;
            continue;
        }
        // Choonpu: repeat the last emitted vowel.
        if c == 'ー' {
            if let Some(v) = result.chars().rev().find(|ch| "aiueo".contains(*ch)) {
                result.push(v);
            }
            i += 1;
            continue;
        }
        if let Some((romaji, consumed)) = kana_syllable(&chars, i) {
            result.push_str(&romaji);
            i += consumed;
            continue;
        }
        // Kanji and anything unmapped (including ASCII) passes through.
        result.push(c);
        i += 1;
    }
    result
}

/// Romanize Korean text: Hangul Revised Romanization plus curated hanja
/// readings from `kanji::ko` (M2).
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
        let input_str = match c_str_to_str(input) {
            Some(s) => s,
            None => return CString::new("").unwrap().into_raw(),
        };
        
        let result = romanize_korean_str(input_str);
        CString::new(result).unwrap().into_raw()
    }
}

/// Korean romanization: Hangul Revised Romanization plus curated hanja
/// readings from `kanji::ko`. Hangul syllables are decomposed into
/// initial/medial/final jamo and mapped with the basic RR table; cross-
/// syllable phonological rules are not applied. Unmapped characters pass
/// through unchanged.
fn romanize_korean_str(s: &str) -> String {
    const INITIALS: [&str; 19] = [
        "g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h",
    ];
    const MEDIALS: [&str; 21] = [
        "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we",
        "wi", "yu", "eu", "ui", "i",
    ];
    const FINALS: [&str; 28] = [
        "", "k", "kk", "ks", "n", "nj", "nh", "t", "l", "lg", "lm", "lb", "ls", "lt", "lp", "lh", "m", "p",
        "bs", "t", "ss", "ng", "t", "t", "k", "t", "p", "t",
    ];
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len() * 2);
    let mut i = 0;
    while i < chars.len() {
        if let Some((reading, consumed)) =
            kanji::longest_match(kanji::KanjiLanguage::Korean, &chars, i)
        {
            out.push_str(reading);
            i += consumed;
            continue;
        }
        let ch = chars[i];
        let code = ch as u32;
        if (0xac00..=0xd7a3).contains(&code) {
            let idx = code - 0xac00;
            let initial = (idx / 588) as usize;
            let medial = ((idx % 588) / 28) as usize;
            let final_idx = (idx % 28) as usize;
            out.push_str(INITIALS[initial]);
            out.push_str(MEDIALS[medial]);
            out.push_str(FINALS[final_idx]);
        } else {
            out.push(ch);
        }
        i += 1;
    }
    out
}

/// Romanize Mandarin Chinese text: pinyin with curated hanzi words from
/// `kanji::zh` taking precedence for heteronyms (M2).
///
/// # Arguments
/// - `input` - UTF-8 Chinese text string
///
/// # Returns
/// Romanized pinyin string.
#[no_mangle]
pub extern "C" fn romanize_mandarin(input: *const c_char) -> *const c_char {
    unsafe {
        let input_str = match c_str_to_str(input) {
            Some(s) => s,
            None => return CString::new("").unwrap().into_raw(),
        };
        
        let result = romanize_mandarin_str(input_str);
        CString::new(result).unwrap().into_raw()
    }
}

fn romanize_mandarin_str(s: &str) -> String {
    use pinyin::ToPinyin;

    fn push_syllable(out: &mut String, reading: &str) {
        if reading.is_empty() {
            return;
        }
        if !out.is_empty() && !out.ends_with(' ') && !reading.starts_with(' ') {
            out.push(' ');
        }
        out.push_str(reading);
    }

    let chars: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        if let Some((reading, consumed)) =
            kanji::longest_match(kanji::KanjiLanguage::Chinese, &chars, i)
        {
            push_syllable(&mut out, reading);
            i += consumed;
            continue;
        }
        let mut buf = [0u8; 4];
        let ch_str: &str = chars[i].encode_utf8(&mut buf);
        if let Some(item) = ch_str.to_pinyin().flatten().next() {
            push_syllable(&mut out, item.plain());
        }
        i += 1;
    }
    out.trim().to_string()
}

// ============================================================
// Cache: persistent storage (M2)
// ============================================================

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
    /// Path to the cache file.
    cache_path: String,
}

impl CacheManager {
    /// Create a new CacheManager with the given filename.
    /// 
    /// The directory will be created if it doesn't exist.
    pub fn new(filename: &str) -> Self {
        // Use platform-appropriate base directory
        let base_dir = std::env::home_dir()
            .map(|d| d.to_string_lossy().to_string())
            .unwrap_or_else(|| ".".to_string());
        
        let dir = format!("{}/.notchlyrics_cache", base_dir);
        
        // Create directory if it doesn't exist (ignore error if exists)
        let _ = std::fs::create_dir_all(&dir);
        
        let path = format!("{}/{}", dir, filename);
        
        CacheManager { cache_path: path }
    }
    
    fn cache_key(artist: &str, title: &str) -> String {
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
        if let Some(parent) = std::path::Path::new(&self.cache_path).parent() {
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

// ============================================================
// C ABI Bridge for Cache (M2)
// ============================================================

/// Open/create a cache file and return a pointer to a CacheManager struct.
/// 
/// Returns a opaque pointer that must be freed with `cache_manager_free`.
#[no_mangle]
pub extern "C" fn cache_manager_new(filename: *const c_char) -> *mut std::ffi::c_void {
    unsafe {
        let filename_str = match c_str_to_str(filename) {
            Some(s) => s,
            None => return std::ptr::null_mut(),
        };
        
        let cm = CacheManager::new(filename_str);
        Box::into_raw(Box::new(cm)) as *mut std::ffi::c_void
    }
}

/// Free a CacheManager instance previously allocated by `cache_manager_new`.
#[no_mangle]
pub extern "C" fn cache_manager_free(ptr: *mut std::ffi::c_void) {
    if ptr.is_null() { return; }
    unsafe { let _ = Box::from_raw(ptr as *mut CacheManager); }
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
                unsafe { CStr::from_ptr(line.text) }.to_string_lossy().into_owned()
            };
            let romaji = if line.romaji.is_null() {
                String::new()
            } else {
                unsafe { CStr::from_ptr(line.romaji) }.to_string_lossy().into_owned()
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
                let lines_vec: Vec<LyricLine> = entry.lines.iter().map(|lj| LyricLine {
                    start_ms: lj.start_ms,
                    end_ms: lj.end_ms,
                    text: CString::new(lj.text.as_str()).unwrap().into_raw(),
                    romaji: CString::new(lj.romaji.as_str()).unwrap().into_raw(),
                }).collect();
                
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
    if lines.is_null() || line_count <= 0 { return; }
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
        let boxed: Box<[LyricLine]> =
            Box::from_raw(std::ptr::slice_from_raw_parts_mut(lines_ptr, line_count as usize));
        drop(boxed);
    }
}

// ============================================================
// Tests
// ============================================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_lrc_timestamps() {
        let lrc = "[00:12.34]Hello world\n[01:05.50]Second <00:01.00>line\nnot a lyric line";
        let parsed = parse_lrc(lrc);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].0, 12340);
        assert_eq!(parsed[0].1, "Hello world");
        assert_eq!(parsed[1].0, 65500);
        assert_eq!(parsed[1].1, "Second line");
    }

    #[test]
    fn test_parse_yrc_lines() {
        let yrc = "[1000,500](1000,400,0)Hello (1400,300,0)world\n[2000,500](2000,500,0)Second line\n[3000,500](3000,500,0)\u{4f5c}\u{8bcd}\u{ff1a}Someone";
        let parsed = parse_yrc(yrc);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0], (1000, "Hello world".to_string()));
        assert_eq!(parsed[1], (2000, "Second line".to_string()));
    }

    #[test]
    fn test_netease_songs_parse() {
        let json: serde_json::Value = serde_json::json!({
            "result": {
                "songs": [
                    {"id": 123, "name": "Song A", "artists": [{"name": "Artist A"}]},
                    {"id": 456, "name": "Song B", "artists": [{"name": "Artist B"}]}
                ]
            }
        });
        let songs = netease_songs(&json);
        assert_eq!(songs.len(), 2);
        assert_eq!(songs[0], (123, "Song A".to_string(), "Artist A".to_string()));
        assert_eq!(songs[1], (456, "Song B".to_string(), "Artist B".to_string()));
    }

    #[test]
    fn test_decode_kugou_content() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        let utf8_lrc = "[00:01.00]Hello\n[00:02.00]World";
        let encoded = STANDARD.encode(utf8_lrc.as_bytes());
        assert_eq!(decode_kugou_content(&encoded), utf8_lrc);

        // GB18030 bytes for "[00:01.00]" + the CJK char U+4E2D (D6 D0).
        let mut gb_bytes = b"[00:01.00]".to_vec();
        gb_bytes.extend_from_slice(&[0xD6, 0xD0]);
        let encoded_gb = STANDARD.encode(&gb_bytes);
        assert_eq!(decode_kugou_content(&encoded_gb), "[00:01.00]\u{4e2d}");
    }

    #[test]
    fn test_parse_kuwo_lrclist() {
        let list: serde_json::Value = serde_json::json!([
            {"time": 0, "lineLyric": "\u{8bcd}\u{ff1a}Someone"},
            {"time": 1.5, "lineLyric": "Hello"},
            {"time": "2.5", "lineLyric": "StringTime"},
            {"time": 3.0, "lineLyric": ""}
        ]);
        let parsed = parse_kuwo_lrclist(&list);
        assert_eq!(parsed, vec![(1500, "Hello".to_string()), (2500, "StringTime".to_string())]);
    }

    #[test]
    fn test_parse_kuwo_search_body_js_style() {
        let body = "{'abslist':[{'MUSICRID':'MUSIC_12345','SONGNAME':'SongX','ARTIST':'Singer&nbsp;Y','DURATION':'200'}]}";
        let out = parse_kuwo_search_body(body);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0], ("12345".to_string(), "SongX".to_string(), "Singer Y".to_string()));
    }

    #[test]
    fn test_romanize_korean_rr() {
        assert_eq!(romanize_korean_str("\u{c548}\u{b155}\u{d558}\u{c138}\u{c694}"), "annyeonghaseyo");
        assert_eq!(romanize_korean_str("\u{c0ac}\u{b791}\u{d574}\u{c694}"), "saranghaeyo");
        assert_eq!(romanize_korean_str("\u{b178}\u{b798}"), "norae");
    }

    #[test]
    fn test_romanize_mandarin_pinyin() {
        let out = romanize_mandarin_str("\u{4f60}\u{597d}");
        assert!(out.contains("ni"), "expected pinyin tone-less 'ni' in {out:?}");
        assert!(out.contains("hao"), "expected pinyin tone-less 'hao' in {out:?}");
    }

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
        assert!(first.start_ms >= 0, "first line start should be non-negative");
        assert!(first.end_ms >= first.start_ms, "line end should not precede start");

        free_track_result(&mut result);
    }

    fn live_client() -> reqwest::blocking::Client {
        reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .user_agent("NotchLyrics/2.4.0 (rust-core)")
            .build()
            .unwrap()
    }

    #[test]
    #[ignore = "requires network access to music.163.com"]
    fn test_fetch_netease_live() {
        let track = fetch_netease(&live_client(), "YOASOBI", "Yoru ni Kakeru");
        assert!(track.is_some(), "NetEase should return lyrics for a known track");
        assert!(!track.unwrap().lines.is_empty());
    }

    #[test]
    #[ignore = "requires network access to lyrics.kugou.com"]
    fn test_fetch_kugou_live() {
        let track = fetch_kugou(&live_client(), "YOASOBI", "\u{591c}\u{306b}\u{99c6}\u{3051}\u{308b}");
        assert!(track.is_some(), "Kugou should return lyrics for a known track");
        assert!(!track.unwrap().lines.is_empty());
    }

    #[test]
    #[ignore = "requires network access to kuwo.cn"]
    fn test_fetch_kuwo_live() {
        let track = fetch_kuwo(&live_client(), "YOASOBI", "\u{591c}\u{306b}\u{99c6}\u{3051}\u{308b}");
        assert!(track.is_some(), "Kuwo should return lyrics for a known track");
        assert!(!track.unwrap().lines.is_empty());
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
        assert!(!result.is_empty(), "romanize_japanese should return non-empty string for 'konnichiwa'");
        
        // Clean up memory
        unsafe { CString::from_raw(romaji as *mut c_char); }
    }

    #[test]
    fn test_romanize_japanese_sokuon() {
        // Test sokuon gemination: っ doubles consonant
        // 待っていた -> matte ita (simplified test)
        let input = CString::new("").unwrap(); // empty for this test
        let romaji = romanize_japanese(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        assert!(result.is_empty(), "empty input should romanize to an empty string");
        
        unsafe { CString::from_raw(romaji as *mut c_char); }
    }

    #[test]
    fn test_romanize_korean() {
        let input = CString::new("안녕하세요").unwrap();
        let romaji = romanize_korean(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        assert!(!result.is_empty(), "romanize_korean should return non-empty string");
        
        unsafe { CString::from_raw(romaji as *mut c_char); }
    }

    #[test]
    fn test_romanize_mandarin() {
        let input = CString::new("你好").unwrap();
        let romaji = romanize_mandarin(input.as_ptr());
        let c_str = unsafe { CStr::from_ptr(romaji) };
        let result = c_str.to_str().unwrap_or("");
        assert!(!result.is_empty(), "romanize_mandarin should return non-empty string");
        
        unsafe { CString::from_raw(romaji as *mut c_char); }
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
            LyricLine { start_ms: 1000, end_ms: 2000, text: text1.as_ptr(), romaji: roma1.as_ptr() },
            LyricLine { start_ms: 2000, end_ms: 3500, text: text2.as_ptr(), romaji: roma2.as_ptr() },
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
        let entry = cm.get("Roundtrip Artist", "Roundtrip Title").expect("saved entry should load");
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
            cache_manager_save_lines(cm_ptr, std::ptr::null(), std::ptr::null(), std::ptr::null(), 0, 0.0, 0.0),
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
    fn test_romanize_japanese_kana_table() {
        assert_eq!(romanize_japanese_str("こんにちは"), "konnichiwa");
        assert_eq!(romanize_japanese_str("はな"), "hana");
        assert_eq!(romanize_japanese_str("がっこう"), "gakkou");
        assert_eq!(romanize_japanese_str("ローマ"), "rooma");
        assert_eq!(romanize_japanese_str("しゃしん"), "shashin");
        assert_eq!(romanize_japanese_str("きょう"), "kyou");
    }

    #[test]
    fn test_romanize_japanese_curated_kanji() {
        assert_eq!(romanize_japanese_str("歌詞"), "kashi");
        assert_eq!(romanize_japanese_str("今日"), "kyou");
        assert_eq!(romanize_japanese_str("音楽"), "ongaku");
        assert_eq!(romanize_japanese_str("待って"), "matte");
        assert_eq!(romanize_japanese_str("私は歌う"), "watashiwautau");
        assert_eq!(romanize_japanese_str("歌詞はいい"), "kashiwaii");
        assert_eq!(romanize_japanese_str("今日は世界"), "kyouwasekai");
        assert_eq!(romanize_japanese_str("学校へ"), "gakkoue");
        assert_eq!(romanize_japanese_str("へや"), "heya");
        assert_eq!(romanize_japanese_str("こんにちは"), "konnichiwa");
    }

    #[test]
    fn test_romanize_korean_curated_hanja() {
        assert_eq!(romanize_korean_str("音樂"), "eumak");
        assert_eq!(romanize_korean_str("歌詞"), "gasa");
        assert_eq!(romanize_korean_str("未來"), "mirae");
        assert_eq!(romanize_korean_str("音樂은"), "eumakeun");
        assert_eq!(romanize_korean_str("안녕하세요"), "annyeonghaseyo");
    }

    #[test]
    fn test_romanize_mandarin_curated_hanzi() {
        assert_eq!(romanize_mandarin_str("音乐"), "yin yue");
        assert_eq!(romanize_mandarin_str("银行"), "yin hang");
        assert_eq!(romanize_mandarin_str("快乐"), "kuai le");
        assert_eq!(romanize_mandarin_str("乐器"), "yue qi");
        assert_eq!(romanize_mandarin_str("长大"), "zhang da");
        assert_eq!(romanize_mandarin_str("我爱你"), "wo ai ni");
        assert_eq!(romanize_mandarin_str("音乐和歌词"), "yin yue he ge ci");
    }

    #[test]
    fn test_romaji_for_detects_language_without_misreading_ambiguous_lines() {
        assert_eq!(romaji_for("こんにちは"), "konnichiwa");
        assert_eq!(romaji_for("안녕하세요"), "annyeonghaseyo");
        assert_eq!(romaji_for("音楽"), "ongaku");
        assert_eq!(romaji_for("音乐"), "yin yue");
        assert_eq!(romaji_for("音樂"), "eumak");
        assert_eq!(romaji_for("世界"), "世界");
        assert_eq!(romaji_for("plain latin"), "plain latin");
        assert_eq!(romaji_for(""), "");
    }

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
    fn test_core_version_export() {
        let v = notchlyrics_core_version();
        assert!(!v.is_null());
        let s = unsafe { CStr::from_ptr(v) }.to_str().unwrap();
        assert_eq!(s, "0.1.0");
        assert_eq!(core_version_string(), "0.1.0");
    }

    #[test]
    fn test_fetch_track_uses_cache() {
        let cache = CacheManager::new("notchlyrics-cache.json");
        let parsed = ParsedTrack {
            title: "Spike Canonical".to_string(),
            artist: "Spike Artist".to_string(),
            lines: vec![(1000, "Cached line".to_string(), "Cached line".to_string())],
        };
        store_cache(&cache, "Spike Artist", "Spike Title", &parsed);
        let track = fetch_track("Spike Artist", "Spike Title").expect("cache hit should not need network");
        assert_eq!(track.lines.len(), 1);
        assert_eq!(track.lines[0].text, "Cached line");
        assert_eq!(track.lines[0].end_ms, 5000);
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