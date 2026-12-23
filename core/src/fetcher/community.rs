//! NotchLyrics Community source (CORE-04): `GET /api/v1/lyrics/lookup` client,
//! serde models and strict `LyricsDocument v1` validation.
//!
//! The community backend is not part of this repository yet, so this module is
//! contract-first against PRD §8.3 and §9. Every failure returns `None` so the
//! other sources in the fallback chain keep working.

use std::time::Duration;

use crate::types::{CoreLineV2, CoreWordV2, ParsedTrack};

pub(crate) const DEFAULT_COMMUNITY_BASE_URL: &str = "https://notchlyrics.mrr.my.id/community";
pub(crate) const COMMUNITY_TIMEOUT_MS: u64 = 1500;
/// D-10: community cache entries are served fresh for 7 days (soft TTL).
pub(crate) const COMMUNITY_SOFT_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;

const COMMUNITY_END_TIME_GRACE_MS: i64 = 5000;
const COMMUNITY_MAX_LINES: usize = 1000;
const COMMUNITY_MAX_DOCUMENT_BYTES: usize = 512 * 1024;
const COMMUNITY_MAX_RESPONSE_BYTES: usize = 1024 * 1024;

// ---------------------------------------------------------------------------
// Wire models
// ---------------------------------------------------------------------------

/// `GET /api/v1/lyrics/lookup` response. Additive envelope fields are ignored.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(default)]
pub(crate) struct LookupResponse {
    #[serde(rename = "match")]
    pub(crate) matched: Option<LookupMatch>,
    pub(crate) candidates: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct LookupMatch {
    pub(crate) lyric_id: String,
    pub(crate) revision_id: String,
    pub(crate) track: LookupTrack,
    pub(crate) language: String,
    pub(crate) kind: String,
    pub(crate) has_word_timings: bool,
    /// Strictly typed so unknown/foreign document fields reject the whole match.
    pub(crate) document: Option<LyricsDocumentV1>,
    pub(crate) license: Option<String>,
    pub(crate) web_url: Option<String>,
    pub(crate) updated_at: Option<String>,
}

#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct LookupTrack {
    pub(crate) title: String,
    pub(crate) artist: String,
    pub(crate) duration_ms: Option<i64>,
}

/// Canonical `LyricsDocument v1` (PRD §8.3). Unknown fields are rejected.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LyricsDocumentV1 {
    #[serde(rename = "schemaVersion")]
    pub(crate) schema_version: u32,
    pub(crate) language: String,
    pub(crate) lines: Vec<DocLine>,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DocLine {
    #[serde(rename = "timeMs")]
    pub(crate) time_ms: i64,
    #[serde(rename = "endTimeMs", default, skip_serializing_if = "Option::is_none")]
    pub(crate) end_time_ms: Option<i64>,
    pub(crate) text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) romaji: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) words: Option<Vec<DocWord>>,
    #[serde(rename = "mainWords", default, skip_serializing_if = "Option::is_none")]
    pub(crate) main_words: Option<Vec<DocWord>>,
    #[serde(
        rename = "backingText",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(crate) backing_text: Option<String>,
    #[serde(
        rename = "backingTimeMs",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(crate) backing_time_ms: Option<i64>,
    #[serde(
        rename = "backingEndTimeMs",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(crate) backing_end_time_ms: Option<i64>,
    #[serde(
        rename = "backingIsSuffix",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(crate) backing_is_suffix: Option<bool>,
    #[serde(
        rename = "backingWords",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub(crate) backing_words: Option<Vec<DocWord>>,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DocWord {
    pub(crate) text: String,
    #[serde(rename = "timeMs")]
    pub(crate) time_ms: i64,
    #[serde(rename = "durationMs")]
    pub(crate) duration_ms: i64,
}

/// Community cache metadata stored alongside the lyrics (D-10).
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct CommunityMeta {
    pub(crate) lyric_id: String,
    pub(crate) revision_id: String,
    pub(crate) language: String,
    pub(crate) has_word_timings: bool,
    pub(crate) license: Option<String>,
    pub(crate) web_url: Option<String>,
    pub(crate) updated_at: Option<String>,
}

/// A validated community lookup result ready for the cache-through fetcher.
pub(crate) struct CommunityTrack {
    pub(crate) parsed: ParsedTrack,
    pub(crate) meta: CommunityMeta,
}

// ---------------------------------------------------------------------------
// Base URL / request building
// ---------------------------------------------------------------------------

