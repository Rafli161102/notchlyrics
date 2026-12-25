//! LRC, enhanced LRC and NetEase YRC parsing helpers.

use crate::types::{CoreLineV2, CoreWordV2};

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
            (
                s.trim().parse::<i64>().ok()?,
                padded.parse::<i64>().unwrap_or(0),
            )
        }
        None => (sec_str.trim().parse::<i64>().ok()?, 0),
    };
    let text = strip_word_tags(&line[close + 1..]);
    Some(((mins * 60 + secs) * 1000 + frac_ms, text))
}

/// Parse a full synced LRC document into sorted (start_ms, text) pairs.
pub(crate) fn parse_lrc(lyrics: &str) -> Vec<(i64, String)> {
    let mut out: Vec<(i64, String)> = lyrics.lines().filter_map(parse_lrc_line).collect();
    out.sort_by_key(|(ms, _)| *ms);
    out
}

/// Plain (unsynced) lyrics have no timing: estimate 4 seconds per line.
pub(crate) fn plain_lines(plain: &str) -> Vec<(i64, String)> {
    plain
        .lines()
        .enumerate()
        .map(|(i, l)| (i as i64 * 4000, l.trim().to_string()))
        .filter(|(_, t)| !t.is_empty())
        .collect()
}

fn parse_lrc_timestamp(tag: &str) -> Option<i64> {
    let (minutes, seconds) = tag.split_once(':')?;
    let minutes = minutes.trim().parse::<i64>().ok()?;
    let (seconds, millis) = match seconds.trim().split_once('.') {
        Some((seconds, fraction)) => {
            let digits: String = fraction.chars().take(3).collect();
            let padded = format!("{:0<3}", digits);
            (
                seconds.trim().parse::<i64>().ok()?,
                padded.parse::<i64>().ok()?,
            )
        }
        None => (seconds.trim().parse::<i64>().ok()?, 0),
    };
    Some(
        minutes
            .saturating_mul(60_000)
            .saturating_add(seconds.saturating_mul(1000))
            .saturating_add(millis),
    )
}

fn strip_enhanced_time_tags(text: &str) -> String {
    let mut output = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch != '<' {
            output.push(ch);
            continue;
        }
        let mut tag = String::new();
        let mut closed = false;
        for next in chars.by_ref() {
            if next == '>' {
                closed = true;
                break;
            }
            tag.push(next);
        }
        if !closed || parse_lrc_timestamp(&tag).is_none() {
            output.push('<');
            output.push_str(&tag);
            if closed {
                output.push('>');
            }
        }
    }
    output.trim().to_string()
}

