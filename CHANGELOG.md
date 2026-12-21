# Changelog

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning follows [Semantic Versioning](https://semver.org/).

## [Unreleased]
### Added
- **Android platform roadmap (docs, PRD rev 1.2)**: added a dedicated Android track plan in `PRD.md` (section 20, `AND-*` requirements, milestones A0–A4, privacy/permission constraints) and updated `README.md` to list Android as planned (not shipped). Non-goals clarified so Android is a separate track outside the `v3.0.0` gate (iOS remains out of scope).
- **Android A1-A4 preview scaffold**: added `android/` Kotlin+Jetpack Compose project (MediaSession/NotificationListener Now Playing, LRCLIB fetch + LRC/word-tag parser, local cache, "Lirik Saya" LRC import, manual offset, overlay+notification fallback, community API client for resolve/submit/report, encrypted settings storage, adaptive polling). Android CI now builds the debug APK and runs unit tests; device validation remains outstanding.

### Fixed
- **Word-timing milestone (SYNC-01..05)**: CJK lyrics now synthesize character-level timing units in the Windows and Swift engines; legacy Windows cache entries are normalized and re-saved with consistent `hasWordTimings`; combined parenthetical backing words are partitioned into main/backing windows. Added a shared JP/KO/ZH/ID/EN parser/timing regression fixture, JS/Rust tests, a Swift test for macOS CI, and a Rust core CI job.
- **Android responsive UI and LRCLIB fallback**: wrapped controls and scrollable layout for smaller displays; malformed/non-success LRCLIB responses now fall through safely, with HTTP connections disconnected on all outcomes. Added local-server regression tests.
- **Release verification**: added a version consistency gate to the Windows engine test command, switched Windows CI packaging to `npm ci`, and made the macOS release workflow run Swift and Rust core tests before packaging.
- Windows lyrics engine: word-level timing synthesis (`windows/engine/timing.js`, ported from the Swift core) now fills per-word timings for line-level sources (LRCLIB/Kugou/Kuwo/plain LRC), calibrating a song-wide singing cadence, leaving breath margins before long gaps and pauses after punctuation, and synthesizing an independent backing-vocal window. Sources that already provide word timings (NetEase YRC) are left untouched. Also fixed a latent `const` reassignment in the fetcher's NetEase romaji supplement path.

## [2.4.2] - 2026-12-21
### Added
- **Rust core timing + ABI v2**: preserve enhanced LRC/YRC word timing and backing metadata, synthesize word timing for supported line-level sources, migrate legacy caches, and expose an additive size-checked ABI v2 while retaining ABI v1 compatibility.
- **Android preview APK**: release automation builds/tests the Android preview and attaches a debug-signed APK alongside the macOS universal archive, Windows x64/ARM64 installers and portables, and Linux AppImage/deb packages.
- **Android website downloads**: detect Android visitors, provide a direct APK selector, and explain preview/signing limitations.

### Fixed
- **Android release CI**: install current Android SDK packages, opt into experimental Compose flow layouts, and use a portable loopback HTTP server in LRCLIB tests.
- **Version consistency**: bump desktop, Rust, Tauri, extension, and website release metadata to 2.4.2.

## [2.4.1] - 2026-12-17
### Added
- **Rust core crate (`core/`, v2.4.1)**: `notchlyrics-core` cdylib + rlib with a C ABI (`include/notchlyrics_core.h`) for Swift/macOS integration
  - `fetch_lyrics`: multi-source fallback LRCLIB -> NetEase (YRC/LRC with roma attach) -> Kugou (base64 LRC, GB18030 fallback) -> Kuwo (lrclist, JS-style search parsing + candidate scoring); synced lyrics preferred, plain lyrics get estimated timing. Note: Kuwo's lyric endpoint intermittently answers 301 for a given IP, so Kuwo results can be flaky while the other sources are stable.
  - LRC parser (`parse_lrc`) with unit tests; the live-network fetch test is `#[ignore]`d
  - Romanizers: curated kanji/hanzi/hanja dictionaries (`core/src/kamus/`) with lazy indexed longest-match readings — 371 Japanese kanji words (Hepburn romaji), 264 Chinese hanzi words (tone-less pinyin, disambiguating heteronyms such as 音乐/银行/长大), 144 Korean hanja words (Revised Romanization); Japanese kana table (dakuten rows, yoon digraphs, sokuon gemination, choonpu, context-aware は/へ/を particles); Korean Hangul Revised Romanization (Hangul decomposition, no cross-syllable liaison rules); Mandarin tone-less pinyin via the `pinyin` crate with curated words taking precedence; `romaji_for` now romanizes Hangul and romanizes kanji-only lines only when one language's table has strictly higher character coverage (ambiguous lines like 世界/時間 are left untouched)
  - `CacheManager` multi-entry JSON cache keyed by artist|title with FFI bridge (`cache_manager_*`); `cache_manager_save_lines` stores full lyric lines (round-trip tested), and the fetch path now reads through the cache before hitting the network and stores successful fetches afterwards (canonical + query-alias keys); the older artist/title-only save remains an empty-lines marker
- **Per-language localization files**: Windows UI strings split into `windows/i18n/{en,id,ja,ko,zh-Hans,es}.js` (`code`, `name`, `translations`) with `windows/i18n.js` kept as the aggregator/loader exporting `LANGUAGES`, `TRANSLATIONS`, `t` so `main.js`, tests and packaging keep working unchanged; macOS Swift strings split into `Localization/{English,Indonesian,Japanese,Korean,ChineseSimplified,Spanish}.swift` and merged by `L10n.translations` in `Localization.swift` (same key/language shape as before; all 1,116 values preserved). `build.sh` and `tests/run.sh` compile `Localization/*.swift`, `windows/package.json` ships `i18n/**/*`, and the CI asar checks require `i18n`
- **Kamus folder & indexed dictionaries (`core/src/kamus/`)**: language tables moved into one dictionary folder (`ja.rs`, `zh.rs`, `ko.rs`) plus `ja_kana.rs` and `ko_hangul.rs` data tables, with a `README.md` guide. Each language is lazily indexed once (`OnceLock`): O(1) exact lookup via a hash map and first-character longest-match buckets, so romanizers no longer scan the whole table or allocate a `Vec<char>` per lookup. Existing `romaji_for` ambiguity rules are unchanged (ambiguous CJK-only lines stay untouched).
- **Module refactor by function**:
  - Rust core: `core/src/lib.rs` (2,010 lines) is now a small crate root re-exporting `types`, `lrc`, `fetcher/{lrclib,netease,kugou,kuwo}`, `romanizer`, `kamus`, `cache`, and `ffi`; public API is unchanged.
  - Windows engine: `windows/lyrics-engine.js` keeps its full public export surface as an aggregator over `windows/engine/{text,romanizer,scoring,parsers,cache,http,kuwo,fetcher,timing}.js`.
  - Windows main process: `main.js` leaf helpers live in `windows/app/{logger,romanizer,audio-monitor,tray,customization-window}.js` (tray menu and Studio customization window/IPC moved behind factory functions with injected state accessors; packaged via `app/**/*` and checked in CI asar validation). `handleMediaState`/`makeTrackKey`/`isProbablyMusicSession` stay in `main.js` so the existing test extraction keeps working.
  - macOS Swift: split by concern into `LyricsModelsAndCache.swift`, `LyricsParserAndFetcher.swift` + `+Scoring`, `+Sources`, `+AsianSources`, `+Fallback`, `+Parsing`; `TextRomanizer.swift` + `ArtworkPaletteExtractor.swift`; `ThemeEnums.swift` + `TouchBarTheme.swift`; `ThemeEditorWindow.swift` + `+UI.swift`; `AppDelegate.swift` + `+Media`, `+Render`, `+Menu`; `TouchBarLyricsView.swift` + `+Transitions`, `+Rendering`; `VocalAutoSyncEngine.swift` + `+Alignment`, `+DSP`; plus `NowPlayingState.swift`. Cross-file extension members are internal instead of file-private; `tests/run.sh` lists updated (no behavior change).
- **Tauri settings parity**: `settings.rs` now accepts all six UI language codes (`en`, `id`, `ja`, `ko`, `zh-Hans`, `es`) instead of only `en`/`id`/`ja`, and localizes idle/searching status text for all six to match `windows/i18n/*.js`
- **RustBridge.swift**: real `dlopen`/`dlsym` loader (`RustCoreLoader`) implementing fetch/romanize/cache entry points with stub-identical fallback when the library is absent; the Swift fetcher now races the Rust core as an additional source whenever the bundled dylib loads; hardened with a thread-safe locked load/unload, ABI struct-size guard, core-version handshake (`notchlyrics_core_version`) and `lastError` diagnostics
- **build.sh**: optional Rust core build section — correct Rust target triples and `target/<triple>/release/` artifact paths, skips cleanly when `cargo` is absent and never fails the app build; on macOS the core `.dylib` is now built for both `aarch64-apple-darwin` and `x86_64-apple-darwin` and merged with `lipo` (universal); the bundled `.dylib` is signed before the app bundle, and the macOS release job installs the Rust toolchain plus the Apple target triples
- **windows/package.json**: `build:rust` script (`cargo build --release --target x86_64-pc-windows-msvc`)
- **Tauri shell (`windows/src-tauri`, parity stage)**: Tauri 2 shell that reuses the shared Electron notch renderer (`windows/renderer/`, bridged via `tauri-shim.js` exposing the same `window.NotchLyricsDesktop` API) with a pure-Rust Windows media watcher (`media.rs`): direct SMTC WinRT access (no PowerShell spawn) with best-session scoring, timeline drift compensation, artwork data-URL caching and transport commands; Electron-compatible `settings.json` loading (`settings.rs`, clamped and unit-tested), notch geometry (`compute_bounds` for all three styles) on hover expand/collapse, system tray (show/hide, refetch lyrics, quit), multi-source Rust-core lyric fetching on a worker thread with Electron-style `handleMediaState` heuristics (ignore short browser clips, paused secondary sessions don't steal focus, seek detection), and the new `fetch_track_with_cache_path` API so the cache lives in the shared user-data dir. `core_version`/`fetch_lyrics`/`media_command`/`set_hovered`/`refetch_lyrics`/`get_settings` commands; `tauri-check` CI job now runs `cargo check` plus library unit tests and core tests. Still missing: WASAPI audio reactivity, customization window, updater, autostart, real app icons, bundled release builds, non-Windows media source (MPRIS); Electron remains the shipped shell

### Notes
- This is **a release**: `VERSION` is `2.4.1`; the macOS app bundles the Rust core via the Swift RustBridge, while the Windows/Linux Electron apps still use the JS engine. The Tauri shell remains a WIP parity layer.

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
