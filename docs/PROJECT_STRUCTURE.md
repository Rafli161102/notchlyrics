# Project Structure & Maintenance Map

Dokumen ini menjelaskan fungsi folder agar rapi saat maintenance. **Jangan memindahkan file secara bebas** tanpa update referensi build/test/CI.

## Peta folder

```text
.
├── *.swift                    # macOS app source (dipanggil langsung oleh build.sh / tests/run.sh)
├── main.swift                 # Entry point macOS app
├── build.sh                   # Build/install/package macOS app
├── notarize.sh                # Notarize macOS release
├── Info.plist                 # macOS app metadata
├── VERSION / BUILD_NUMBER     # Versi rilis
├── PRD.md / CHANGELOG.md      # Dokumen produk & perubahan
├── MILESTONE_RUST_PORTING.md  # Status Rust porting
├── assets/                    # Ikon/banner SVG/asset statis
├── core/                      # Rust core (cdylib) - parser/fetch/romanizer/cache
├── include/                   # Header C ABI untuk Rust core
├── tests/                     # Swift test suites + runner
├── windows/                   # Electron desktop app (Windows/Linux), bridge, renderer, tests
│   ├── renderer/              # UI notch desktop
│   ├── engine/                # JS lyrics engine modules
│   ├── app/                   # Helper main-process modules
│   ├── browser-extension/     # MV3 extension
│   ├── native/                # Native helper (WASAPI, dll)
│   ├── tests/                 # Node tests
│   └── src-tauri/             # Tauri shell (WIP/parity layer)
├── web/                       # Widget notch web standalone
├── site/                      # Landing/download site (static)
├── android/                   # Android app track (A1-A4 scaffold, WIP)
├── docs/                      # Indeks docs & panduan maintenance
└── .github/workflows/         # CI/build/release workflows
```

## Kontrak yang sensitif terhadap path

- `build.sh` dan `tests/run.sh` meng-compile daftar file Swift eksplisit di root. Jika file Swift dipindah/direname, update keduanya.
- `windows/package.json` berisi scripts, packaging files, dan test commands.
- `.github/workflows/*.yml` mengasumsikan path komponen.
- `core/` build dipanggil opsional dari `build.sh` dan `npm run build:rust` (Windows).
- `include/notchlyrics_core.h` harus sinkron dengan ABI Rust yang diekspor.

## Konvensi maintenance

- **macOS (Swift):** jaga pemisahan concern (AppDelegate+*, LyricsParser+*, TouchBar/VocalAutoSync split). Tambah test di `tests/` bila mengubah parser/timing/geometry.
- **Rust core:** jaga ABI C stabil; update header `include/` dan `RustBridge.swift` saat signature berubah.
- **Windows/Electron:** logic lirik di `windows/engine/*`, UI di `windows/renderer/*`, main process di `windows/main.js` + `windows/app/*`.
- **Android:** track terpisah (lihat `PRD.md` bagian 20 dan `android/README.md`); jangan klaim build/release sebelum diverifikasi.
- **Docs:** update `CHANGELOG.md` untuk perubahan user-visible/engineering penting; update `PRD.md` hanya untuk keputusan produk/roadmap yang disepakati.

## Sebelum refactor besar

1. Cari referensi path (`build.sh`, workflows, tests, package config).
2. Pindahkan dalam PR kecil per komponen.
3. Jalankan test komponen terkait.
4. Update docs/index bila struktur berubah.