fn env_base_url() -> Option<String> {
    for key in ["NOTCHLYRICS_COMMUNITY_BASE_URL", "COMMUNITY_API_BASE"] {
        if let Ok(value) = std::env::var(key) {
            let trimmed = value.trim().trim_end_matches('/').to_string();
            if trimmed.is_empty() {
                continue;
            }
            return Some(
                if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
                    trimmed
                } else {
                    format!("https://{trimmed}")
                },
            );
        }
    }
    None
}

/// Configured community base URL (env override, production default).
pub(crate) fn community_base_url() -> String {
    env_base_url().unwrap_or_else(|| DEFAULT_COMMUNITY_BASE_URL.to_string())
}

fn percent_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        let byte = *byte;
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// Build the lookup URL (PRD API-03). Album/durationMs are omitted because the
/// Rust core fetcher API only receives artist and title.
pub(crate) fn build_lookup_url(base_url: &str, title: &str, artist: &str) -> String {
    format!(
        "{}/api/v1/lyrics/lookup?title={}&artist={}",
        base_url.trim_end_matches('/'),
        percent_encode(title.trim()),
        percent_encode(artist.trim())
    )
}

pub(crate) fn community_timeout() -> Duration {
    Duration::from_millis(COMMUNITY_TIMEOUT_MS)
}

fn build_client(timeout: Duration) -> Option<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .timeout(timeout)
        .connect_timeout(timeout)
        .user_agent(format!(
            "NotchLyrics/{} (rust-core community)",
            env!("CARGO_PKG_VERSION")
        ))
        .build()
        .ok()
}

// ---------------------------------------------------------------------------
// Validation (PRD §8.3 rules 1-8)
// ---------------------------------------------------------------------------

fn has_control_chars(text: &str) -> bool {
    text.chars().any(|ch| {
        let code = ch as u32;
        code < 0x20 || code == 0x7f
    })
}

fn is_valid_language_tag(tag: &str) -> bool {
    let mut parts = tag.split('-');
    let Some(first) = parts.next() else {
        return false;
    };
    if !(2..=8).contains(&first.len()) || !first.bytes().all(|b| b.is_ascii_alphabetic()) {
        return false;
    }
    parts.all(|part| {
        (1..=8).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_alphanumeric())
    })
}

fn validate_words(
    words: Option<&Vec<DocWord>>,
    label: &str,
    min_ms: i64,
    max_ms: Option<i64>,
) -> Result<(), String> {
    let Some(words) = words else {
        return Ok(());
    };
    let mut cursor: Option<i64> = None;
    for (index, word) in words.iter().enumerate() {
        if word.text.trim().is_empty() || has_control_chars(&word.text) {
            return Err(format!(
                "{label}[{index}].text must be a non-empty single line"
            ));
        }
        if word.time_ms < 0 {
            return Err(format!("{label}[{index}].timeMs must be non-negative"));
        }
        if word.duration_ms < 50 {
            return Err(format!("{label}[{index}].durationMs must be >= 50"));
        }
        if word.time_ms < min_ms {
            return Err(format!("{label}[{index}].timeMs precedes the line start"));
        }
        let end_ms = word.time_ms.saturating_add(word.duration_ms);
        if let Some(max_ms) = max_ms {
            if end_ms > max_ms {
                return Err(format!("{label}[{index}] exceeds the line window"));
            }
        }
        if let Some(previous_end) = cursor {
            if word.time_ms < previous_end {
                return Err(format!("{label}[{index}] overlaps the previous word"));
            }
        }
        cursor = Some(end_ms);
    }
    Ok(())
}

