//! Kuwo source: JS-style search response parsing, candidate scoring,
//! and lrclist mapping.

use crate::romanizer::detailed_lines_with_romaji;
use crate::types::{CoreLineV2, ParsedTrack};

fn parse_kuwo_lrclist(list: &serde_json::Value) -> Vec<(i64, String)> {
    let mut out = Vec::new();
    if let Some(arr) = list.as_array() {
        for (i, item) in arr.iter().enumerate() {
            let txt = item
                .get("lineLyric")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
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
                    let before_ok =
                        idx == 0 || matches!(bytes[idx - 1], b'{' | b',' | b' ' | b'\t');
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
    let Some(after_colon) = rest.strip_prefix(':') else {
        return String::new();
    };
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
                    item.get("SONGNAME")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    item.get("ARTIST")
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
        let Some(close_rel) = body[open..].find('}') else {
            break;
        };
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

pub(crate) fn fetch_kuwo(
    client: &reqwest::blocking::Client,
    artist: &str,
    title: &str,
) -> Option<ParsedTrack> {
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
    cands.sort_by_key(|(_, song, singer)| {
        std::cmp::Reverse(kuwo_score(song, singer, title, artist))
    });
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
        let Some(lrclist) = payload.get("data").and_then(|d| d.get("lrclist")) else {
            continue;
        };
        let parsed = parse_kuwo_lrclist(lrclist);
        if parsed.is_empty() {
            continue;
        }
        return Some(ParsedTrack {
            title: if song.is_empty() {
                title.to_string()
            } else {
                song
            },
            artist: if singer.is_empty() {
                artist.to_string()
            } else {
                singer
            },
            lines: detailed_lines_with_romaji(
                parsed
                    .into_iter()
                    .map(|(start_ms, text)| CoreLineV2::new(start_ms, text, String::new()))
                    .collect(),
            ),
        });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fetcher::live_client;

    #[test]
    fn test_parse_kuwo_lrclist() {
        let list: serde_json::Value = serde_json::json!([
            {"time": 0, "lineLyric": "\u{8bcd}\u{ff1a}Someone"},
            {"time": 1.5, "lineLyric": "Hello"},
            {"time": "2.5", "lineLyric": "StringTime"},
            {"time": 3.0, "lineLyric": ""}
        ]);
        let parsed = parse_kuwo_lrclist(&list);
        assert_eq!(
            parsed,
            vec![
                (1500, "Hello".to_string()),
                (2500, "StringTime".to_string())
            ]
        );
    }

    #[test]
    fn test_parse_kuwo_search_body_js_style() {
        let body = "{'abslist':[{'MUSICRID':'MUSIC_12345','SONGNAME':'SongX','ARTIST':'Singer&nbsp;Y','DURATION':'200'}]}";
        let out = parse_kuwo_search_body(body);
        assert_eq!(out.len(), 1);
        assert_eq!(
            out[0],
            (
                "12345".to_string(),
                "SongX".to_string(),
                "Singer Y".to_string()
            )
        );
    }

    #[test]
    #[ignore = "requires network access to kuwo.cn"]
    fn test_fetch_kuwo_live() {
        let track = fetch_kuwo(
            &live_client(),
            "YOASOBI",
            "\u{591c}\u{306b}\u{99c6}\u{3051}\u{308b}",
        );
        assert!(
            track.is_some(),
            "Kuwo should return lyrics for a known track"
        );
        assert!(!track.unwrap().lines.is_empty());
    }
}
