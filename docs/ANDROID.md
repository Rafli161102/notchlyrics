# Android Track

Track Android adalah pengembangan **terpisah** dari gate `v3.0.0` (lihat `../PRD.md` bagian 20, rev 1.2).

## Status saat ini

- Roadmap: A0-A4 didefinisikan di PRD.
- Implementasi lokal: scaffold A1-A4 ada di [`../android/`](../android/) (belum diverifikasi build di environment ini).
- CI: workflow dasar [`../.github/workflows/android-build.yml`](../.github/workflows/android-build.yml).

## Fokus A1-A4 (ringkas)

- **A1 MVP read-only**: Now Playing (MediaSession/Notification Listener), fetch LRCLIB, render line-level, cache lokal.
- **A2 Sync & UX**: word-level dasar, offset manual, import LRC lokal ("Lirik Saya"), fallback notifikasi.
- **A3 Paritas komunitas (client-side)**: config server/token, resolve/submit/report API client.
- **A4 Hardening**: runtime permission, encrypted settings, polling adaptif, CI build.

## Yang belum

- Build APK/device verification, Play Store compliance review.
- Backend komunitas `/api/v1/*` nyata (client sudah disiapkan).
- Encrypted storage audit produksi, battery/perf test device, parity fixture CI lintas platform.

## Pointer

- Kode: [`../android/README.md`](../android/README.md)
- PRD: [`../PRD.md`](../PRD.md) bagian 20
- Changelog: [`../CHANGELOG.md`](../CHANGELOG.md)
