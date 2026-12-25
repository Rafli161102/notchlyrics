//! Word-level timing synthesis shared by the Rust fetcher and cache.

use crate::types::{CoreLineV2, CoreWordV2};

const FUNCTION_WORDS: &[&str] = &[
    "the", "a", "an", "to", "in", "on", "of", "and", "di", "ke", "yang", "dan", "ni", "no", "wa",
    "ga", "o", "e",
];

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3040..=0x30ff
            | 0x3400..=0x4dbf
            | 0x4e00..=0x9fff
            | 0xf900..=0xfaff
            | 0xac00..=0xd7a3
            | 0x1100..=0x11ff
            | 0x20000..=0x323af
    )
}

fn is_combining_mark(ch: char) -> bool {
    matches!(
        ch as u32,
        0x0300..=0x036f | 0x1ab0..=0x1aff | 0x1dc0..=0x1dff | 0x20d0..=0x20ff | 0xfe20..=0xfe2f
    )
}

fn is_punctuation_or_symbol(ch: char) -> bool {
    ch.is_ascii_punctuation()
        || matches!(
            ch as u32,
            0x2000..=0x206f | 0x2190..=0x2bff | 0x3000..=0x303f | 0xfe10..=0xfe6f | 0x1f300..=0x1faff
        )
}

fn weighted_units(text: &str) -> f64 {
    let cjk = text.chars().filter(|ch| is_cjk(*ch)).count();
    let total = text.chars().count();
    (cjk as f64 * 1.9) + total.saturating_sub(cjk) as f64
}

fn tokenize_words(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let flush = |current: &mut String, tokens: &mut Vec<String>| {
        if !current.is_empty() {
            tokens.push(std::mem::take(current));
        }
    };

    for ch in text.chars() {
        if ch.is_whitespace() {
            flush(&mut current, &mut tokens);
            if let Some(last) = tokens.last_mut() {
                last.push(ch);
            }
        } else if is_cjk(ch) {
            flush(&mut current, &mut tokens);
            tokens.push(ch.to_string());
        } else if is_combining_mark(ch)
            && tokens
                .last()
                .and_then(|token: &String| token.chars().last())
                .map(is_cjk)
                .unwrap_or(false)
        {
            if let Some(last) = tokens.last_mut() {
                last.push(ch);
            }
        } else if is_punctuation_or_symbol(ch)
            && current.is_empty()
            && tokens
                .last()
                .map(|token| token.chars().any(is_cjk))
                .unwrap_or(false)
        {
            if let Some(last) = tokens.last_mut() {
                last.push(ch);
            }
        } else {
            current.push(ch);
        }
    }
    flush(&mut current, &mut tokens);
    tokens
}

fn build_weighted_words(text: &str, start_ms: i64, duration_ms: i64) -> Vec<CoreWordV2> {
    let tokens = tokenize_words(text);
    if tokens.is_empty() {
        return Vec::new();
    }
    let duration = duration_ms.max(1) as f64;
    let weights: Vec<f64> = tokens
        .iter()
        .enumerate()
        .map(|(index, token)| {
            let lower = token.trim().to_lowercase();
            let alpha_numeric = token.chars().filter(|ch| ch.is_alphanumeric()).count() as f64;
            let vowels = token
                .chars()
                .filter(|ch| "aeiouy".contains(ch.to_ascii_lowercase()))
                .count() as f64;
            let pace = if FUNCTION_WORDS.contains(&lower.as_str()) {
                0.74
            } else if index + 1 == tokens.len() {
                1.25
            } else {
                1.0
            };
            (alpha_numeric + vowels * 0.22) * pace
        })
        .map(|weight| weight.max(1.0))
        .collect();
    let mut pauses: Vec<i64> = tokens
        .iter()
        .enumerate()
        .map(|(index, token)| {
            if index + 1 < tokens.len()
                && (token.contains(',')
                    || token.contains(';')
                    || token.contains('、')
                    || token.contains("..."))
            {
                (duration * 0.12).min(240.0).round() as i64
            } else {
                0
            }
        })
        .collect();
    let duration_ms = duration_ms.max(1);
    let total_pauses: i64 = pauses.iter().sum();
    let pause_limit = (duration_ms as f64 * 0.25).round() as i64;
    if total_pauses > pause_limit && total_pauses > 0 {
        let scale = pause_limit as f64 / total_pauses as f64;
        for pause in &mut pauses {
            *pause = (*pause as f64 * scale).round() as i64;
        }
    }
    let active_duration = duration_ms
        .saturating_sub(pauses.iter().sum::<i64>())
        .max(1);
    let minimum_word_duration = ((active_duration / tokens.len() as i64).min(80)).max(1);
    let total_weight = weights.iter().sum::<f64>().max(1.0);
    let word_count = tokens.len();
    let mut cursor = start_ms;
    let mut active_remaining = active_duration;
    let mut result = Vec::with_capacity(word_count);
    for (index, ((text, weight), pause)) in tokens.into_iter().zip(weights).zip(pauses).enumerate()
    {
        let remaining_words = (word_count - index - 1) as i64;
        let minimum_remaining = minimum_word_duration.saturating_mul(remaining_words);
        let max_duration = active_remaining.saturating_sub(minimum_remaining);
        let desired = ((weight / total_weight) * active_duration as f64).round() as i64;
        let word_duration = if index + 1 == word_count {
            active_remaining
        } else {
            desired
                .max(minimum_word_duration)
                .min(max_duration.max(minimum_word_duration))
        }
        .min(active_remaining)
        .max(0);
        result.push(CoreWordV2 {
            text,
            start_ms: cursor,
            duration_ms: word_duration,
        });
        cursor = cursor.saturating_add(word_duration).saturating_add(pause);
        active_remaining = active_remaining.saturating_sub(word_duration);
    }
    result
}

