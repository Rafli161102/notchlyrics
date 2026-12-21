# Rust Core (`notchlyrics-core`)

Rust cdylib/rlib untuk logika inti lirik (fetch/parse/romanize/cache) yang dipakai lintas platform via FFI.

## Isi

- `Cargo.toml` — crate `notchlyrics-core`
- `src/lib.rs` — crate root
- `src/types.rs` — tipe data
- `src/lrc.rs` — parser LRC
- `src/fetcher/` — sumber lirik (LRCLIB/NetEase/Kugou/Kuwo)
- `src/romanizer.rs` + `src/kamus/` — romanisasi
- `src/cache.rs` — cache JSON
- `src/ffi.rs` — C ABI exports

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
