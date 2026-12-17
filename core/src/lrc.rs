//! LRC, enhanced LRC and NetEase YRC parsing helpers.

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

/// Parse NetEase YRC lines (`[startMs,durMs](offMs,durMs,flag)word...`)
/// into line-level (start_ms, joined text) pairs, skipping credit lines.
pub(crate) fn parse_yrc(yrc: &str) -> Vec<(i64, String)> {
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
    fn shared_multilingual_regression_corpus_matches_core_contract() {
        #[derive(serde::Deserialize)]
        struct ExpectedLine {
            start_ms: i64,
            text: String,
        }
        #[derive(serde::Deserialize)]
        struct Fixture {
            id: String,
            lrc: String,
            expected_lines: Vec<ExpectedLine>,
            romanization_input: String,
            expected_romanization: String,
        }

        let fixtures: Vec<Fixture> = serde_json::from_str(include_str!("../../tests/fixtures/lyrics-regression.json"))
            .expect("shared multilingual regression corpus must be valid JSON");

        for fixture in fixtures {
            let parsed = parse_lrc(&fixture.lrc);
            assert_eq!(parsed.len(), fixture.expected_lines.len(), "{} line count", fixture.id);
            for (actual, expected) in parsed.iter().zip(&fixture.expected_lines) {
                assert_eq!(actual.0, expected.start_ms, "{} timestamp", fixture.id);
                assert_eq!(actual.1, expected.text, "{} lyric text", fixture.id);
            }
            let romanized = crate::romanizer::romaji_for(&fixture.romanization_input);
            assert_eq!(romanized, fixture.expected_romanization, "{} romanization", fixture.id);
        }
    }

}
