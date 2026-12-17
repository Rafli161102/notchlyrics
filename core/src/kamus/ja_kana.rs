//! Kamus kana: tabel Hepburn untuk hiragana/katakana dan digraf yoon.
//!
//! Dipakai oleh `romanizer` untuk mengubah kana menjadi romaji. Table ini
//! sengaja dipisah dari logika romanizer agar data bahasa mudah dirawat.

/// Normalize a katakana codepoint onto its hiragana counterpart.
pub(crate) fn normalize_kana(c: char) -> char {
    if ('\u{30a1}'..='\u{30ff}').contains(&c) {
        char::from_u32(c as u32 - 0x60).unwrap_or(c)
    } else {
        c
    }
}

/// Map a single kana (hiragana or katakana, after normalization) to its
/// basic Hepburn romaji. Returns None for small yoon kana (handled by
/// digraph logic), sokuon, choonpu, and non-kana characters.
pub(crate) fn kana_romaji(c: char) -> Option<&'static str> {
    let c = normalize_kana(c);
    Some(match c {
        'あ' => "a", 'い' => "i", 'う' => "u", 'え' => "e", 'お' => "o",
        'か' => "ka", 'き' => "ki", 'く' => "ku", 'け' => "ke", 'こ' => "ko",
        'が' => "ga", 'ぎ' => "gi", 'ぐ' => "gu", 'げ' => "ge", 'ご' => "go",
        'さ' => "sa", 'し' => "shi", 'す' => "su", 'せ' => "se", 'そ' => "so",
        'ざ' => "za", 'じ' => "ji", 'ず' => "zu", 'ぜ' => "ze", 'ぞ' => "zo",
        'た' => "ta", 'ち' => "chi", 'つ' => "tsu", 'て' => "te", 'と' => "to",
        'だ' => "da", 'ぢ' => "ji", 'づ' => "zu", 'で' => "de", 'ど' => "do",
        'な' => "na", 'に' => "ni", 'ぬ' => "nu", 'ね' => "ne", 'の' => "no",
        'は' => "ha", 'ひ' => "hi", 'ふ' => "fu", 'へ' => "he", 'ほ' => "ho",
        'ば' => "ba", 'び' => "bi", 'ぶ' => "bu", 'べ' => "be", 'ぼ' => "bo",
        'ぱ' => "pa", 'ぴ' => "pi", 'ぷ' => "pu", 'ぺ' => "pe", 'ぽ' => "po",
        'ま' => "ma", 'み' => "mi", 'む' => "mu", 'め' => "me", 'も' => "mo",
        'や' => "ya", 'ゆ' => "yu", 'よ' => "yo",
        'ら' => "ra", 'り' => "ri", 'る' => "ru", 'れ' => "re", 'ろ' => "ro",
        'わ' => "wa", 'ゐ' => "wi", 'ゑ' => "we", 'を' => "wo",
        'ん' => "n",
        'ぁ' => "a", 'ぃ' => "i", 'ぅ' => "u", 'ぇ' => "e", 'ぉ' => "o",
        'ゎ' => "wa",
        _ => return None,
    })
}

/// Map a consonant kana + small yoon kana pair (しゃ, きょ, ...) to romaji.
pub(crate) fn yoon_romaji(first: char, small: char) -> Option<&'static str> {
    let f = normalize_kana(first);
    let s = normalize_kana(small);
    Some(match (f, s) {
        ('き', 'ゃ') => "kya", ('き', 'ゅ') => "kyu", ('き', 'ょ') => "kyo",
        ('し', 'ゃ') => "sha", ('し', 'ゅ') => "shu", ('し', 'ょ') => "sho",
        ('ち', 'ゃ') => "cha", ('ち', 'ゅ') => "chu", ('ち', 'ょ') => "cho",
        ('に', 'ゃ') => "nya", ('に', 'ゅ') => "nyu", ('に', 'ょ') => "nyo",
        ('ひ', 'ゃ') => "hya", ('ひ', 'ゅ') => "hyu", ('ひ', 'ょ') => "hyo",
        ('み', 'ゃ') => "mya", ('み', 'ゅ') => "myu", ('み', 'ょ') => "myo",
        ('り', 'ゃ') => "rya", ('り', 'ゅ') => "ryu", ('り', 'ょ') => "ryo",
        ('ぎ', 'ゃ') => "gya", ('ぎ', 'ゅ') => "gyu", ('ぎ', 'ょ') => "gyo",
        ('じ', 'ゃ') => "ja", ('じ', 'ゅ') => "ju", ('じ', 'ょ') => "jo",
        ('び', 'ゃ') => "bya", ('び', 'ゅ') => "byu", ('び', 'ょ') => "byo",
        ('ぴ', 'ゃ') => "pya", ('ぴ', 'ゅ') => "pyu", ('ぴ', 'ょ') => "pyo",
        _ => return None,
    })
}

/// Read one kana syllable starting at `i`: (romaji, chars consumed).
pub(crate) fn kana_syllable(chars: &[char], i: usize) -> Option<(String, usize)> {
    if i + 1 < chars.len() {
        if let Some(y) = yoon_romaji(chars[i], chars[i + 1]) {
            return Some((y.to_string(), 2));
        }
    }
    kana_romaji(chars[i]).map(|r| (r.to_string(), 1))
}
