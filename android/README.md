# NotchLyrics Android (Milestone A4 - Rilis / Hardening)

Status: **A1-A4 preview source builds and unit tests pass in GitHub CI; physical-device validation remains pending**. This folder is the Android track from `../PRD.md` section 20 (track terpisah, di luar gate `v3.0.0`).

## A0 - Keputusan desain (ringkas)

- **Target**: Android 10 (API 29)+, Kotlin, Jetpack Compose, Coroutines/Flow.
- **Now Playing source**: `MediaSessionManager` + `NotificationListenerService` (izin eksplisit dari user). Tidak ada scraping notifikasi non-media.
- **Lyrics source (A1)**: LRCLIB (`/api/get` + `/api/search`) sebagai sumber awal; kontrak internal disiapkan untuk endpoint komunitas `GET /api/v1/lyrics/resolve`.
- **Rendering**: panel in-app + overlay mengambang (SERVICE overlay) dengan fallback saat izin overlay tidak diberikan.
- **Cache**: file JSON lokal di app storage (Room dapat ditambahkan A2).
- **Core reuse**: A1 memakai parser/fetcher Kotlin sederhana; evaluasi reuse `notchlyrics-core` via JNI/NDK dicatat untuk A2/A3 (butuh ABI/packaging Android).
- **Privasi**: tidak merekam/mengunggah audio; tidak membaca konten notifikasi non-media; token/secret (nanti) harus di encrypted storage.

## Yang sudah ada (A1 + A2 + A3 + A4)

- Proyek Gradle Android (Kotlin + Compose) dengan manifest & permission.
- Model lirik (`LyricLine/Word`, `TrackInfo`, `LyricsResult`).
- Parser LRC + **enhanced LRC word tags** (`<mm:ss.xx>`) untuk karaoke word-level dasar.
- Client LRCLIB (fetch by track / search) via `HttpURLConnection`.
- **Client API komunitas (A3, client-side)**: `CommunityApiClient.kt` untuk `GET /api/v1/lyrics/resolve`, `POST /api/v1/submissions`, `POST /api/v1/reports` (graceful failure bila server belum ada).
- Cache file JSON lokal + store **local override "Lirik Saya"**.
- `MediaSessionManager` reader untuk Now Playing (progress/position).
- `NotificationListenerService` pemicu refresh sesi media.
- Repository: local override/cache -> **community resolve (jika base URL dikonfigurasi)** -> fallback LRCLIB.
- UI Compose: status izin, Now Playing, lirik sinkron, highlight kata aktif, auto-scroll, offset manual, Import LRC, refresh, overlay, konfigurasi server/token komunitas, Submit, Report. Controls wrap on narrow screens, and the page scrolls on short displays.
- Service overlay mengambang + **notifikasi ongoing (fallback)** yang menampilkan lirik aktif.
- **A4 hardening**: runtime permission request POST_NOTIFICATIONS (Android 13+), penyimpanan setting/token via `EncryptedSharedPreferences` (fallback aman), polling adaptif (lebih lambat saat pause/tidak ada track), workflow CI Android (`.github/workflows/android-build.yml`).

## Belum selesai / verifikasi

- **Belum dibuild secara lokal** (Android SDK/Gradle/Java tidak terdeteksi di PATH); the debug APK build and unit tests pass in GitHub CI.
- Backend komunitas (`/api/v1/*`) belum ada di repo ini; client A3 baru siap integrasi dan akan gagal gracefully bila server belum dikonfigurasi/tersedia.
- Token disimpan via `EncryptedSharedPreferences` (dengan fallback) — masih perlu audit security/backup policy untuk rilis produksi.
- Word-level masih dasar (dari tag LRC enhanced; belum ada synthesis timing seperti engine desktop).
- "Lirik Saya" baru import LRC lokal (belum editor timing penuh / export / metadata manager).
- Belum ada Room, tema kustom penuh, uji baterai/performa di device nyata, atau Play Store compliance review final.
- CI validates the Android debug build and unit tests in `.github/workflows/ci-build.yml`; release automation attaches the preview APK via `.github/workflows/release.yml`.

