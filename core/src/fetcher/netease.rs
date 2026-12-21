//! NetEase Cloud Music source: search + lyric endpoint (YRC preferred, LRC fallback).

use crate::lrc::{parse_lrc, parse_lrc_detailed, parse_yrc_detailed};
use crate::romanizer::romaji_for;
use crate::types::{CoreLineV2, ParsedTrack};

/// Extract (id, name, artist) triples from a NetEase search response.
fn netease_songs(search: &serde_json::Value) -> Vec<(i64, String, String)> {
    let mut out = Vec::new();
    if let Some(songs) = search
        .get("result")
        .and_then(|r| r.get("songs"))
        .and_then(|s| s.as_array())
    {
        for song in songs {
            let Some(id) = song.get("id").and_then(|v| v.as_i64()) else {
                continue;
            };
            let name = song
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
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

pub(crate) fn fetch_netease(
    client: &reqwest::blocking::Client,
    artist: &str,
    title: &str,
) -> Option<ParsedTrack> {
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
            .find_map(|k| {
                payload
                    .get(*k)
                    .and_then(|o| o.get("lyric"))
                    .and_then(|v| v.as_str())
            })
            .map(parse_lrc)
            .unwrap_or_default();
        let attach = |parsed: Vec<CoreLineV2>| -> Vec<CoreLineV2> {
            parsed
                .into_iter()
                .map(|mut line| {
                    line.romaji = roma_lines
                        .iter()
                        .min_by_key(|(time, _)| (*time - line.start_ms).abs())
                        .filter(|(time, _)| (*time - line.start_ms).abs() <= 600)
                        .map(|(_, s)| s.clone())
                        .unwrap_or_else(|| romaji_for(&line.text));
                    line
                })
                .collect()
        };
        if let Some(yrc) = payload
            .get("yrc")
            .and_then(|o| o.get("lyric"))
            .and_then(|v| v.as_str())
        {
            let parsed = parse_yrc_detailed(yrc);
            if !parsed.is_empty() {
                return Some(ParsedTrack {
                    title: if name.is_empty() {
                        title.to_string()
                    } else {
                        name
                    },
                    artist: if sartist.is_empty() {
                        artist.to_string()
                    } else {
                        sartist
                    },
                    lines: attach(parsed),
                });
            }
        }
        if let Some(lrc) = payload
            .get("lrc")
            .and_then(|o| o.get("lyric"))
            .and_then(|v| v.as_str())
        {
            let parsed = parse_lrc_detailed(lrc);
            if !parsed.is_empty() {
                return Some(ParsedTrack {
                    title: if name.is_empty() {
                        title.to_string()
                    } else {
                        name
                    },
                    artist: if sartist.is_empty() {
                        artist.to_string()
                    } else {
                        sartist
                    },
                    lines: attach(parsed),
                });
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fetcher::live_client;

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
        assert_eq!(
            songs[0],
            (123, "Song A".to_string(), "Artist A".to_string())
        );
        assert_eq!(
            songs[1],
            (456, "Song B".to_string(), "Artist B".to_string())
        );
    }

    #[test]
    #[ignore = "requires network access to music.163.com"]
    fn test_fetch_netease_live() {
        let track = fetch_netease(&live_client(), "YOASOBI", "Yoru ni Kakeru");
        assert!(
            track.is_some(),
            "NetEase should return lyrics for a known track"
        );
        assert!(!track.unwrap().lines.is_empty());
    }
}
