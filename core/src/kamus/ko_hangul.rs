//! Kamus Hangul: tabel Revised Romanization untuk jamo awal/tengah/akhir.
//!
//! Dipakai oleh `romanizer` untuk mendekomposisi suku kata Hangul
//! (U+AC00..=U+D7A3) menjadi romaji.

/// 19 initial consonants (choseong).
pub(crate) const INITIALS: [&str; 19] = [
    "g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h",
];

/// 21 medial vowels (jungseong).
pub(crate) const MEDIALS: [&str; 21] = [
    "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we",
    "wi", "yu", "eu", "ui", "i",
];

/// 28 final consonants/vowels (jongseong, index 0 = none).
pub(crate) const FINALS: [&str; 28] = [
    "", "k", "kk", "ks", "n", "nj", "nh", "t", "l", "lg", "lm", "lb", "ls", "lt", "lp", "lh", "m", "p",
    "bs", "t", "ss", "ng", "t", "t", "k", "t", "p", "t",
];

/// Decompose one precomposed Hangul syllable into (initial, medial, final).
/// Returns `None` when `code` is not a Hangul syllable in U+AC00..=U+D7A3.
pub(crate) fn syllable(code: u32) -> Option<(&'static str, &'static str, &'static str)> {
    if !(0xac00..=0xd7a3).contains(&code) {
        return None;
    }
    let idx = code - 0xac00;
    let initial = (idx / 588) as usize;
    let medial = ((idx % 588) / 28) as usize;
    let final_idx = (idx % 28) as usize;
    Some((INITIALS[initial], MEDIALS[medial], FINALS[final_idx]))
}
