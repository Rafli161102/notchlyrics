//! Important kanji / hanzi / hanja readings, split per language.
//!
//! The pure-Rust core has no morphological analyzer. These curated tables
//! cover high-frequency lyric vocabulary and NotchLyrics UI terms for the
//! three languages that use CJK logographs, and act as a best-effort
//! fallback (Kuroshiro/Kuromoji on Electron and CFStringTokenizer on macOS
//! remain the full-context analyzers).

mod ja;
mod ko;
mod zh;

/// Language of a CJK text run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KanjiLanguage {
    Japanese,
    Chinese,
    Korean,
}

impl KanjiLanguage {
    /// Resolve a language code such as `ja`, `zh-Hans` or `ko`.
    pub fn from_code(code: &str) -> Option<Self> {
        match code {
            "ja" | "ja-JP" | "ja_JP" | "japanese" => Some(Self::Japanese),
            "zh" | "zh-Hans" | "zh-CN" | "zh_CN" | "zh-Hans-CN" | "chinese" => Some(Self::Chinese),
            "ko" | "ko-KR" | "ko_KR" | "korean" => Some(Self::Korean),
            _ => None,
        }
    }

    /// Canonical language code (`ja`, `zh-Hans`, `ko`).
    pub fn code(self) -> &'static str {
        match self {
            Self::Japanese => "ja",
            Self::Chinese => "zh-Hans",
            Self::Korean => "ko",
        }
    }

    fn entries(self) -> &'static [(&'static str, &'static str)] {
        match self {
            Self::Japanese => ja::ENTRIES,
            Self::Chinese => zh::ENTRIES,
            Self::Korean => ko::ENTRIES,
        }
    }
}

/// Total number of curated entries across all languages.
pub fn total_entry_count() -> usize {
    ja::ENTRIES.len() + zh::ENTRIES.len() + ko::ENTRIES.len()
}

/// Number of curated entries for one language.
pub fn entry_count(lang: KanjiLanguage) -> usize {
    lang.entries().len()
}

/// Exact lookup of a curated reading. Japanese values are Hepburn romaji,
/// Chinese values are tone-less pinyin syllables separated by spaces, and
/// Korean values are Revised Romanization of the hanja's Korean reading.
pub fn reading(lang: KanjiLanguage, word: &str) -> Option<&'static str> {
    lang.entries()
        .iter()
        .find(|(key, _)| *key == word)
        .map(|(_, value)| *value)
}

