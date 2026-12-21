//! Pure-Rust romanizers: Japanese (Hepburn), Korean (Revised Romanization)
//! and Mandarin (tone-less pinyin). Dictionary lookups live in `crate::kamus`.

use crate::kamus::ja_kana::{kana_syllable, normalize_kana};
use crate::kamus::{self, KanjiLanguage};
use crate::types::CoreLineV2;

/// Whether `c` belongs to a kana block (hiragana, katakana, halfwidth
/// katakana or kana phonetic extensions). The prolonged sound mark `ー`
/// is inside the katakana block and therefore counts as kana.
pub(crate) fn is_kana(c: char) -> bool {
    matches!(
        c as u32,
        0x3040..=0x309F | 0x30A0..=0x30FF | 0x31F0..=0x31FF | 0xFF66..=0xFF9D
    )
}

/// Whether `c` is a precomposed Hangul syllable or jamo.
pub(crate) fn is_hangul(c: char) -> bool {
    matches!(c as u32, 0x1100..=0x11FF | 0x3130..=0x318F | 0xA960..=0xA97F | 0xAC00..=0xD7AF)
}

/// Choose the romanizer for a lyric line.
pub(crate) fn romaji_for(text: &str) -> String {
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
    match kamus::detect_language(text) {
        Some(KanjiLanguage::Japanese) => romanize_japanese_str(text),
        Some(KanjiLanguage::Chinese) => romanize_mandarin_str(text),
        Some(KanjiLanguage::Korean) => romanize_korean_str(text),
        None => text.to_string(),
    }
}

/// Attach romanized text to enriched lyric lines without discarding word timing.
pub(crate) fn detailed_lines_with_romaji(mut lines: Vec<CoreLineV2>) -> Vec<CoreLineV2> {
    for line in &mut lines {
        line.romaji = romaji_for(&line.text);
    }
    lines
}

/// Internal Japanese romanization logic.
///
/// Curated kanji words from `kamus::ja` are converted first with a
/// longest-match lookup, then kana are converted with the Hepburn table
/// in `kamus::ja_kana` (dakuten rows, yoon digraphs, sokuon gemination,
/// choonpu vowel repetition). Particles: ha (は) reads as "wa" when it
/// ends a phrase (word-final or followed by a non-kana character), he
/// (へ) reads "e" in particle position, and wo (を) reads "o". Kanji that
/// are not in the curated table pass through unchanged; full morphological
/// analysis is handled by Kuroshiro (Electron) and CFStringTokenizer (macOS).
pub(crate) fn romanize_japanese_str(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut result = String::with_capacity(s.len());
    let mut i = 0;
    while i < chars.len() {
        // Curated kanji words win over per-kana fallback.
        if let Some((reading, consumed)) = kamus::longest_match(KanjiLanguage::Japanese, &chars, i)
        {
            result.push_str(reading);
            i += consumed;
            continue;
        }

        let c = chars[i];
        let norm = normalize_kana(c);
        let next_is_kana = chars.get(i + 1).map(|n| is_kana(*n)).unwrap_or(false);
        let prev_is_kanji = i > 0 && kamus::is_cjk_ideograph(chars[i - 1]);

        // Topic particle wa after a kanji, at the end of a phrase, or before
        // a non-kana character; otherwise the kana starts a word (はな -> hana).
        if norm == 'は' {
            result.push_str(if prev_is_kanji || !next_is_kana {
                "wa"
            } else {
                "ha"
            });
            i += 1;
            continue;
        }
        if norm == 'へ' {
            result.push_str(if prev_is_kanji || !next_is_kana {
                "e"
            } else {
                "he"
            });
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

/// Korean romanization: Hangul Revised Romanization plus curated hanja
/// readings from `kamus::ko`. Hangul syllables are decomposed into
/// initial/medial/final jamo via `kamus::ko_hangul` and mapped with the
/// basic RR table; cross-syllable phonological rules are not applied.
/// Unmapped characters pass through unchanged.
pub(crate) fn romanize_korean_str(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len() * 2);
    let mut i = 0;
    while i < chars.len() {
        if let Some((reading, consumed)) = kamus::longest_match(KanjiLanguage::Korean, &chars, i) {
            out.push_str(reading);
            i += consumed;
            continue;
        }
        let ch = chars[i];
        if let Some((initial, medial, final_)) = kamus::ko_hangul::syllable(ch as u32) {
            out.push_str(initial);
            out.push_str(medial);
            out.push_str(final_);
        } else {
            out.push(ch);
        }
        i += 1;
    }
    out
}

/// Mandarin romanization: pinyin via the `pinyin` crate with curated hanzi
/// words from `kamus::zh` taking precedence for heteronyms.
pub(crate) fn romanize_mandarin_str(s: &str) -> String {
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
        if let Some((reading, consumed)) = kamus::longest_match(KanjiLanguage::Chinese, &chars, i) {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_romanize_korean_rr() {
        assert_eq!(
            romanize_korean_str("\u{c548}\u{b155}\u{d558}\u{c138}\u{c694}"),
            "annyeonghaseyo"
        );
        assert_eq!(
            romanize_korean_str("\u{c0ac}\u{b791}\u{d574}\u{c694}"),
            "saranghaeyo"
        );
        assert_eq!(romanize_korean_str("\u{b178}\u{b798}"), "norae");
    }

    #[test]
    fn test_romanize_mandarin_pinyin() {
        let out = romanize_mandarin_str("\u{4f60}\u{597d}");
        assert!(
            out.contains("ni"),
            "expected pinyin tone-less 'ni' in {out:?}"
        );
        assert!(
            out.contains("hao"),
            "expected pinyin tone-less 'hao' in {out:?}"
        );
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
}