fn split_main_backing(text: &str) -> (String, Option<String>, bool) {
    let trimmed = text.trim();
    let lower = trimmed.to_ascii_lowercase();
    if let Some(open) = lower.find("[bg:") {
        if let Some(relative_close) = trimmed[open + 4..].find(']') {
            let close = open + 4 + relative_close;
            let backing = trimmed[open + 4..close].trim();
            if !backing.is_empty() {
                let mut main = String::with_capacity(trimmed.len());
                main.push_str(&trimmed[..open]);
                main.push_str(&trimmed[close + 1..]);
                let is_suffix = open as f64 / trimmed.len().max(1) as f64 >= 0.42;
                return (
                    main.split_whitespace().collect::<Vec<_>>().join(" "),
                    Some(backing.to_string()),
                    is_suffix,
                );
            }
        }
    }
    if let (Some(open), Some(close)) = (lower.find("<bg>"), lower.find("</bg>")) {
        if close >= open + 4 {
            let backing = trimmed[open + 4..close].trim();
            if !backing.is_empty() {
                let mut main = String::with_capacity(trimmed.len());
                main.push_str(&trimmed[..open]);
                main.push_str(&trimmed[close + 5..]);
                let is_suffix = open as f64 / trimmed.len().max(1) as f64 >= 0.42;
                return (
                    main.split_whitespace().collect::<Vec<_>>().join(" "),
                    Some(backing.to_string()),
                    is_suffix,
                );
            }
        }
    }
    let Some(open) = trimmed.find('(') else {
        return (trimmed.to_string(), None, false);
    };
    let Some(relative_close) = trimmed[open + 1..].find(')') else {
        return (trimmed.to_string(), None, false);
    };
    let close = open + 1 + relative_close;
    let backing = trimmed[open + 1..close].trim();
    let before = trimmed[..open].trim();
    let after = trimmed[close + 1..].trim();
    let suffix = after
        .chars()
        .all(|c| matches!(c, '.' | ',' | '!' | '?' | '~' | '♪' | '"'));
    let whole_line = before.is_empty() && after.is_empty();
    let metadata = matches!(
        backing.to_ascii_lowercase().as_str(),
        "x2" | "x3"
            | "x4"
            | "2x"
            | "3x"
            | "4x"
            | "instrumental"
            | "intro"
            | "outro"
            | "verse"
            | "chorus"
            | "bridge"
            | "solo"
    );
    let adlib = matches!(
        backing.to_ascii_lowercase().as_str(),
        "oh" | "ooh" | "yeah" | "yea" | "ah" | "uh" | "hey" | "la" | "na" | "ha" | "yo"
    );
    if backing.is_empty() || metadata || !(whole_line || suffix || adlib) {
        return (trimmed.to_string(), None, false);
    }

    let mut main = String::with_capacity(trimmed.len());
    main.push_str(&trimmed[..open]);
    main.push_str(&trimmed[close + 1..]);
    let main = main.split_whitespace().collect::<Vec<_>>().join(" ");
    let is_suffix = !main.is_empty() && (suffix || open > 0);
    (main, Some(backing.to_string()), is_suffix)
}

fn enhanced_words(body: &str, line_end: i64) -> Vec<CoreWordV2> {
    let mut result = Vec::new();
    let mut cursor = 0;
    while let Some(open_rel) = body[cursor..].find('<') {
        let open = cursor + open_rel;
        let Some(close_rel) = body[open + 1..].find('>') else {
            break;
        };
        let close = open + 1 + close_rel;
        let Some(start_ms) = parse_lrc_timestamp(&body[open + 1..close]) else {
            cursor = close + 1;
            continue;
        };
        let text_start = close + 1;
        let next_open = body[text_start..]
            .find('<')
            .map(|rel| text_start + rel)
            .unwrap_or(body.len());
        let text = body[text_start..next_open].trim();
        if !text.is_empty() {
            let next_time = if next_open < body.len() {
                body[next_open + 1..]
                    .find('>')
                    .and_then(|rel| parse_lrc_timestamp(&body[next_open + 1..next_open + 1 + rel]))
                    .unwrap_or(line_end)
            } else {
                line_end
            };
            result.push(CoreWordV2 {
                text: text.to_string(),
                start_ms,
                duration_ms: next_time.saturating_sub(start_ms).max(1),
            });
        }
        cursor = next_open;
        if cursor >= body.len() {
            break;
        }
    }
    result
}