/// Find the longest curated entry matching `chars` starting at `start`.
/// Returns `(reading, chars_consumed)`.
pub fn longest_match(
    lang: KanjiLanguage,
    chars: &[char],
    start: usize,
) -> Option<(&'static str, usize)> {
    if start >= chars.len() {
        return None;
    }
    let mut best: Option<(&'static str, usize)> = None;
    for (key, value) in lang.entries() {
        let mut kchars = key.chars();
        let first = match kchars.next() {
            Some(c) => c,
            None => continue,
        };
        if chars[start] != first {
            continue;
        }
        let mut len = 1usize;
        let mut matched = true;
        let mut idx = start + 1;
        for kc in kchars {
            if idx >= chars.len() || chars[idx] != kc {
                matched = false;
                break;
            }
            idx += 1;
            len += 1;
        }
        if matched && best.map(|(_, best_len)| len > best_len).unwrap_or(true) {
            best = Some((value, len));
        }
    }
    best
}

/// Whether any curated entry for `lang` occurs in `text`.
pub fn contains_any(lang: KanjiLanguage, text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    (0..chars.len()).any(|i| longest_match(lang, &chars, i).is_some())
}

/// Number of characters in `text` covered by non-overlapping curated
/// matches for `lang`.
pub fn coverage(lang: KanjiLanguage, text: &str) -> usize {
    let chars: Vec<char> = text.chars().collect();
    let mut covered = 0usize;
    let mut i = 0;
    while i < chars.len() {
        if let Some((_, consumed)) = longest_match(lang, &chars, i) {
            covered += consumed;
            i += consumed;
        } else {
            i += 1;
        }
    }
    covered
}

/// Pick the language whose curated entries cover the most characters of
/// `text`. Returns `None` when nothing matches or when the best coverage
/// is tied between languages (for example 世界, 時間), so ambiguous text
/// is left untouched instead of being guessed wrong.
pub fn detect_language(text: &str) -> Option<KanjiLanguage> {
    let languages = [
        KanjiLanguage::Japanese,
        KanjiLanguage::Chinese,
        KanjiLanguage::Korean,
    ];
    let mut best: Option<(KanjiLanguage, usize)> = None;
    let mut tied = false;
    for lang in languages {
        let covered = coverage(lang, text);
        if covered == 0 {
            continue;
        }
        match best {
            None => {
                best = Some((lang, covered));
                tied = false;
            }
            Some((_, best_covered)) if covered > best_covered => {
                best = Some((lang, covered));
                tied = false;
            }
            Some((_, best_covered)) if covered == best_covered => tied = true,
            _ => {}
        }
    }
    if tied {
        None
    } else {
        best.map(|(lang, _)| lang)
    }
}

/// Whether `c` is a CJK unified ideograph (covers the ranges used by
/// Japanese kanji, Chinese hanzi and Korean hanja).
pub fn is_cjk_ideograph(c: char) -> bool {
    matches!(
        c as u32,
        0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x2A6DF | 0x2A700..=0x2EBEF
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn tables_are_split_by_language_and_non_trivial() {
        assert!(entry_count(KanjiLanguage::Japanese) >= 120);
        assert!(entry_count(KanjiLanguage::Chinese) >= 100);
        assert!(entry_count(KanjiLanguage::Korean) >= 80);
        assert!(total_entry_count() >= 350);
    }

    #[test]
    fn entries_are_unique_and_well_formed() {
        for lang in [KanjiLanguage::Japanese, KanjiLanguage::Chinese, KanjiLanguage::Korean] {
            let mut seen: HashSet<&str> = HashSet::new();
            for (key, value) in lang.entries() {
                assert!(seen.insert(*key), "duplicate {} entry for {:?}", lang.code(), key);
                assert!(
                    key.chars().any(is_cjk_ideograph),
                    "{} entry {:?} has no kanji/hanzi/hanja",
                    lang.code(),
                    key
                );
                assert!(!value.trim().is_empty(), "{} entry {:?} has empty reading", lang.code(), key);
                assert!(
                    value.chars().all(|c| c.is_ascii_lowercase() || c == ' ' || c == '\''),
                    "{} entry {:?} reading {:?} must be lowercase ASCII romaji/pinyin",
                    lang.code(),
                    key,
                    value
                );
            }
        }
    }

    #[test]
    fn lookup_and_longest_match_prefer_longer_words() {
        assert_eq!(reading(KanjiLanguage::Japanese, "歌詞"), Some("kashi"));
        assert_eq!(reading(KanjiLanguage::Japanese, "今日"), Some("kyou"));
        assert_eq!(reading(KanjiLanguage::Chinese, "音乐"), Some("yin yue"));
        assert_eq!(reading(KanjiLanguage::Chinese, "银行"), Some("yin hang"));
        assert_eq!(reading(KanjiLanguage::Korean, "音樂"), Some("eumak"));
        assert_eq!(reading(KanjiLanguage::Korean, "歌詞"), Some("gasa"));
        assert_eq!(reading(KanjiLanguage::Japanese, "not-a-kanji"), None);

        let chars: Vec<char> = "今日も".chars().collect();
        let (reading, consumed) = longest_match(KanjiLanguage::Japanese, &chars, 0).unwrap();
        assert_eq!((reading, consumed), ("kyou", 2));
    }

    #[test]
    fn language_codes_resolve() {
        assert_eq!(KanjiLanguage::from_code("ja"), Some(KanjiLanguage::Japanese));
        assert_eq!(KanjiLanguage::from_code("zh-Hans"), Some(KanjiLanguage::Chinese));
        assert_eq!(KanjiLanguage::from_code("ko"), Some(KanjiLanguage::Korean));
        assert_eq!(KanjiLanguage::from_code("en"), None);
        assert_eq!(KanjiLanguage::Japanese.code(), "ja");
        assert_eq!(KanjiLanguage::Chinese.code(), "zh-Hans");
        assert_eq!(KanjiLanguage::Korean.code(), "ko");
    }

    #[test]
    fn coverage_ignores_partial_single_char_matches() {
        // 音乐: Chinese covers both characters; Japanese only matches 音.
        assert_eq!(coverage(KanjiLanguage::Chinese, "音乐"), 2);
        assert_eq!(coverage(KanjiLanguage::Japanese, "音乐"), 1);
        assert_eq!(coverage(KanjiLanguage::Korean, "音乐"), 0);
        assert_eq!(coverage(KanjiLanguage::Chinese, "hello"), 0);
        assert_eq!(coverage(KanjiLanguage::Japanese, "世界"), 2);
    }

    #[test]
    fn detect_language_prefers_best_coverage_and_rejects_ties() {
        assert_eq!(detect_language("音楽"), Some(KanjiLanguage::Japanese));
        assert_eq!(detect_language("音乐"), Some(KanjiLanguage::Chinese));
        assert_eq!(detect_language("音樂"), Some(KanjiLanguage::Korean));
        // 世界 exists in all three tables with full coverage -> ambiguous.
        assert_eq!(detect_language("世界"), None);
        assert_eq!(detect_language("時間"), None);
        assert_eq!(detect_language("hello"), None);
        assert_eq!(detect_language(""), None);
    }
}