## Cara build (ketika SDK tersedia)

1. Install Android Studio + Android SDK (API 35) + JDK 17.
2. Install Gradle 8.9 and Android SDK API 35. The repository does not include a Gradle wrapper; from folder `android/` run:
   ```bash
   gradle :app:assembleDebug
   ```
   To run unit tests, use `gradle :app:testDebugUnitTest`.
3. Install APK debug ke device/emulator, lalu beri izin:
   - Notification access (untuk membaca MediaSession)
   - Display over other apps (untuk overlay)

## Struktur

```text
android/
  app/src/main/java/com/notchlyrics/android/
    data/      # model + cache + local settings (offset)
    lyrics/    # parser LRC/word tags + LRCLIB client + repository
    media/     # MediaSession reader + NotificationListener
    ui/        # Compose UI + ViewModel + overlay service
  app/src/main/AndroidManifest.xml
```

## Kriteria A1 (target)

- [x] Scaffold proyek Android + manifest/permission dasar
- [x] Deteksi Now Playing dari MediaSession (best-effort)
- [x] Fetch lirik LRCLIB + parse LRC
- [x] Render lirik line-level sinkron di UI
- [x] Cache lokal file
- [ ] Verifikasi build/run di device nyata

## Kriteria A2 (target)

- [x] Word-level/karaoke dasar (parse enhanced LRC word tags + highlight kata aktif)
- [x] Offset manual per track (+/-0.1s, +/-0.5s, reset) + persist lokal
- [x] Notifikasi ongoing fallback menampilkan lirik aktif
- [x] "Lirik Saya" lokal (import file LRC via SAF, override per track)
- [x] UX izin/status dasar (notifikasi media + overlay)
- [ ] Tema kustom penuh / OLED settings
- [ ] Synthesis timing untuk sumber line-level (port dari engine desktop)

## Kriteria A3 (target)

- [x] Client API komunitas: resolve (`/api/v1/lyrics/resolve`) + submit (`/api/v1/submissions`) + report (`/api/v1/reports`)
- [x] Konfigurasi base URL + token di UI (persist lokal)
- [x] Alur fetch: local override/cache -> community resolve (jika dikonfigurasi) -> LRCLIB fallback
- [x] Aksi Submit/Report dari UI (graceful error bila server tidak tersedia)
- [ ] Login/auth flow penuh (OAuth/session)
- [ ] Parity fixture test otomatis lintas desktop/web (butuh fixture bersama & CI Android)
- [ ] Verifikasi end-to-end dengan backend komunitas nyata

## Kriteria A4 (target)

- [x] Runtime permission POST_NOTIFICATIONS (Android 13+) di UI
- [x] Token/setting sensitif disimpan via EncryptedSharedPreferences (fallback aman)
- [x] Polling adaptif untuk hemat baterai (500ms saat playing, lebih lambat saat pause/no track)
- [x] Layout responsif: kontrol membungkus pada layar sempit dan konten dapat digulir pada layar pendek
- [x] Android debug build + unit tests pass in GitHub CI
- [ ] Verifikasi build APK debug/release di device/emulator nyata
- [ ] Uji baterai/performa/background behavior di device nyata
- [ ] Review kepatuhan izin (Notification Listener / Overlay / Play Store policy)
- [ ] Beta APK (GitHub Releases) dan evaluasi Play Store

## Catatan rilis

- Wrapper `gradlew`/`gradle-wrapper.jar` belum disertakan; workflow CI memakai `gradle` dari setup action. Untuk lokal, gunakan Android Studio atau jalankan `gradle wrapper` sekali.
- Sebelum Play Store: siapkan privacy policy, justifikasi Notification Listener, dan audit data safety form.
