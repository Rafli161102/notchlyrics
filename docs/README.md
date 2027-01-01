# Docs Index

Dokumentasi proyek NotchLyrics. Gunakan file ini sebagai pintu masuk saat maintenance.

## Dokumen utama

- [`../README.md`](../README.md) — gambaran produk, fitur, instalasi, build, dan platform.
- [`CASE_STUDY.md`](./CASE_STUDY.md) — studi kasus teknis & arsitektur NotchLyrics.
- [`../ENGINE_CONTRACT.md`](../ENGINE_CONTRACT.md) — kontrak lintas-engine (waktu, validasi, dan D4 resolver).
- [`../DESIGN.md`](../DESIGN.md) — arah visual dan UX.
- [`../PRD.md`](../PRD.md) — PRD produk (baseline + revisi aditif). Sumber kebenaran requirement (`SYNC-*`, `EDIT-*`, `API-*`, `AND-*`, dll.).
- [`../CHANGELOG.md`](../CHANGELOG.md) — riwayat perubahan.
- [`../MILESTONE_RUST_PORTING.md`](../MILESTONE_RUST_PORTING.md) — status porting Rust core.
- [`../ROADMAP_UNIVERSAL_PLATFORM_25D.md`](../ROADMAP_UNIVERSAL_PLATFORM_25D.md) — roadmap 25 hari menuju v3.0.0 RC.
- [`PROJECT_STRUCTURE.md`](./PROJECT_STRUCTURE.md) — peta folder & aturan maintenance.
- [`ANDROID.md`](./ANDROID.md) — ringkasan track Android dan pointer ke implementasi.

## Dokumen per komponen

- macOS: source Swift di root repo + [`../tests/README.md`](../tests/README.md)
- Windows/Linux/Electron: [`../windows/README.md`](../windows/README.md), [`../windows/MILESTONES.md`](../windows/MILESTONES.md)
- Web widget: [`../web/README.md`](../web/README.md)
- Browser extension: `../windows/browser-extension/` (lihat manifest & README Windows)
- Rust core: [`../core/README.md`](../core/README.md), [`../include/README.md`](../include/README.md)
- Android: [`../android/README.md`](../android/README.md)
- Site: [`../site/README.md`](../site/README.md)

## Aturan singkat

- Jangan klaim fitur/platform sudah ship bila baru scaffold/roadmap; tulis statusnya di README/PRD/CHANGELOG.
- Saat memindah/rename file, cek dulu referensi di `build.sh`, `tests/run.sh`, workflow CI, dan package/build config.
- Prefer perubahan kecil dan terverifikasi per komponen (Swift, Rust, Windows/Node, Android).