/// Fill missing word and backing timings while leaving source-provided timing intact.
pub(crate) fn synthesize_word_timings(lines: &mut [CoreLineV2]) {
    if lines.is_empty() {
        return;
    }
    let mut unit_rates = Vec::new();
    for pair in lines.windows(2) {
        let gap_ms = pair[1].start_ms.saturating_sub(pair[0].start_ms);
        if !(800..=4500).contains(&gap_ms) {
            continue;
        }
        let units = weighted_units(&pair[0].text);
        if units < 4.0 {
            continue;
        }
        unit_rates.push(((gap_ms as f64 / 1000.0 * 0.82) / units).clamp(0.042, 0.145));
    }
    unit_rates.sort_by(f64::total_cmp);
    let track_rate = unit_rates
        .get(unit_rates.len() / 2)
        .copied()
        .unwrap_or(0.078)
        .clamp(0.048, 0.130);

    for index in 0..lines.len() {
        let line_time = lines[index].start_ms;
        let next_time = lines
            .get(index + 1)
            .map(|line| line.start_ms)
            .unwrap_or_else(|| line_time.saturating_add(4500))
            .max(line_time.saturating_add(500));
        let gap_ms = next_time.saturating_sub(line_time).max(600);
        let units = weighted_units(&lines[index].text);
        let speech_estimate_ms = if lines[index].text.is_empty() {
            0.0
        } else {
            (units * track_rate * 1000.0).max(650.0)
        };
        let breath_margin_ms = if gap_ms >= 4000 {
            1250.0_f64.min(gap_ms as f64 * 0.28)
        } else {
            (gap_ms as f64 * 0.12).clamp(140.0, 380.0)
        };
        let max_window_ms = (gap_ms as f64 - breath_margin_ms).max(500.0);
        let target_span_ms = if gap_ms > 3600 {
            speech_estimate_ms.max(1400.0).min(max_window_ms)
        } else {
            (speech_estimate_ms * 0.96)
                .max(gap_ms as f64 * 0.64)
                .min(max_window_ms)
        };
        let end_ms = if lines[index].end_ms > line_time {
            (lines[index].end_ms - line_time).clamp(500, max_window_ms.round() as i64) as f64
                + line_time as f64
        } else {
            line_time as f64 + target_span_ms
        };
        lines[index].end_ms = (end_ms.round() as i64).min(next_time.saturating_sub(1));

        if lines[index].main_words.is_empty() {
            if lines[index].words.is_empty() {
                lines[index].words = build_weighted_words(
                    &lines[index].text,
                    line_time,
                    lines[index].end_ms.saturating_sub(line_time),
                );
            }
            lines[index].main_words = lines[index].words.clone();
        } else if lines[index].words.is_empty() {
            lines[index].words = lines[index].main_words.clone();
        }

        if let Some(backing_text) = lines[index].backing_text.clone() {
            let backing_units = weighted_units(&backing_text);
            let backing_rate = (track_rate * 1.05).clamp(0.055, 0.115);
            let backing_duration_ms = (backing_units * backing_rate * 1000.0)
                .max(600.0)
                .min(gap_ms as f64 * 0.78);
            let backing_start = lines[index].backing_start_ms.unwrap_or_else(|| {
                if lines[index].backing_is_suffix && !lines[index].text.is_empty() {
                    let main_duration = lines[index].end_ms.saturating_sub(line_time) as f64;
                    let anchor = line_time as f64
                        + (gap_ms as f64 * 0.50).min(550.0_f64.max(main_duration * 0.58));
                    anchor
                        .min(
                            (next_time as f64 - backing_duration_ms - 80.0)
                                .max(line_time as f64 + 350.0),
                        )
                        .round() as i64
                } else {
                    line_time
                }
            });
            let backing_end = lines[index]
                .backing_end_ms
                .unwrap_or_else(|| (backing_start as f64 + backing_duration_ms).round() as i64)
                .min(next_time.saturating_sub(50));
            lines[index].backing_start_ms = Some(backing_start);
            lines[index].backing_end_ms = Some(backing_end.max(backing_start.saturating_add(1)));
            if lines[index].backing_words.is_empty() {
                lines[index].backing_words = build_weighted_words(
                    &backing_text,
                    backing_start,
                    backing_end.saturating_sub(backing_start).max(350),
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokenizes_cjk_per_character_and_preserves_latin_words() {
        assert_eq!(
            tokenize_words("夜に駆ける hello world"),
            vec!["夜", "に", "駆", "け", "る ", "hello ", "world"]
        );
    }

    #[test]
    fn synthesizes_main_and_suffix_backing_windows() {
        let mut lines = vec![
            CoreLineV2 {
                start_ms: 1000,
                end_ms: 3000,
                text: "Hello world".into(),
                backing_text: Some("yeah".into()),
                backing_is_suffix: true,
                ..CoreLineV2::default()
            },
            CoreLineV2 {
                start_ms: 5000,
                text: "次の歌詞".into(),
                ..CoreLineV2::default()
            },
        ];
        synthesize_word_timings(&mut lines);
        assert!(!lines[0].words.is_empty());
        assert!(!lines[0].backing_words.is_empty());
        assert!(lines[0].backing_start_ms.unwrap() > lines[0].start_ms);
        assert!(lines[0].backing_end_ms.unwrap() <= lines[1].start_ms);
        assert!(lines[1].words.iter().all(|word| word.duration_ms > 0));
    }

    #[test]

 
    #[test]
    fn shared_multilanguage_regression_corpus_is_stable() {
        let corpus: serde_json::Value = serde_json::from_str(include_str!(
            "../../tests/fixtures/lyrics-regression.json"
        ))
        .expect("shared regression corpus must be valid JSON");
        let cases = corpus["cases"].as_array().expect("cases array");
        assert!(cases.len() >= 5, "JP/KO/ZH/ID/EN cases are required");
        for case in cases {
            let id = case["id"].as_str().expect("case id");
            let lrc = case["lrc"].as_str().expect("LRC fixture");
            let expected = case["expectedLines"].as_array().expect("expected lines");
            let mut lines = crate::lrc::parse_lrc_detailed(lrc);
            assert_eq!(lines.len(), expected.len(), "{id}: line count");
            synthesize_word_timings(&mut lines);
            for (index, expected_line) in expected.iter().enumerate() {
                let line = &lines[index];
                assert_eq!(line.start_ms, expected_line["timeMs"].as_i64().unwrap(), "{id}: start");
                assert_eq!(line.text, expected_line["text"].as_str().unwrap(), "{id}: text");
                let minimum_words = expected_line["minimumWords"].as_u64().unwrap() as usize;
                assert!(line.words.len() >= minimum_words, "{id}: word count");
                let next_start = lines.get(index + 1).map(|next| next.start_ms).unwrap_or(i64::MAX);
                let mut previous_end = line.start_ms;
                for word in &line.words {
                    let end = word.start_ms.saturating_add(word.duration_ms);
                    assert!(word.start_ms >= previous_end, "{id}: words must not overlap");
                    assert!(end > word.start_ms, "{id}: word duration must be positive");
                    assert!(end <= line.end_ms, "{id}: word must fit line end");
                    assert!(end <= next_start, "{id}: word must not cross next line");
                    previous_end = end;
                }
            }
        }
    }

    #[test]
    fn partitions_inline_main_backing_and_trailing_main_without_overlap() {
        let words = vec![CoreWordV2 {
            text: "lead (echo) tail".into(),
            start_ms: 1000,
            duration_ms: 1200,
        }];
        let (main, backing) = crate::lrc::partition_parenthetical_words(words);
        assert_eq!(main.iter().map(|word| word.text.as_str()).collect::<Vec<_>>(), vec!["lead", "tail"]);
        assert_eq!(backing.iter().map(|word| word.text.as_str()).collect::<Vec<_>>(), vec!["echo"]);
        assert!(main[0].start_ms + main[0].duration_ms <= main[1].start_ms);
        assert!(backing[0].start_ms >= 1000);
        assert!(backing[0].start_ms + backing[0].duration_ms <= 2200);
    }

    #[test]
    fn dense_cjk_timings_never_exceed_the_line_window() {
        let mut lines = vec![
            CoreLineV2 {
                start_ms: 1000,
                end_ms: 2200,
                text: "世界你好世界你好世界你好世界你好世界你好".into(),
                ..CoreLineV2::default()
            },
            CoreLineV2 {
                start_ms: 2400,
                text: "next".into(),
                ..CoreLineV2::default()
            },
        ];
        synthesize_word_timings(&mut lines);
        assert!(lines[0].words.iter().all(|word| {
            word.start_ms >= lines[0].start_ms
                && word.start_ms.saturating_add(word.duration_ms) <= lines[0].end_ms
        }));
    }
}