/// Validate a document against the same rules as the JS client validator.
pub(crate) fn validate_lyrics_document(
    doc: &LyricsDocumentV1,
    track_duration_ms: i64,
) -> Result<(), String> {
    if doc.schema_version != 1 {
        return Err("schemaVersion must be 1".to_string());
    }
    if !is_valid_language_tag(&doc.language) {
        return Err("language must be a BCP-47 tag".to_string());
    }
    if doc.lines.len() > COMMUNITY_MAX_LINES {
        return Err("too many lines".to_string());
    }
    let serialized_size = serde_json::to_vec(doc)
        .map(|bytes| bytes.len())
        .unwrap_or(usize::MAX);
    if serialized_size > COMMUNITY_MAX_DOCUMENT_BYTES {
        return Err("document exceeds 512 KB".to_string());
    }
    let track_duration_ms = track_duration_ms.max(0);
    let mut previous_time: Option<i64> = None;
    for (index, line) in doc.lines.iter().enumerate() {
        let label = format!("lines[{index}]");
        if line.time_ms < 0 {
            return Err(format!("{label}.timeMs must be non-negative"));
        }
        if let Some(previous) = previous_time {
            if line.time_ms <= previous {
                return Err(format!("{label}.timeMs must be strictly increasing"));
            }
        }
        previous_time = Some(line.time_ms);
        if has_control_chars(&line.text) {
            return Err(format!("{label}.text must be a single-line string"));
        }
        if let Some(romaji) = &line.romaji {
            if has_control_chars(romaji) {
                return Err(format!("{label}.romaji must be a single-line string"));
            }
        }
        if let Some(end_ms) = line.end_time_ms {
            if end_ms < 0 || end_ms <= line.time_ms {
                return Err(format!("{label}.endTimeMs must be greater than timeMs"));
            }
            if track_duration_ms > 0
                && end_ms > track_duration_ms.saturating_add(COMMUNITY_END_TIME_GRACE_MS)
            {
                return Err(format!("{label}.endTimeMs exceeds track duration"));
            }
        }
        let max_ms = line
            .end_time_ms
            .map(|end_ms| end_ms.saturating_add(COMMUNITY_END_TIME_GRACE_MS));
        validate_words(
            line.words.as_ref(),
            &format!("{label}.words"),
            line.time_ms,
            max_ms,
        )?;
        validate_words(
            line.main_words.as_ref(),
            &format!("{label}.mainWords"),
            line.time_ms,
            max_ms,
        )?;
        validate_words(
            line.backing_words.as_ref(),
            &format!("{label}.backingWords"),
            line.time_ms,
            max_ms,
        )?;
        if let Some(backing_text) = &line.backing_text {
            if has_control_chars(backing_text) {
                return Err(format!("{label}.backingText must be a single-line string"));
            }
        }
        let next_line = doc.lines.get(index + 1).map(|next| next.time_ms);
        let backing_upper = next_line.or_else(|| {
            if track_duration_ms > 0 {
                Some(track_duration_ms.saturating_add(COMMUNITY_END_TIME_GRACE_MS))
            } else {
                None
            }
        });
        if let Some(backing_time) = line.backing_time_ms {
            if backing_time < 0 || backing_time < line.time_ms {
                return Err(format!("{label}.backingTimeMs is out of range"));
            }
            if let Some(upper) = backing_upper {
                if backing_time > upper {
                    return Err(format!("{label}.backingTimeMs is after the next line"));
                }
            }
        }
        if let Some(backing_end) = line.backing_end_time_ms {
            if backing_end < 0 || backing_end < line.time_ms {
                return Err(format!("{label}.backingEndTimeMs is out of range"));
            }
            if let Some(upper) = backing_upper {
                if backing_end > upper {
                    return Err(format!("{label}.backingEndTimeMs is after the next line"));
                }
            }
            if let Some(backing_time) = line.backing_time_ms {
                if backing_end < backing_time {
                    return Err(format!("{label}.backingEndTimeMs precedes backingTimeMs"));
                }
            }
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Conversion to the internal millisecond model
// ---------------------------------------------------------------------------

fn to_core_words(words: Option<&Vec<DocWord>>) -> Vec<CoreWordV2> {
    words
        .map(|list| {
            list.iter()
                .map(|word| CoreWordV2 {
                    text: word.text.clone(),
                    start_ms: word.time_ms,
                    duration_ms: word.duration_ms,
                })
                .collect()
        })
        .unwrap_or_default()
}

fn exclude_backing_words(combined: &[CoreWordV2], backing: &[CoreWordV2]) -> Vec<CoreWordV2> {
    let mut remaining_backing: Vec<&CoreWordV2> = backing.iter().collect();
    let mut main = Vec::new();
    for word in combined {
        if let Some(position) = remaining_backing.iter().position(|candidate| {
            candidate.text == word.text
                && candidate.start_ms == word.start_ms
                && candidate.duration_ms == word.duration_ms
        }) {
            remaining_backing.remove(position);
        } else {
            main.push(word.clone());
        }
    }
    main
}

/// Convert a validated document into `CoreLineV2` following the same invariants
/// as the other sources: `words` holds all timed words, `main_words` the lead
/// vocal and `backing_words` the backing vocal.
pub(crate) fn document_to_lines(doc: &LyricsDocumentV1) -> Vec<CoreLineV2> {
    let mut out = Vec::with_capacity(doc.lines.len());
    for (index, raw) in doc.lines.iter().enumerate() {
        let next_start = doc.lines.get(index + 1).map(|line| line.time_ms);
        let end_ms = raw
            .end_time_ms
            .unwrap_or_else(|| next_start.unwrap_or_else(|| raw.time_ms.saturating_add(4000)));
        let mut line = CoreLineV2::new(
            raw.time_ms,
            raw.text.clone(),
            raw.romaji.clone().unwrap_or_default(),
        );
        line.end_ms = end_ms.max(raw.time_ms);
        let combined = to_core_words(raw.words.as_ref());
        let main = to_core_words(raw.main_words.as_ref());
        let backing = to_core_words(raw.backing_words.as_ref());
        let main_words = if !main.is_empty() {
            main
        } else if !combined.is_empty() && backing.is_empty() {
            combined.clone()
        } else if !combined.is_empty() {
            exclude_backing_words(&combined, &backing)
        } else {
            Vec::new()
        };
        let words = if !combined.is_empty() {
            combined
        } else if !main_words.is_empty() || !backing.is_empty() {
            let mut merged = main_words.clone();
            merged.extend(backing.iter().cloned());
            merged.sort_by_key(|word| word.start_ms);
            merged
        } else {
            Vec::new()
        };
        line.words = words;
        line.main_words = main_words;
        line.backing_words = backing;
        line.backing_text = raw.backing_text.clone();
        line.backing_start_ms = raw.backing_time_ms;
        line.backing_end_ms = raw.backing_end_time_ms;
        line.backing_is_suffix = raw.backing_is_suffix.unwrap_or(false);
        out.push(line);
    }
    out
}

// ---------------------------------------------------------------------------
// Lookup parsing + HTTP
// ---------------------------------------------------------------------------

/// Parse and validate a lookup JSON body. Returns `None` for no match, invalid
/// JSON, invalid documents or oversized payloads.
pub(crate) fn parse_lookup_response(
    body: &str,
    fallback_title: &str,
    fallback_artist: &str,
) -> Option<CommunityTrack> {
    if body.len() > COMMUNITY_MAX_RESPONSE_BYTES {
        return None;
    }
    let response: LookupResponse = serde_json::from_str(body).ok()?;
    let matched = response.matched?;
    let doc = matched.document.as_ref()?;
    if doc.lines.is_empty() {
        return None;
    }
    let duration_ms = matched.track.duration_ms.unwrap_or(0).max(0);
    validate_lyrics_document(doc, duration_ms).ok()?;
    let title = if matched.track.title.trim().is_empty() {
        fallback_title.to_string()
    } else {
        matched.track.title
    };
    let artist = if matched.track.artist.trim().is_empty() {
        fallback_artist.to_string()
    } else {
        matched.track.artist
    };
    let meta = CommunityMeta {
        lyric_id: matched.lyric_id,
        revision_id: matched.revision_id,
        language: doc.language.clone(),
        has_word_timings: matched.has_word_timings,
        license: matched.license,
        web_url: matched.web_url,
        updated_at: matched.updated_at,
    };
    Some(CommunityTrack {
        parsed: ParsedTrack {
            title,
            artist,
            lines: document_to_lines(doc),
        },
        meta,
    })
}

/// Perform one lookup against a prepared client. Never panics or throws.
pub(crate) fn lookup_community(
    client: &reqwest::blocking::Client,
    base_url: &str,
    title: &str,
    artist: &str,
) -> Option<CommunityTrack> {
    if title.trim().is_empty() {
        return None;
    }
    let url = build_lookup_url(base_url, title, artist);
    let response = client
        .get(&url)
        .header("Accept", "application/json")
        .send()
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    if response
        .content_length()
        .map(|length| length as usize > COMMUNITY_MAX_RESPONSE_BYTES)
        .unwrap_or(false)
    {
        return None;
    }
    let body = response.text().ok()?;
    parse_lookup_response(&body, title, artist)
}

/// Fetch community lyrics with the 1500 ms deadline required by D-09/CORE-04.
pub(crate) fn fetch_community(artist: &str, title: &str, base_url: &str) -> Option<CommunityTrack> {
    let client = build_client(community_timeout())?;
    lookup_community(&client, base_url, title, artist)
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    /// One-shot loopback HTTP server used as a local mock community backend.
    pub(crate) struct MockServer {
        pub(crate) base_url: String,
        pub(crate) request_line: mpsc::Receiver<String>,
        pub(crate) handle: Option<thread::JoinHandle<()>>,
    }

    impl MockServer {
        pub(crate) fn join(&mut self) {
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        }
    }

    pub(crate) fn spawn_mock_server(
        status: &'static str,
        body: String,
        delay_ms: u64,
    ) -> MockServer {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback mock server");
        let port = listener.local_addr().expect("mock server addr").port();
        let (tx, rx) = mpsc::channel();
        let handle = thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buffer = [0u8; 4096];
                let read = stream.read(&mut buffer).unwrap_or(0);
                let request = String::from_utf8_lossy(&buffer[..read]).to_string();
                let first_line = request.lines().next().unwrap_or("").to_string();
                let _ = tx.send(first_line);
                if delay_ms > 0 {
                    thread::sleep(Duration::from_millis(delay_ms));
                }
                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
            }
        });
        MockServer {
            base_url: format!("http://127.0.0.1:{port}"),
            request_line: rx,
            handle: Some(handle),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::spawn_mock_server;
    use super::*;

    fn valid_match_json() -> serde_json::Value {
        serde_json::json!({
            "match": {
                "lyricId": "lyr-1",
                "revisionId": "rev-1",
                "track": { "id": "t_1", "title": "Hati-Hati di Jalan", "artist": "Tulus", "durationMs": 200000, "slug": "tulus-hati-hati-di-jalan" },
                "language": "id",
                "kind": "original",
                "hasWordTimings": true,
                "hasTranslation": false,
                "translationLanguages": [],
                "quality": { "wordLevel": true, "translationComplete": true, "reviewed": true },
                "document": {
                    "schemaVersion": 1,
                    "language": "id",
                    "lines": [
                        {
                            "timeMs": 10000,
                            "endTimeMs": 14000,
                            "text": "line one",
                            "romaji": "line one",
                            "words": [
                                { "text": "line", "timeMs": 10000, "durationMs": 500 },
                                { "text": "one", "timeMs": 10500, "durationMs": 400 }
                            ],
                            "mainWords": [
                                { "text": "line", "timeMs": 10000, "durationMs": 500 },
                                { "text": "one", "timeMs": 10500, "durationMs": 400 }
                            ],
                            "backingText": "echo",
                            "backingTimeMs": 11500,
                            "backingEndTimeMs": 13000,
                            "backingIsSuffix": true,
                            "backingWords": [
                                { "text": "echo", "timeMs": 11500, "durationMs": 800 }
                            ]
                        },
                        {
                            "timeMs": 20000,
                            "endTimeMs": 24000,
                            "text": "line two",
                            "romaji": "line two",
                            "words": [
                                { "text": "line", "timeMs": 20000, "durationMs": 500 },
                                { "text": "two", "timeMs": 20500, "durationMs": 400 }
                            ]
                        }
                    ]
                },
                "translations": [],
                "source": "community",
                "license": "CC-BY-SA-4.0",
                "webUrl": "https://notchlyrics.mrr.my.id/community/tracks/tulus-hati-hati-di-jalan",
                "updatedAt": "2026-12-19T10:00:00Z"
            },
            "candidates": []
        })
    }

    fn doc_from(value: &serde_json::Value) -> LyricsDocumentV1 {
        serde_json::from_value(value.clone()).expect("fixture document deserializes")
    }

    #[test]
    fn test_lookup_url_encoding_and_base() {
        assert_eq!(
            build_lookup_url("https://staging.example.test/", "A B", "C&D"),
            "https://staging.example.test/api/v1/lyrics/lookup?title=A%20B&artist=C%26D"
        );
        assert_eq!(
            build_lookup_url(DEFAULT_COMMUNITY_BASE_URL, "Hati-Hati di Jalan", "Tulus"),
            "https://notchlyrics.mrr.my.id/community/api/v1/lyrics/lookup?title=Hati-Hati%20di%20Jalan&artist=Tulus"
        );
        assert_eq!(community_timeout(), Duration::from_millis(1500));
        assert_eq!(COMMUNITY_SOFT_TTL_MS, 7 * 24 * 60 * 60 * 1000);
    }

    #[test]
    fn test_parse_lookup_response_maps_document_to_core_lines() {
        let body = valid_match_json().to_string();
        let found =
            parse_lookup_response(&body, "fallback", "fallback artist").expect("valid response");
        assert_eq!(found.parsed.title, "Hati-Hati di Jalan");
        assert_eq!(found.parsed.artist, "Tulus");
        assert_eq!(found.meta.revision_id, "rev-1");
        assert_eq!(found.meta.lyric_id, "lyr-1");
        assert_eq!(found.meta.language, "id");
        assert!(found.meta.has_word_timings);
        assert_eq!(found.meta.license.as_deref(), Some("CC-BY-SA-4.0"));
        assert!(found
            .meta
            .web_url
            .as_deref()
            .unwrap_or("")
            .ends_with("/tracks/tulus-hati-hati-di-jalan"));
        assert_eq!(
            found.meta.updated_at.as_deref(),
            Some("2026-12-19T10:00:00Z")
        );

        assert_eq!(found.parsed.lines.len(), 2);
        let first = &found.parsed.lines[0];
        assert_eq!(first.start_ms, 10000);
        assert_eq!(first.end_ms, 14000);
        assert_eq!(first.text, "line one");
        assert_eq!(first.romaji, "line one");
        assert_eq!(first.words.len(), 2);
        assert_eq!(first.words[0].text, "line");
        assert_eq!(first.words[0].start_ms, 10000);
        assert_eq!(first.words[0].duration_ms, 500);
        assert_eq!(first.main_words.len(), 2);
        assert_eq!(first.backing_text.as_deref(), Some("echo"));
        assert_eq!(first.backing_start_ms, Some(11500));
        assert_eq!(first.backing_end_ms, Some(13000));
        assert!(first.backing_is_suffix);
        assert_eq!(first.backing_words.len(), 1);
        assert_eq!(first.backing_words[0].text, "echo");
        let second = &found.parsed.lines[1];
        assert_eq!(second.start_ms, 20000);
        assert_eq!(second.main_words.len(), 2);
        assert!(second.backing_text.is_none() && second.backing_words.is_empty());
    }

    #[test]
    fn test_parse_lookup_response_missing_track_uses_query_fallback() {
        let mut value = valid_match_json();
        value["match"]["track"] = serde_json::json!({});
        let found = parse_lookup_response(&value.to_string(), "Query Title", "Query Artist")
            .expect("valid response");
        assert_eq!(found.parsed.title, "Query Title");
        assert_eq!(found.parsed.artist, "Query Artist");
    }

    #[test]
    fn test_parse_lookup_response_handles_absent_or_null_match() {
        assert!(parse_lookup_response("{\"match\":null,\"candidates\":[]}", "t", "a").is_none());
        assert!(parse_lookup_response("{}", "t", "a").is_none());
        assert!(parse_lookup_response("not json", "t", "a").is_none());
        assert!(parse_lookup_response("[]", "t", "a").is_none());
        let mut empty_doc = valid_match_json();
        empty_doc["match"]["document"]["lines"] = serde_json::json!([]);
        assert!(
            parse_lookup_response(&empty_doc.to_string(), "t", "a").is_none(),
            "empty documents are ignored"
        );
    }

    #[test]
    fn test_strict_document_deserialization_rejects_unknown_and_mistyped_fields() {
        // Unknown top-level field in the document.
        let mut value = valid_match_json();
        value["match"]["document"]["extra"] = serde_json::json!(true);
        assert!(parse_lookup_response(&value.to_string(), "t", "a").is_none());

        // Unknown line field.
        let mut value = valid_match_json();
        value["match"]["document"]["lines"][0]["unknown"] = serde_json::json!(1);
        assert!(parse_lookup_response(&value.to_string(), "t", "a").is_none());

        // Unknown word field.
        let mut value = valid_match_json();
        value["match"]["document"]["lines"][0]["words"][0]["confidence"] = serde_json::json!(0.9);
        assert!(parse_lookup_response(&value.to_string(), "t", "a").is_none());

        // Missing required fields.
        let mut value = valid_match_json();
        value["match"]["document"]["lines"][1]
            .as_object_mut()
            .unwrap()
            .remove("timeMs");
        assert!(parse_lookup_response(&value.to_string(), "t", "a").is_none());

        // Floats are not integers.
        let mut value = valid_match_json();
        value["match"]["document"]["lines"][0]["timeMs"] = serde_json::json!(10000.5);
        assert!(parse_lookup_response(&value.to_string(), "t", "a").is_none());

        // backingIsSuffix must be a boolean.
        let mut value = valid_match_json();
        value["match"]["document"]["lines"][0]["backingIsSuffix"] = serde_json::json!("yes");
        assert!(parse_lookup_response(&value.to_string(), "t", "a").is_none());

        // Additive fields in the envelope are tolerated.
        let mut value = valid_match_json();
        value["match"]["newEnvelopeField"] = serde_json::json!("ok");
        assert!(parse_lookup_response(&value.to_string(), "t", "a").is_some());
    }

    #[test]
    fn test_validate_lyrics_document_rules() {
        let doc_json = valid_match_json()["match"]["document"].clone();
        assert!(validate_lyrics_document(&doc_from(&doc_json), 200000).is_ok());

        let cases: Vec<(&str, Box<dyn Fn(&mut serde_json::Value)>)> = vec![
            (
                "schemaVersion other than 1",
                Box::new(|doc| doc["schemaVersion"] = serde_json::json!(2)),
            ),
            (
                "invalid language tag",
                Box::new(|doc| doc["language"] = serde_json::json!("id_ID")),
            ),
            (
                "equal line times",
                Box::new(|doc| doc["lines"][1]["timeMs"] = serde_json::json!(10000)),
            ),
            (
                "decreasing line times",
                Box::new(|doc| doc["lines"][1]["timeMs"] = serde_json::json!(9000)),
            ),
            (
                "line text with newline",
                Box::new(|doc| doc["lines"][0]["text"] = serde_json::json!("two\nlines")),
            ),
            (
                "line text with control character",
                Box::new(|doc| doc["lines"][0]["text"] = serde_json::json!("bad\u{0001}")),
            ),
            (
                "endTimeMs equal to timeMs",
                Box::new(|doc| doc["lines"][0]["endTimeMs"] = serde_json::json!(10000)),
            ),
            (
                "endTimeMs beyond track duration + 5000",
                Box::new(|doc| doc["lines"][1]["endTimeMs"] = serde_json::json!(205001)),
            ),
            (
                "word duration below 50 ms",
                Box::new(|doc| doc["lines"][0]["words"][0]["durationMs"] = serde_json::json!(49)),
            ),
            (
                "overlapping words",
                Box::new(|doc| doc["lines"][0]["words"][1]["timeMs"] = serde_json::json!(10400)),
            ),
            (
                "word before line start",
                Box::new(|doc| doc["lines"][0]["words"][0]["timeMs"] = serde_json::json!(9999)),
            ),
            (
                "word beyond line end + 5000",
                Box::new(|doc| {
                    doc["lines"][0]["words"][1]["timeMs"] = serde_json::json!(19001);
                    doc["lines"][0]["words"][1]["durationMs"] = serde_json::json!(500);
                }),
            ),
            (
                "empty word text",
                Box::new(|doc| doc["lines"][0]["words"][0]["text"] = serde_json::json!(" ")),
            ),
            (
                "backingTimeMs before line start",
                Box::new(|doc| doc["lines"][0]["backingTimeMs"] = serde_json::json!(9999)),
            ),
            (
                "backingTimeMs after next line",
                Box::new(|doc| {
                    doc["lines"][0]["backingTimeMs"] = serde_json::json!(20001);
                    doc["lines"][0]["backingEndTimeMs"] = serde_json::json!(20100);
                    doc["lines"][0]
                        .as_object_mut()
                        .unwrap()
                        .remove("backingWords");
                }),
            ),
            (
                "backingEndTimeMs before backingTimeMs",
                Box::new(|doc| {
                    doc["lines"][0]["backingEndTimeMs"] = serde_json::json!(11000);
                    doc["lines"][0]
                        .as_object_mut()
                        .unwrap()
                        .remove("backingWords");
                }),
            ),
            (
                "backing text with newline",
                Box::new(|doc| doc["lines"][0]["backingText"] = serde_json::json!("a\nb")),
            ),
        ];
        for (name, mutate) in cases {
            let mut doc_json = doc_json.clone();
            mutate(&mut doc_json);
            let doc: LyricsDocumentV1 = serde_json::from_value(doc_json)
                .unwrap_or_else(|_| panic!("fixture must still deserialize for case: {name}"));
            assert!(
                validate_lyrics_document(&doc, 200000).is_err(),
                "expected validation failure for case: {name}"
            );
        }

        // Boundaries that must pass.
        let mut at_limit = doc_json.clone();
        at_limit["lines"][1]["endTimeMs"] = serde_json::json!(205000);
        assert!(validate_lyrics_document(&doc_from(&at_limit), 200000).is_ok());
        let mut touching = doc_json.clone();
        touching["lines"][0]["words"][1]["timeMs"] = serde_json::json!(10500);
        assert!(validate_lyrics_document(&doc_from(&touching), 200000).is_ok());
        let mut no_duration = doc_json.clone();
        no_duration["lines"][1]["endTimeMs"] = serde_json::json!(500000);
        assert!(validate_lyrics_document(&doc_from(&no_duration), 0).is_ok());
        let mut instrumental = doc_json.clone();
        instrumental["lines"] = serde_json::json!([{ "timeMs": 1000, "text": "" }]);
        assert!(validate_lyrics_document(&doc_from(&instrumental), 200000).is_ok());
    }

    #[test]
    fn test_validate_document_limits() {
        let mut too_many = serde_json::json!({ "schemaVersion": 1, "language": "en", "lines": [] });
        let lines: Vec<serde_json::Value> = (0..1001)
            .map(|index| serde_json::json!({ "timeMs": index * 1000, "text": "" }))
            .collect();
        too_many["lines"] = serde_json::json!(lines);
        assert!(validate_lyrics_document(&doc_from(&too_many), 0).is_err());

        let huge = serde_json::json!({
            "schemaVersion": 1,
            "language": "en",
            "lines": [{ "timeMs": 0, "text": "a".repeat(600 * 1024) }]
        });
        assert!(validate_lyrics_document(&doc_from(&huge), 0).is_err());
    }

    #[test]
    fn test_message_document_without_words_or_backing_keeps_safe_defaults() {
        let found = parse_lookup_response(
            &serde_json::json!({
                "match": {
                    "revisionId": "rev-line",
                    "track": { "title": "T", "artist": "A", "durationMs": 100000 },
                    "document": {
                        "schemaVersion": 1,
                        "language": "en",
                        "lines": [{ "timeMs": 1000, "text": "plain line" }]
                    }
                },
                "candidates": []
            })
            .to_string(),
            "T",
            "A",
        )
        .expect("line-level document accepted");
        let line = &found.parsed.lines[0];
        assert_eq!(line.start_ms, 1000);
        assert_eq!(
            line.end_ms, 5000,
            "missing endTimeMs defaults to start + 4000"
        );
        assert!(
            line.words.is_empty() && line.main_words.is_empty() && line.backing_words.is_empty()
        );
        assert!(line.backing_text.is_none() && line.backing_start_ms.is_none());
        assert!(!line.backing_is_suffix);
        assert!(!found.meta.has_word_timings);
    }

    #[test]
    fn test_combined_words_without_main_words_excludes_backing() {
        let doc: LyricsDocumentV1 = serde_json::from_value(serde_json::json!({
            "schemaVersion": 1,
            "language": "en",
            "lines": [{
                "timeMs": 1000,
                "endTimeMs": 4000,
                "text": "hello world",
                "words": [
                    { "text": "hello", "timeMs": 1000, "durationMs": 300 },
                    { "text": "world", "timeMs": 1300, "durationMs": 300 },
                    { "text": "echo", "timeMs": 2000, "durationMs": 400 }
                ],
                "backingText": "echo",
                "backingTimeMs": 2000,
                "backingEndTimeMs": 2600,
                "backingIsSuffix": true,
                "backingWords": [{ "text": "echo", "timeMs": 2000, "durationMs": 400 }]
            }]
        }))
        .unwrap();
        let lines = document_to_lines(&doc);
        assert_eq!(lines[0].words.len(), 3);
        assert_eq!(lines[0].main_words.len(), 2);
        assert_eq!(lines[0].main_words[1].text, "world");
        assert_eq!(lines[0].backing_words.len(), 1);
    }

    #[test]
    fn test_lookup_community_over_loopback_server() {
        let mut server = spawn_mock_server("200 OK", valid_match_json().to_string(), 0);
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_millis(1500))
            .no_proxy()
            .build()
            .unwrap();
        let found = lookup_community(&client, &server.base_url, "Hati-Hati di Jalan", "Tulus")
            .expect("loopback lookup succeeds");
        assert_eq!(found.meta.revision_id, "rev-1");
        let request_line = server
            .request_line
            .recv_timeout(Duration::from_secs(2))
            .unwrap();
        assert!(
            request_line.starts_with(
                "GET /api/v1/lyrics/lookup?title=Hati-Hati%20di%20Jalan&artist=Tulus "
            ),
            "unexpected request line: {request_line}"
        );
        server.join();
    }

    #[test]
    fn test_lookup_community_handles_http_error_and_timeout() {
        let mut server = spawn_mock_server(
            "500 Internal Server Error",
            "{\"error\":\"boom\"}".to_string(),
            0,
        );
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_millis(1500))
            .no_proxy()
            .build()
            .unwrap();
        assert!(lookup_community(&client, &server.base_url, "Song", "Artist").is_none());
        server.join();

        let mut slow_server = spawn_mock_server("200 OK", valid_match_json().to_string(), 400);
        let fast_client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_millis(80))
            .no_proxy()
            .build()
            .unwrap();
        let started = std::time::Instant::now();
        assert!(lookup_community(&fast_client, &slow_server.base_url, "Song", "Artist").is_none());
        assert!(
            started.elapsed() < Duration::from_millis(380),
            "timeout must cut the request short"
        );
        slow_server.join();

        // A closed port fails fast and returns None.
        let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_url = format!("http://127.0.0.1:{}", closed.local_addr().unwrap().port());
        drop(closed);
        assert!(lookup_community(&client, &closed_url, "Song", "Artist").is_none());
        assert!(lookup_community(&client, "http://127.0.0.1:1", "", "Artist").is_none());
    }

    #[test]
    fn test_fetch_community_builds_deadline_client_and_parses_loopback() {
        let mut server = spawn_mock_server("200 OK", valid_match_json().to_string(), 0);
        let found = fetch_community("Tulus", "Hati-Hati di Jalan", &server.base_url)
            .expect("fetch_community succeeds against loopback");
        assert_eq!(found.parsed.lines.len(), 2);
        let request_line = server
            .request_line
            .recv_timeout(Duration::from_secs(2))
            .unwrap();
        assert!(request_line.contains("title=Hati-Hati%20di%20Jalan"));
        server.join();
    }
}