pub(crate) fn partition_parenthetical_words(words: Vec<CoreWordV2>) -> (Vec<CoreWordV2>, Vec<CoreWordV2>) {
    let mut main = Vec::new();
    let mut backing = Vec::new();
    let mut in_backing = false;
    for word in words {
        let mut segments: Vec<(String, bool)> = Vec::new();
        let mut segment = String::new();
        let mut segment_is_backing = in_backing;
        for ch in word.text.chars() {
            match ch {
                '(' | ')' => {
                    if !segment.trim().is_empty() {
                        segments.push((segment.trim().to_string(), segment_is_backing));
                    }
                    segment.clear();
                    in_backing = ch == '(';
                    segment_is_backing = in_backing;
                }
                _ => segment.push(ch),
            }
        }
        if !segment.trim().is_empty() {
            segments.push((segment.trim().to_string(), segment_is_backing));
        }
        let total_chars: i64 = segments.iter().map(|(text, _)| text.chars().count() as i64).sum();
        let mut cursor = word.start_ms;
        let mut remaining_duration = word.duration_ms.max(0);
        let mut remaining_chars = total_chars.max(1);
        for (index, (text, is_backing)) in segments.iter().enumerate() {
            let chars = text.chars().count() as i64;
            let duration = if index + 1 == segments.len() {
                remaining_duration
            } else {
                (remaining_duration * chars / remaining_chars).max(0)
            };
            let part = CoreWordV2 {
                text: text.clone(),
                start_ms: cursor,
                duration_ms: duration,
            };
            if *is_backing {
                backing.push(part);
            } else {
                main.push(part);
            }
            cursor = cursor.saturating_add(duration);
            remaining_duration = remaining_duration.saturating_sub(duration);
            remaining_chars = remaining_chars.saturating_sub(chars);
        }
    }
    (main, backing)
}

/// Parse synced LRC/Enhanced LRC while retaining source word timestamps and backing vocals.
pub(crate) fn parse_lrc_detailed(lyrics: &str) -> Vec<CoreLineV2> {
    let mut lines = Vec::new();
    for raw in lyrics.lines() {
        let raw = raw.trim();
        if !raw.starts_with('[') {
            continue;
        }
        let Some(close) = raw.find(']') else { continue };
        let Some(start_ms) = parse_lrc_timestamp(&raw[1..close]) else {
            continue;
        };
        let body = &raw[close + 1..];
        let (main_text, backing_text, backing_is_suffix) =
            split_main_backing(&strip_enhanced_time_tags(body));
        if main_text.is_empty() && backing_text.is_none() {
            continue;
        }
        let mut line = CoreLineV2::new(start_ms, main_text, String::new());
        line.backing_text = backing_text;
        line.backing_is_suffix = backing_is_suffix;
        let words = enhanced_words(body, line.end_ms);
        if line.backing_text.is_some() {
            let (main_words, backing_words) = partition_parenthetical_words(words);
            line.set_main_words(main_words);
            line.backing_words = backing_words;
        } else {
            line.set_main_words(words);
        }
        lines.push(line);
    }
    lines.sort_by_key(|line| line.start_ms);
    lines
}

