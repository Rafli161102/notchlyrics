# Rust Core (`notchlyrics-core`)

Rust cdylib/rlib untuk logika inti lirik (fetch/parse/romanize/cache) yang dipakai lintas platform via FFI.

## Isi

- `Cargo.toml` — crate `notchlyrics-core`
- `src/lib.rs` — crate root
- `src/types.rs` — tipe data
- `src/lrc.rs` — parser LRC
- `src/fetcher/` - sumber lirik (NotchLyrics Community, LRCLIB, NetEase, Kugou, Kuwo); `community.rs` memakai `GET /api/v1/lyrics/lookup` dengan timeout 1500 ms, validasi `LyricsDocument v1`, TTL lunak cache 7 hari, dan fallback
- `src/resolver.rs` - deterministic source resolver (D4/D14): kontrak kandidat, matching bahasa/durasi/varian/identitas, skor dengan alasan, tie-break deterministik, dan `race_sources` non-blocking dalam batas 1500 ms
- `src/romanizer.rs` + `src/kamus/` - romanisasi
- `src/cache.rs` - cache JSON
- `src/ffi.rs` - C ABI exports

## Konfigurasi komunitas

- Basis URL default: `https://notchlyrics.mrr.my.id/community`; dapat dioverride lewat env `NOTCHLYRICS_COMMUNITY_BASE_URL` atau `COMMUNITY_API_BASE`.
- Backend komunitas ada di `community/` (Next.js + Supabase, lihat `community/README.md`) dan sudah terhubung ke Supabase secara lokal, tetapi belum di-deploy ke URL produksi. Modul komunitas Rust diuji dengan server mock loopback; semua kegagalan lookup diperlakukan sebagai tidak ada hasil sehingga rantai fallback tetap berjalan.
- Catatan kontrak: API core saat ini hanya menerima `artist` dan `title`, sehingga request lookup Rust tidak mengirim `album`/`durationMs`.

## Build & test

```bash
cargo check
cargo test
cargo build --release
```

Target dipilih sesuai platform (lihat `../build.sh` dan `../windows/package.json` script `build:rust`).

## Kontrak ABI

- Header C: `../include/notchlyrics_core.h`
- Swift bridge (macOS): `../RustBridge.swift`

Jika mengubah signature/struct FFI, update header + bridge + test terkait.
