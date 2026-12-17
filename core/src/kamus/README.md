# Kamus bahasa (`notchlyrics_core::kamus`)

Folder ini adalah kumpulan kamus/tabel romanisasi per bahasa untuk core Rust.
Semua data bahasa ada di sini supaya romanizer (`core/src/romanizer/`) tinggal
memanggil API yang sama tanpa peduli bahasa mana yang sedang diromajikan.

| File | Isi |
| --- | --- |
| `ja.rs` | Kata kanji Jepang → romaji Hepburn (371 entri) |
| `zh.rs` | Kata hanzi Mandarin → pinyin tanpa nada (264 entri) |
| `ko.rs` | Kata hanja Korea → Revised Romanization (144 entri) |
| `ja_kana.rs` | Tabel hiragana/katakana + digraf yoon + `normalize_kana` |
| `ko_hangul.rs` | Tabel jamo awal/tengah/akhir Hangul + dekomposisi suku kata |
| `mod.rs` | Registry bahasa (`KanjiLanguage`), indeks cepat, `reading`, `longest_match`, `coverage`, `detect_language`, `total_entry_count` |

## Lookup cepat

Saat pertama dipakai, `mod.rs` membangun indeks `OnceLock<LanguageIndex>` per
bahasa:

- `by_word: HashMap<&'static str, &'static str>` untuk lookup exact O(1).
- `by_first: HashMap<char, Vec<(&'static str, &'static str, usize)>>` yang
  dikelompokkan per karakter pertama dan diurutkan dari kata terpanjang,
  sehingga `longest_match` hanya memeriksa kandidat dengan awalan yang sama.

Konvensi data:

- Key wajib mengandung setidaknya satu CJK ideograph dan unik per bahasa.
- Value hanya huruf kecil ASCII, spasi, atau apostrof (`'`), tanpa tanda nada.
- Bahasa yang tidak terdeteksi dengan yakin (skor tertinggi seri, misalnya
  `世界` atau `時間`) dibiarkan apa adanya oleh `romaji_for`.

## Menambah bahasa/kata

1. Tambahkan file data bahasa baru (mis. `th.rs`) dengan `pub(crate) const ENTRIES: &[(&str, &str)]`.
2. Daftarkan modulnya di `mod.rs`, tambahkan varian di `KanjiLanguage` beserta
   `from_code`, `code`, `entries`, dan cabang `index()`.
3. Tambahkan cabang romanizer di `core/src/romanizer/mod.rs` bila bahasa
   tersebut butuh aturan tambahan selain lookup kamus.
4. Jalankan `cargo test` di folder `core/`.