/// Parse NetEase YRC while preserving word offsets and durations.
pub(crate) fn parse_yrc_detailed(yrc: &str) -> Vec<CoreLineV2> {
    const CREDITS: [&str; 11] = [
        "作词",
        "作曲",
        "编曲",
        "制作人",
        "混音",
        "母带",
        "和声",
        "吉他",
        "贝斯",
        "鼓",
        "录音",
    ];
    let mut out = Vec::new();
    for raw in yrc.lines() {
        let raw = raw.trim();
        if raw.is_empty() || raw.starts_with('{') || !raw.starts_with('[') {
            continue;
        }
        let Some(close) = raw.find(']') else { continue };
        let Some((start, duration)) = raw[1..close].split_once(',') else {
            continue;
        };
        let Ok(start_ms) = start.trim().parse::<i64>() else {
            continue;
        };
        let Ok(line_duration) = duration.trim().parse::<i64>() else {
            continue;
        };
        let body = &raw[close + 1..];
        let mut words = Vec::new();
        let mut combined_text = String::new();
        let mut cursor = 0;
        while let Some(open_rel) = body[cursor..].find('(') {
            let open = cursor + open_rel;
            let Some(close_rel) = body[open + 1..].find(')') else {
                break;
            };
            let word_tag_close = open + 1 + close_rel;
            let parts: Vec<&str> = body[open + 1..word_tag_close].split(',').collect();
            if parts.len() < 2 {
                cursor = word_tag_close + 1;
                continue;
            }
            let (Ok(word_start), Ok(word_duration)) = (
                parts[0].trim().parse::<i64>(),
                parts[1].trim().parse::<i64>(),
            ) else {
                cursor = word_tag_close + 1;
                continue;
            };
            let text_start = word_tag_close + 1;
            let text_end = body[text_start..]
                .find('(')
                .map(|rel| text_start + rel)
                .unwrap_or(body.len());
            let text = body[text_start..text_end].trim();
            combined_text.push_str(&body[text_start..text_end]);
            if !text.is_empty() {
                let absolute_start = if word_start < start_ms {
                    start_ms.saturating_add(word_start)
                } else {
                    word_start
                };
                words.push(CoreWordV2 {
                    text: text.to_string(),
                    start_ms: absolute_start,
                    duration_ms: word_duration.max(1),
                });
            }
            cursor = text_end;
            if cursor >= body.len() {
                break;
            }
        }
        let combined = combined_text.trim().to_string();
        if combined.trim().is_empty() || CREDITS.iter().any(|credit| combined.starts_with(credit)) {
            continue;
        }
        let (main_text, backing_text, backing_is_suffix) = split_main_backing(&combined);
        let mut line = CoreLineV2::new(start_ms, main_text, String::new());
        line.end_ms = start_ms.saturating_add(line_duration.max(1));
        line.backing_text = backing_text;
        line.backing_is_suffix = backing_is_suffix;
        if line.backing_text.is_some() {
            let (main_words, backing_words) = partition_parenthetical_words(words);
            line.set_main_words(main_words);
            line.backing_words = backing_words;
        } else {
            line.set_main_words(words);
        }
        out.push(line);
    }
    out.sort_by_key(|line| line.start_ms);
    out
}

