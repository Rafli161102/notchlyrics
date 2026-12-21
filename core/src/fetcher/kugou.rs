//! Kugou source: keyword search, download base64 LRC (UTF-8 / GB18030).

use crate::lrc::parse_lrc_detailed;
use crate::romanizer::detailed_lines_with_romaji;
use crate::types::ParsedTrack;

/// Decode Kugou's base64 LRC payload (UTF-8, falling back to GB18030).
fn decode_kugou_content(encoded: &str) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let bytes = match STANDARD.decode(encoded.trim().as_bytes()) {
        Ok(b) => b,
        Err(_) => return String::new(),
    };
    match String::from_utf8(bytes.clone()) {
        Ok(s) => s.trim_start_matches('\u{feff}').to_string(),
        Err(_) => encoding_rs::GB18030
            .decode(&bytes)
            .0
            .trim_start_matches('\u{feff}')
            .to_string(),
    }
}

pub(crate) fn fetch_kugou(
    client: &reqwest::blocking::Client,
    artist: &str,
    title: &str,
) -> Option<ParsedTrack> {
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
            .query(&[
                ("ver", "1"),
                ("man", "yes"),
                ("client", "pc"),
                ("keyword", kw),
                ("duration", "0"),
            ])
            .header("User-Agent", "Mozilla/5.0")
            .send()
            .and_then(|r| r.json())
        {
            Ok(v) => v,
            Err(_) => continue,
        };
        let Some(cands) = search.get("candidates").and_then(|c| c.as_array()) else {
            continue;
        };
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
            let Some(content) = dl.get("content").and_then(|v| v.as_str()) else {
                continue;
            };
            let raw = decode_kugou_content(content);
            let parsed = parse_lrc_detailed(&raw);
            if parsed.is_empty() {
                continue;
            }
            return Some(ParsedTrack {
                title: item
                    .get("song")
                    .and_then(|v| v.as_str())
                    .unwrap_or(title)
                    .to_string(),
                artist: item
                    .get("singer")
                    .and_then(|v| v.as_str())
                    .unwrap_or(artist)
                    .to_string(),
                lines: detailed_lines_with_romaji(parsed),
            });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fetcher::live_client;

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
    #[ignore = "requires network access to lyrics.kugou.com"]
    fn test_fetch_kugou_live() {
        let track = fetch_kugou(
            &live_client(),
            "YOASOBI",
            "\u{591c}\u{306b}\u{99c6}\u{3051}\u{308b}",
        );
        assert!(
            track.is_some(),
            "Kugou should return lyrics for a known track"
        );
        assert!(!track.unwrap().lines.is_empty());
    }
}
