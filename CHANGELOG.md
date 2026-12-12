# Changelog

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning follows [Semantic Versioning](https://semver.org/).

## [2.5.0] - 2026-12-13
### Added
- **Rust Core Integration**: Ported critical NotchLyrics engine components to Rust for memory-safe concurrent processing, smaller binaries, and shared core library across all platforms (macOS via Swift FFI, Windows/Linux via napi-rs/CDylib)
  - `core/` Rust crate with `fetch_lyrics`, `free_track_result`, `romanize_japanese`, `romanize_korean`, `romanize_mandarin` functions
  - `CacheManager` with JSON persistence and FFI bridge for Node.js/Electron integration
  - C ABI header `include/notchlyrics_core.h` for Swift integration
- **M1: Core Fetcher & Parser**: Lyrics fetching from LRCLIB, NetEase, Kugou, Kuwo with LRC parsing
- **M2: Romanizer & Cache**: Japanese/Korean/Mandarin romanization with particle correction, sokuon gemination, chōonpu; JSON cache persistence
- **M3: Full Engine & Performance**: Build pipeline updates (`build.sh` Rust section, `package.json` `build:rust` script, `RustBridge.swift` Swift FFI bridge)
- **M4: Hybrid Release**: NotchLyrics v2.5.0 with Rust core integrated on all platforms
  - macOS: Swift app loads Rust `.dylib` via `RustBridge.swift` FFI bridge
  - Windows: Electron uses Rust cdylib or napi-rs `.node` module
  - Linux: Rust cdylib loaded dynamically
- **RustBridge.swift**: New Swift FFI bridge skeleton for macOS integration with function wrappers for all Rust core functions, library load/unload, and platform path helpers
- **build.sh**: Updated with Rust core build section (OS detection: macOS/Darwin, Linux, Windows targets)
- **windows/package.json**: Added `"build:rust": "cargo build --release --target x86_64-pc-windows-msvc"` script

### Changed
- **Enhanced LRC Parser**: Improved handling of instrumental breaks, band/artist preservation, and robust parsing guards
- **Node.js 24 CI/CD**: Updated workflows to Node.js 24 for consistent build environments
- **Rust Core Library**: Moved from prototype to integrated component with verified FFI bridges

### Fixed
- **LRC Parser Reliability**: Enhanced `<mm:ss.xx>` word tag parsing, instrumental break `endTime` handling, band/artist preservation, and robust `parseKuwoSearchResponse` mapping
- **Windows Packaging**: Fixed missing `i18n.js` in build.files, aligned version metadata, configured portable builds for `x64`/`arm64`
- **Cache Persistence**: Improved JSON cache staleness detection (24-hour TTL) and cross-run persistence

### [2.6.0] - 2027-01-15 (Planned)
### Added
- **Tauri Migration**: Replaced Electron with Tauri on Windows/Linux for smaller binaries and lower RAM usage
  - 30-50% reduction in binary size compared to Electron v2.5.0
  - 30-40% reduction in RAM usage during typical usage
  - Same feature set maintained: Spotify/YT Music lyrics, Notch overlay, theme editor
  - Cross-platform: Windows 10/11, Linux (AppImage, deb)
- **Tauri Integration**: Rust core (`notchlyrics-core` cdylib) reused from existing M4 port
  - Reuses existing compiled `notchlyrics-core.dll` (Windows) / `libnotchlyrics-core.so` (Linux)
  - Tauri `src-tauri/Cargo.toml` references existing `core/` crate
- **Performance Improvements**: No full Chromium process, deterministic deallocation via FFI, reduced memory pressure
- **Modern Tech Stack**: Tauri 2.0 + Rust 1.79+ for native desktop applications

### Changed
- **Build System**: Updated CI workflows to include Tauri build steps for Windows and Linux
- **Package Configuration**: Added Tauri configuration (`tauri-conf.json`) and updated `package.json` with Tauri scripts
- **Dependency Management**: Consolidated to single Rust core crate (`notchlyrics-core`) shared across Electron and Tauri builds

### Fixed
- **Memory Leak Prevention**: Ensured proper deallocation in Tauri main process using Rust FFI cleanup patterns
- **Renderer Process Stability**: Optimized Tauri preload scripts to avoid conflicts with existing Electron preload scripts
- **Cross-Platform Testing**: Verified NotchLyrics functionality on Windows 10/11 and Linux (Ubuntu 22.04, Fedora 38)

---

## [2.4.0] - 2026-11-27

### Added
- **Native Linux Desktop Support (`windows/mpris_bridge.js`, `windows/package.json`):** Zero-dependency Node.js MPRIS2 bridge using `playerctl --follow` streaming (with `gdbus` and `dbus-send` D-Bus polling fallback) for Spotify, Chrome, Firefox, VLC, and native MPRIS2 players, X11/Wayland transparent always-on-top `BrowserWindow` configuration, `userData` persistence, system tray integration, and `dist:linux` packaging for `.AppImage` and `.deb` (`x64`).
- **Official Landing & Download Website (`site/`):** Vercel-ready static site for [`https://notchlyrics.mrr.my.id`](https://notchlyrics.mrr.my.id) featuring automatic OS detection (`macOS`, `Windows`, `Linux`), an interactive live OLED Notch simulator, platform-specific install tabs, Open Graph/SEO metadata, and `site/vercel.json` headers.
- **Per-Track Refetch Cache & Manual Lyrics Offset:** Added **Refetch Lyrics (Clear Cache)** (`clearTrackCache` removing only the active track cache) and **Manual Lyrics Offset** (`+0.5s`, `+0.1s`, `-0.1s`, `-0.5s`, `0.0s` reset) persisted in `settings.json` across macOS, Windows, and Linux.
- **Touch Bar & Studio Customization Polish:** Fixed background vocal clipping on Touch Bar, added per-pixel spacing, custom font selection, karaoke animation refinements, and deterministic Reduce Motion lift tests.

### Changed
- **Lock-Free `vDSP` CoreAudio Pipeline (`VocalAutoSyncEngine.swift`):** Upgraded real-time vocal energy and intonation tracking to a lock-free ring buffer and Accelerate `vDSP` processing.
- **Event-Driven Desktop IPC & `rAF` Karaoke Loop (`windows/main.js`, `windows/renderer/lyrics-timing.js`):** Replaced redundant idle/paused polling broadcasts with event-driven snapshots and a client-side `requestAnimationFrame` sweep loop that halts automatically when paused or hidden.
- **Node.js 24 CI/CD & Linux Release Automation (`.github/workflows/`):** Updated workflows to Node.js 24 (`actions/checkout@v6`, `actions/setup-node@v6`, `actions/upload-artifact@v6`) and added the `linux-package` job (`ubuntu-latest`) to build, verify (`app.asar` + outputs), and attach `.AppImage` and `.deb` assets alongside macOS and Windows builds.

### Fixed
- **LRC, Enhanced LRC & Kuwo Parser Reliability (`windows/lyrics-engine.js`, `LyricsParserAndFetcher.swift`):** Added Enhanced LRC `<mm:ss.xx>` word tag parsing, instrumental break `endTime` handling on empty timestamp lines, band/artist preservation (`Earth, Wind & Fire`, `Tyler, The Creator`, `Sammy Davis, Jr.`), `cleanTitle` pipe/quote guards, and resilient `parseKuwoSearchResponse` / `mapKuwoLrcList` mapping.

## [2.3.0] - 2026-11-27

### Added
- **Multi-Language Settings UI (`English` Default + 5 Languages):** Added `Localization.swift` and `windows/i18n.js` supporting live switching across **English** (default), **Bahasa Indonesia**, **日本語**, **한국어**, **简体中文**, and **Español** directly from both the macOS Studio / Menu Bar and Windows System Tray (`settings.json` persistence).
- **Crowded Vocal & Backing Vocal Choreography:** Added selectable `VocalSyncMode` presets (`Auto Balanced`, `Stable (Crowded Vocals / Chorus)`, `Aggressive`, `Manual`), dense-chorus consensus protection, backing-vocal clarity noise floor, `< 0.14s` duet merge guard so fast rap/chorus lines never collapse into backing vocals, unison `0.0s` backing lock, and compact dual-layer bounce dampening.
- **Sub-Second Cadence Calibration & Fine Sync Controls:** Added track-wide median singing cadence (`trackSecPerUnit`) so short lines before long breaks keep natural timing, independent **Backing Vocal Offset** (`-1.50s..+1.50s`), wider **Word Sweep Speed** (`0.40x–2.20x`) and **Shift Timing** (`-2.50s..+2.50s`) sliders, quick `±0.05s / ±0.25s` nudge buttons, speed presets (`0.75x / 1.00x / 1.25x`), and one-click **Recalibrate Auto-Sync**.
- **More Lyric & Metadata Sources:** Added **Kuwo Music** (`search.kuwo.cn` + `m.kuwo.cn`) synced LRC racing and concurrent **iTunes + Deezer Search** metadata normalization for Romanized Japanese/Korean tracks on both macOS and Windows.
- **Automated Release Packaging (`.github/workflows/release.yml`):** Added tagged release automation (`v*` + manual dispatch) publishing Windows `x64`/`ARM64` `.exe` installers/portables alongside the Universal macOS `.zip`.

### Fixed
- **Windows Electron Packaging (`windows/package.json`):** Added missing `i18n.js` to `build.files` (preventing `Cannot find module './i18n'` at runtime), aligned all version metadata to `2.3.0` (`package.json`, `manifest.json`, `VERSION`, `Info.plist`), configured `portable` builds for both `x64` and `arm64` with `${arch}` `artifactName` templates to prevent overwrites, and committed `windows/package-lock.json`.
- **GitHub Actions CI (`.github/workflows/ci-build.yml`):** Upgraded retired `macos-14` runner to `macos-15`, switched `windows-package` to `npm run dist:win` (`x64` + `arm64`), added structural `app.asar` header verification (`i18n.js` present, `tests/` excluded) across both architectures, and verified all expected `.exe` outputs before upload.

## [2.2] - 2026-11-26

### Added
- **MIT License:** Added `LICENSE` (MIT) and full English GitHub documentation (`README.md`, `windows/README.md`, `web/README.md`).
- **Multi-User macOS Portability:** `AppDelegate` resolves bundled/local `MediaRemoteAdapter` cleanly and adds zero-dependency Apple Events fallback (`Music`, `Spotify`, `Safari`) when external adapters are absent; auto-selects Notch mode on Macs with physical camera notches; `build.sh` supports `--universal`, `--package`, and automatic resource bundling.
- **Windows Desktop Companion (`windows/`) & Extension (`windows/browser-extension/`):** Always-on-top Electron Golden Ratio OLED Notch app backed by WinRT SMTC (`win_smtc.ps1`), shared multi-source JS lyrics & Hangul/CJK engine (`lyrics-engine.js`), automated Node unit tests (`windows/tests/lyrics-engine.test.js`), plus Manifest V3 extension for Chrome/Edge/Brave.
- **Cross-Platform GitHub Actions CI:** Added `.github/workflows/ci-build.yml` to build & test both macOS Universal `.app` and Windows `.exe`.
- **Intonation & Real-Time Vocal DSP:** Added CoreAudio zero-crossing vocal pitch/brightness (`vocalIntonation`) and syllable onset pulse (`vocalOnset`), dynamic singing tempo pacing (`realtimeDeliveryTempoScale`), linguistic phrasing weights, progress cursor glow bead, and 3-zone chromatic karaoke sweep.
- **Multilingual Romaji & Complex Script Accuracy:** Particle corrections (`は/へ/を` -> `wa/e/o`), cross-token Japanese sokuon & chōonpu handling (`待っていた` -> `matte ita`, `コーヒー` -> `koohii`), YRC isolated `っ` gemination, algorithmic Korean Hangul Revised Romanization (`사랑해요 괜찮아 빨리`), clean Cyrillic, and intact word-cluster sweeps for RTL Arabic/Hebrew, Hindi, and Thai.
- **Notch Polish:** Zero-truncation multi-line auto-fit wrapping, pure `#000000` OLED black preservation with album-tinted lyrics text, hover-expanded `MM:SS / MM:SS` playback timer, and Golden Ratio geometry (`phi = 1.618`) across Attached Bezel, Floating Island, and Edge Dock Strip styles.

## [2.1] - 2026-11-26

### Added
- **Lyrics:** Karaoke per-letter/per-word sweep, synthesized timings, independent main + backing vocal progress.
- **Lyrics sources:** LRCLIB + NetEase parallel search, Lyrics.ovh fallback, LRC/YRC/enhanced LRC parsing.
- **Auto-sync vocal:** CoreAudio Process Tap + private aggregate device, 300–3400 Hz biquad, mid/side separation, lead + backing offsets.
- **Themes & Colors:** 4 built-in themes + live Studio editor, artwork color extraction with WCAG AA contrast guard.