/// Parse NetEase YRC lines (`[startMs,durMs](offMs,durMs,flag)word...`)
/// into line-level (start_ms, joined text) pairs, skipping credit lines.
#[cfg(test)]
pub(crate) fn parse_yrc(yrc: &str) -> Vec<(i64, String)> {
    const CREDITS: [&str; 11] = [
        "作词",
        "作曲",
        "编曲",
        "制作人",
        "混音",
        "母带",
        "和声",
        "吉他",
        "贝斯",
        "鼓",
        "录音",
    ];
    let mut out = Vec::new();
    for raw in yrc.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('{') || !line.starts_with('[') {
            continue;
        }
        let Some(close) = line.find(']') else {
            continue;
        };
        let header = &line[1..close];
        let Some((start_str, _dur)) = header.split_once(',') else {
            continue;
        };
        let Ok(start_ms) = start_str.trim().parse::<i64>() else {
            continue;
        };
        let body = &line[close + 1..];
        let mut text = String::new();
        let mut rest = body;
        while let Some(open) = rest.find('(') {
            let after = &rest[open + 1..];
            let Some(close2) = after.find(')') else { break };
            let tag = &after[..close2];
            let mut parts = tag.split(',');
            let valid = parts
                .next()
                .map(|p| p.trim().parse::<i64>().is_ok())
                .unwrap_or(false)
                && parts
                    .next()
                    .map(|p| p.trim().parse::<i64>().is_ok())
                    .unwrap_or(false);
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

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
    fn shared_regression_fixture_preserves_lrc_parser_contract() {
        let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/lyrics-regression.json");
        let fixture: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(fixture_path).expect("read shared lyric regression fixture"),
        )
        .expect("parse shared lyric regression fixture");
        let cases = fixture["cases"].as_array().expect("fixture cases array");

        assert!(cases.len() >= 5);
        for case in cases {
            let id = case["id"].as_str().expect("case id");
            let source = case["lrc"].as_str().expect("case LRC");
            let expected = case["expectedLines"].as_array().expect("expected lines");
            let actual = parse_lrc(source);
            assert_eq!(actual.len(), expected.len(), "{id}: line count");
            for (line, expected_line) in actual.iter().zip(expected) {
                assert_eq!(
                    line.0,
                    expected_line["timeMs"]
                        .as_i64()
                        .expect("expected millisecond start"),
                    "{id}: line start"
                );
                assert_eq!(
                    line.1,
                    expected_line["text"].as_str().expect("expected line text"),
                    "{id}: line text"
                );
            }
        }
    }

    #[test]
    fn detailed_lrc_parser_preserves_enhanced_word_times() {
        let parsed = parse_lrc_detailed("[00:01.00]<00:01.00>Hello <00:01.50>world");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].text, "Hello world");
        assert_eq!(parsed[0].words.len(), 2);
        assert_eq!(parsed[0].words[0].start_ms, 1000);
        assert_eq!(parsed[0].words[0].duration_ms, 500);
        assert_eq!(parsed[0].words[1].start_ms, 1500);
    }

    #[test]
    fn detailed_yrc_parser_preserves_word_times_and_line_duration() {
        let parsed = parse_yrc_detailed("[1000,900](1000,400,0)Hello (1400,300,0)world");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].text, "Hello world");
        assert_eq!(parsed[0].end_ms, 1900);
        assert_eq!(parsed[0].words.len(), 2);
        assert_eq!(parsed[0].words[1].start_ms, 1400);
        assert_eq!(parsed[0].words[1].duration_ms, 300);
    }

    #[test]
    fn detailed_parser_and_synthesis_match_shared_fixture_word_floors() {
        let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/lyrics-regression.json");
        let fixture: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(fixture_path).expect("read shared lyric regression fixture"),
        )
        .expect("parse shared lyric regression fixture");
        for case in fixture["cases"].as_array().expect("fixture cases array") {
            let id = case["id"].as_str().expect("case id");
            let mut actual = parse_lrc_detailed(case["lrc"].as_str().expect("case LRC"));
            crate::timing::synthesize_word_timings(&mut actual);
            let expected = case["expectedLines"].as_array().expect("expected lines");
            assert_eq!(actual.len(), expected.len(), "{id}: line count");
            for (line, expected_line) in actual.iter().zip(expected) {
                assert_eq!(
                    line.start_ms,
                    expected_line["timeMs"].as_i64().expect("expected start"),
                    "{id}: line start"
                );
                assert_eq!(
                    line.text,
                    expected_line["text"].as_str().expect("expected text"),
                    "{id}: line text"
                );
                let min_words = expected_line["minimumWords"]
                    .as_u64()
                    .expect("minimum word count") as usize;
                assert!(
                    line.words.len() >= min_words,
                    "{id}: expected at least {min_words} words, got {}",
                    line.words.len()
                );
                assert!(line.words.iter().all(|word| word.duration_ms > 0));
            }
        }
    }

    #[test]
    fn parenthetical_suffix_is_partitioned_as_backing() {
        let mut parsed = parse_lrc_detailed("[00:01.00]Hello world (yeah)");
        crate::timing::synthesize_word_timings(&mut parsed);
        assert_eq!(parsed[0].text, "Hello world");
        assert_eq!(parsed[0].backing_text.as_deref(), Some("yeah"));
        assert!(parsed[0].backing_is_suffix);
        assert!(!parsed[0].backing_words.is_empty());
    }

    #[test]
    fn explicit_backing_markers_survive_lrc_tag_stripping() {
        let bracket = parse_lrc_detailed("[00:01.00]Lead words [bg:echo words]");
        assert_eq!(bracket[0].text, "Lead words");
        assert_eq!(bracket[0].backing_text.as_deref(), Some("echo words"));

        let xml = parse_lrc_detailed("[00:01.00]Lead <bg>echo</bg>");
        assert_eq!(xml[0].text, "Lead");
        assert_eq!(xml[0].backing_text.as_deref(), Some("echo"));
    }
}
