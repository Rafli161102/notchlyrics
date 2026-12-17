//! Kamus bahasa: kumpulan kamus/tabel romanisasi per bahasa.
//!
//! The pure-Rust core has no morphological analyzer. These curated tables
//! cover high-frequency lyric vocabulary and NotchLyrics UI terms for the
//! three languages that use CJK logographs, plus the kana and Hangul
//! syllable tables used by the romanizers. They act as a best-effort
//! fallback (Kuroshiro/Kuromoji on Electron and CFStringTokenizer on macOS
//! remain the full-context analyzers).
//!
//! Lookup tables are indexed lazily once (`OnceLock`) into hash maps, so
//! the romanizers can query a language dictionary in O(1) for exact words
//! and only scan the small first-character bucket for longest-match.
//!
//! Layout:
//! - `ja.rs`      Japanese kanji words -> Hepburn romaji
//! - `zh.rs`      Chinese hanzi words -> tone-less pinyin
//! - `ko.rs`      Korean hanja words -> Revised Romanization
//! - `ja_kana.rs` hiragana/katakana syllable tables
//! - `ko_hangul.rs` Hangul initial/medial/final tables

pub(crate) mod ja_kana;
pub(crate) mod ko_hangul;

mod ja;
mod ko;
mod zh;

use std::collections::HashMap;
use std::sync::OnceLock;

/// Language of a CJK text run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KanjiLanguage {
    Japanese,
    Chinese,
    Korean,
}

/// Prebuilt lookup index for one language dictionary.
struct LanguageIndex {
    by_word: HashMap<&'static str, &'static str>,
    by_first: HashMap<char, Vec<(&'static str, &'static str, usize)>>,
}

impl LanguageIndex {
    fn build(entries: &'static [(&'static str, &'static str)]) -> Self {
        let mut by_word = HashMap::with_capacity(entries.len());
        let mut by_first: HashMap<char, Vec<(&'static str, &'static str, usize)>> = HashMap::new();
        for &(key, value) in entries {
            by_word.insert(key, value);
            if let Some(first) = key.chars().next() {
                let len = key.chars().count();
                by_first.entry(first).or_default().push((key, value, len));
            }
        }
        // Longest keys first so longest_match can return the first hit in
        // the first-character bucket without scanning the whole table.
        for bucket in by_first.values_mut() {
            bucket.sort_by(|a, b| b.2.cmp(&a.2));
        }
        Self { by_word, by_first }
    }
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

    fn index(self) -> &'static LanguageIndex {
        match self {
            Self::Japanese => {
                static INDEX: OnceLock<LanguageIndex> = OnceLock::new();
                INDEX.get_or_init(|| LanguageIndex::build(ja::ENTRIES))
            }
            Self::Chinese => {
                static INDEX: OnceLock<LanguageIndex> = OnceLock::new();
                INDEX.get_or_init(|| LanguageIndex::build(zh::ENTRIES))
            }
            Self::Korean => {
                static INDEX: OnceLock<LanguageIndex> = OnceLock::new();
                INDEX.get_or_init(|| LanguageIndex::build(ko::ENTRIES))
            }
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

/// Exact lookup of a curated reading (O(1) via the prebuilt index).
/// Japanese values are Hepburn romaji, Chinese values are tone-less pinyin
/// syllables separated by spaces, and Korean values are Revised Romanization
/// of the hanja's Korean reading.
pub fn reading(lang: KanjiLanguage, word: &str) -> Option<&'static str> {
    lang.index().by_word.get(word).copied()
}

/// Find the longest curated entry matching `chars` starting at `start`.
/// Returns `(reading, chars_consumed)`.
pub fn longest_match(
    lang: KanjiLanguage,
    chars: &[char],
    start: usize,
) -> Option<(&'static str, usize)> {
    let first = *chars.get(start)?;
    let bucket = lang.index().by_first.get(&first)?;
    for &(key, value, len) in bucket {
        if start + len <= chars.len()
            && key
                .chars()
                .zip(chars[start..start + len].iter())
                .all(|(k, c)| k == *c)
        {
            return Some((value, len));
        }
    }
    None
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
    fn index_matches_exact_entries_and_respects_boundaries() {
        // Indexing must not change lookup semantics: every entry is
        // reachable by exact lookup and by longest_match at its own start.
        for lang in [KanjiLanguage::Japanese, KanjiLanguage::Chinese, KanjiLanguage::Korean] {
            for &(key, value) in lang.entries() {
                assert_eq!(reading(lang, key), Some(value), "exact lookup failed for {key:?}");
                let chars: Vec<char> = key.chars().collect();
                let (matched, consumed) = longest_match(lang, &chars, 0).expect("longest_match must find entry");
                assert_eq!(consumed, chars.len());
                assert!(matched.chars().count() >= 1);
            }
            let chars: Vec<char> = "歌".chars().collect();
            assert!(longest_match(lang, &chars, 1).is_none(), "out-of-range start must return None");
            assert!(longest_match(lang, &[], 0).is_none(), "empty input must return None");
        }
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
