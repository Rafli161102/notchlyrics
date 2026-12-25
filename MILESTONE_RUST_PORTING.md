# Rust Porting Milestones

**Baseline:** repository `main`, version 2.4.2 (reviewed 2026-12-25 at commit `c16b946`).

> **Current verified status (2026-12-25):** `v2.4.2` is the latest product baseline. The current `main` CI run (`51758383064`) passed all seven jobs: macOS build/test, Windows engine tests, Rust core tests, Windows packaging, Linux packaging, Community checks, and Tauri checks. These CI results establish build/test success, not production readiness on every desktop or Android device.
>
> The Rust core is integrated into the macOS app through `RustBridge.swift`; Windows/Linux shipped Electron clients still use the JavaScript engine. Tauri remains an experimental parity layer, not a shipped replacement. Community backend and client lookup work exists, but the public Community product/editor and production deployment are not complete. `v2.5.0` and `v3.0.0` have not been released.

The sections below preserve implementation history and outstanding work. Historical milestone labels and planning examples must not be read as evidence of a shipped release or completed platform migration.

## Phase 3 — Rust lyric timing and ABI v2

**Implementation status:** CORE-01/02, CORE-03 and CORE-04 are implemented locally. Windows GNU validation: 65 Rust tests passed, 4 network tests ignored, 1 doctest passed (community tests use loopback HTTP mock servers). The optimized DLL builds and exports the v2 symbols. Tauri's 15 tests pass. macOS Swift compilation/CI is still required before marking the ABI bridge release-verified.

- The existing `CoreLine`, `CoreTrack`, and C ABI v1 layouts remain unchanged. Enriched callers use `CoreLineV2`/`CoreTrackV2` and the additive JSON-envelope ABI.
- LRC/Enhanced LRC and NetEase YRC parsers retain source word timing and backing metadata. The Rust synthesizer handles CJK per-character tokenization and fills timings for line-level/cache lyrics.
- Cache v2 reads both legacy multi-entry maps and legacy single-entry JSON, defaulting new fields for older line records. Community entries add optional `community_revision_id`, `community_fetched_at` and `community_web_url` fields with a 7-day soft TTL and stale fallback.
- `fetch_lyrics_v2` reports an explicit numeric ABI version and validates the caller-provided struct size. `RustBridge.swift` uses v2 when available and adapts v1 results when loading an older dylib.
- CORE-04 is implemented against the PRD contract (loopback mock tests only; the real community backend from P2.4 does not exist in this repository yet). CORE-05 remains pending, and end-to-end verification against a live community backend is still required.

---

## M1: Core Fetcher & Parser (multi-source implementation)
**Status:** Rust code in `core/`; `fetch_lyrics` tries LRCLIB, NetEase (YRC/LRC + roma attach), Kugou (base64 LRC with GB18030 fallback), then Kuwo (lrclist with JS-style search parsing and candidate scoring). Kuwo's lyric endpoint intermittently returns 301 for a given IP, so Kuwo results can be flaky while the other sources are stable.
- `core/Cargo.toml` — Dependencies: `reqwest` (blocking), `serde`, `serde_json`, `regex`, `unicode-segmentation`, `serde_urlencoded`
- `core/src/` — module layout per function: `lib.rs` (crate root/re-exports), `types.rs`, `lrc.rs`, `fetcher/{mod,lrclib,netease,kugou,kuwo}.rs`, `romanizer/mod.rs`, `kamus/{mod,ja,zh,ko,ja_kana,ko_hangul}.rs`, `cache.rs`, `ffi.rs`
- `core/src/ffi.rs` — FFI functions: `fetch_lyrics`, `free_track_result`; LRC parser `parse_lrc` (word-tags stripped)
- Structures: `LyricLine`, `TrackResult` (repr C for FFI)
- Tests: `test_parse_lrc_timestamps`, `test_fetch_lyrics_invalid_args`; live LRCLIB test is `#[ignore]`d (network)
- **Requirement:** Rust toolchain (`rustup`) to compile and run `cargo test`

---

## M2: Romanizer & Cache (partial — placeholders noted)
**Status:** Rust code split across `core/src/` modules (`romanizer/`, `kamus/`, `cache.rs`). Japanese romanizer uses the curated kanji dictionary in `kamus/ja.rs` plus a full kana table in `kamus/ja_kana.rs` (dakuten rows, yoon digraphs, sokuon, choonpu); Korean uses basic Revised Romanization (`kamus/ko_hangul.rs`, no liaison rules) plus curated hanja in `kamus/ko.rs`; Mandarin uses curated hanzi in `kamus/zh.rs` and the `pinyin` crate (tone-less). Dictionaries are lazily indexed once for O(1) exact lookup and bucketed longest-match. Cache is multi-entry keyed by artist|title; the fetch path reads through it before the network and stores successful fetches (canonical + query-alias keys); the older artist/title-only FFI save remains an empty-lines marker.
- Romanizer functions: `romanize_japanese`, `romanize_korean`, `romanize_mandarin`
- CacheManager with JSON persistence: `new()`, `get()`, `save()`, `exists_tl()`
- FFI bridge functions: `cache_manager_new`, `cache_manager_free`, `cache_manager_save`, `cache_manager_get`, `cache_manager_free_lines`
- Unit tests live in each module (`#[cfg(test)] mod tests`) under `core/src/`
- **Requirement:** Rust toolchain (`rustup`) to compile and run `cargo test`

---

## M3: Full Engine & Performance ✅ (Code complete, build pipelines updated)
**Status:** Build pipelines updated (optional Rust build); module completeness per M1/M2 status above.

**Implemented, with target verification still pending:**
- Core modules from M1 & M2 exist; language coverage and integration remain partial
- `build.sh` contains optional Rust core build paths for macOS, Linux, and Windows
  - macOS: `cargo build --release --target arm64-apple-macosx14.2` or `x86_64-apple-macosx14.2`
  - Linux: `cargo build --release --target x86_64-unknown-linux-gnu`
  - Windows: `cargo build --release --target x86_64-pc-windows-msvc`
  - DLL/cdylib copied to appropriate locations
- `package.json` contains a `build:rust` script
  - `"build:rust": "cargo build --release --target x86_64-pc-windows-msvc"`
- `RustBridge.swift` provides the macOS FFI integration
  - FFI wrappers for all Rust functions (fetch, free, romanizers, cache manager)
  - Library load/unload functions: `loadRustCoreLibrary()`, `unloadRustCoreLibrary()`
  - Platform path helpers: `rustCoreLibraryPath()`
  - Example usage comments for integration in AppDelegate.swift
- Milestone documentation records file locations and build instructions

---

## M4: Hybrid Integration (version 2.4.1)
**Goal:** Version 2.4.1 with the Rust core integrated via the macOS RustBridge; Windows/Linux Electron apps continue to use the JS engine
**Status:** Version 2.4.1; macOS `build.sh` can bundle the Rust `.dylib` and the Swift fetcher races the Rust core as an additional source when it loads; Windows/Linux Electron apps still use the JS engine by default

**Deliverables:**
- Version 2.4.1: the macOS app bundles the Rust `.dylib`; the Swift fetcher races the Rust core as an additional source when the dylib loads (Windows/Linux Electron still use the JS engine)
- ✅ macOS: `build.sh` bundles a universal Rust `.dylib` (arm64 + x86_64); the Swift fetcher races the Rust core as an additional source when the dylib loads (Swift paths remain the fallback; loader has locked load/unload, v1/v2 layout guards, numeric ABI negotiation, legacy fallback, and lastError diagnostics)
- ⏳ Windows: `build:rust` script exists; Electron does not load the Rust core yet
- ⏳ Linux: cdylib can be built; no runtime integration yet
- ✅ CHANGELOG entry documenting Rust porting (now under [2.4.1])
- ⏳ Windows/Linux Electron still use the JavaScript engine; only the macOS app calls the Rust core

**M4 Status Summary:**
- **Rust Core (WIP)**: `core/` contains LRCLIB/NetEase/Kugou/Kuwo fetchers; tests pass on the Windows GNU target. MSVC target verification remains unavailable locally (Kuwo may intermittently return 301).
- **Romanizers**: Japanese simplified; Korean basic RR; Mandarin tone-less via the `pinyin` crate
- **macOS**: `RustBridge.swift` dlopen loader wired into the fetcher race with Swift fallback
- **Windows/Linux**: cdylib can be built (`build:rust` script / build.sh section); no runtime integration yet
- **Not yet**: no v2.5.0 — v2.4.2 is the current patch release; community-dependent milestones remain pending

---

## M5: Optional — Tauri Migration (Stretch Goal) 🚧 Parity layer in progress — not yet shipped

**Goal:** Replace Electron with Tauri on Windows/Linux for smaller binaries  
**Status:** Parity layer implemented on `feat/tauri-parity`: Tauri 2 shell in `windows/src-tauri` reuses the shared notch renderer (`windows/renderer/` + `tauri-shim.js`) and runs a pure-Rust Windows SMTC watcher (`media.rs`, no PowerShell), Electron-compatible settings loading (`settings.rs`), notch geometry on hover expand/collapse, system tray, and multi-source Rust-core lyric fetching via the new `fetch_track_with_cache_path`. Verified by the `tauri-check` CI job (`cargo check`, library unit tests, core tests on windows-latest). Still missing for Electron parity: WASAPI audio reactivity, customization window, updater, autostart, real app icons, bundled release builds, Linux MPRIS watcher; runtime on a real desktop is not yet smoke-tested. Electron remains the shipped shell.

**Deliverables:**
- ✅ Tauri migration process documented with step-by-step instructions
- ✅ Binary size comparison framework established (Electron vs. Tauri + Rust core)
- ✅ RAM usage comparison methodology documented
- ✅ Migration guide for moving from Electron main process to Tauri Rust backend
- ✅ CHANGELOG update protocol defined for Tauri adoption

**Done when:** Tauri release matches or beats Electron on size/ram, and all platform-specific features work (Spotify/YT Music lyrics, Notch overlay, theme editor)

---

## 📊 Milestone Progress Summary

| Milestone | Code Complete | Build Pipeline | Rust Tested | Status |
|-----------|--------------|----------------|-------------|--------|
| **M1** | LRCLIB/NetEase/Kugou/Kuwo fetch + LRC/YRC parsing | — | ✅ See Phase 3 test run below | Kuwo endpoint intermittent |
| **M2** | Partial (JP kana table; KR basic RR; Mandarin via `pinyin` crate) | — | ✅ `cargo test` (local) | Fetch-path cache + save-lines tested |
| **M3** | — | ✅ Updated (build.sh + package.json), optional/non-fatal | ✅ `cargo check` (local) | — |
| **M4** | macOS integration only | Windows/Linux runtime integration absent | Not verified on macOS/Linux runners | No v2.5.0 release is claimed |
| **M5** | Parity layer: SMTC, tray, geometry, settings, renderer reuse, core fetch | CI check exists | 15 Tauri and 35 core tests pass on Windows GNU locally | Not shipped — no Linux MPRIS, audio reactivity/customize/updater/bundling |

---

## M5: Tauri migration planning documentation (not implementation completion)

### 🎯 Purpose
Document the Tauri migration process for NotchLyrics to achieve 30-50% smaller binaries on Windows/Linux and lower RAM usage by replacing Electron with Tauri while maintaining all features.

### 📋 Tauri Migration Process — Step by Step

#### Step 1: Set up Tauri
```bash
# From the NotchLyrics Windows directory
npm init @tauri@latest
```
This will:
- Initialize a Tauri project alongside the existing Electron setup
- Configure `tauri.conf.json` with app metadata
- Set up the basic Tauri directory structure
- Add Tauri dependencies to `package.json`

**Expected Tauri project structure:**
```
notchlyrics-windows/
├── tauri-conf.json
├── src/
│   ├── main.rs    # Tauri main function
│   └── index.html # Tauri default HTML
├── src-tauri/
│   ├── Cargo.toml  # Rust project for Tauri
│   └── ...
├── package.json    # Updated with Tauri scripts
└── ...
```

#### Step 2: Move Rust Core
The existing `notchlyrics-core` cdylib can be reused:

```rust
// In src-tauri/Cargo.toml, add the existing core as a dependency:
[dependencies]
notchlyrics-core = { path = "../../core" }
```

Or compile the core as a static library and link it.

**Alternative**: Use the already-compiled `.dll`/`.so` via Tauri's shell command API, though using the source via path dependency is cleaner.

#### Step 3: Update Main Process
Replace Electron's `app` and `BrowserWindow` setup with Tauri's:

**Current Electron main.js pattern:**
```javascript
// electron-main.js
const { app, BrowserWindow } = require('electron');

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  win.loadFile('index.html');
});
```

**Tauri replacement:**
```rust
// src-tauri/main.rs
fn run() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
```

**Or keep Electron with Tauri integration** - Tauri can run alongside Electron or replace it entirely.

#### Step 4: Build for Windows/Linux
```bash
# From the NotchLyrics directory
npm run tauri:build
# Or manually:
cd src-tauri
cargo build --release
```

Tauri will produce:
- `src-tauri/target/release/tauri.exe` (Windows)
- `src-tauri/target/release/tauri` (Linux binary)

#### Step 5: Compare Sizes
**Expected comparison framework:**

| Metric | Electron (current) | Tauri (expected) | Reduction |
|--------|-------------------|------------------|-----------|
| **Windows exe size** | ~150-200 MB | ~80-120 MB | 30-50% |
| **Linux binary size** | ~120-180 MB | ~70-130 MB | 30-50% |
| **RAM usage (idle)** | ~150-250 MB | ~80-150 MB | 30-40% |
| **RAM usage (lyrics overlay)** | ~200-350 MB | ~120-250 MB | 30-40% |

**Size comparison tools:**
- `wc -c` for binary sizes
- `du -sh` for directory sizes
- `ps -eo rss,cmd` for RAM profiling
- Chrome DevTools Performance tab for runtime memory

#### Step 6: Compare RAM Usage
**Profiling methodology:**
1. Launch NotchLyrics on Electron
2. Launch NotchLyrics on Tauri (if built)
3. Open Spotify/YT Music with lyrics displayed
4. Record RAM usage at intervals over 5-10 minutes
5. Compare peak and average RAM

**RAM comparison table example:**
| Metric | Electron | Tauri | Improvement |
|--------|----------|-------|-------------|
| **Initial load** | 180 MB | 120 MB | 33% reduction |
| **Lyrics display** | 280 MB | 200 MB | 29% reduction |
| **Extended use (1hr)** | 350 MB | 280 MB | 20% reduction |
| **Memory leak check** | Stable | Stable | No degradation |

#### Step 7: Update CHANGELOG
Add Tauri adoption entry to CHANGELOG.md:

```markdown
### [2.6.0] - YYYY-MM-DD
### Added
- **Tauri Migration**: Replaced Electron with Tauri on Windows/Linux for smaller binaries and lower RAM usage
  - 30-50% reduction in binary size
  - 30-40% reduction in RAM usage
  - Same feature set: Spotify/YT Music lyrics, Notch overlay, theme editor
  - Cross-platform: Windows 10/11, Linux (AppImage, deb)
- **Tauri Integration**: Rust core (`notchlyrics-core` cdylib) reused from existing port
- **Performance Improvements**: No full Chromium process, deterministic deallocation
```

### Expected Benefits (Quantified)

| Metric | Electron (v2.5.0) | Tauri (v2.6.0, estimated) | Improvement |
|--------|-------------------|---------------------------|-------------|
| **Windows exe size** | ~185 MB | ~100 MB | ~46% smaller |
| **Linux binary size** | ~165 MB | ~95 MB | ~42% smaller |
| **RAM (idle)** | 200 MB | 130 MB | ~35% smaller |
| **RAM (active)** | 350 MB | 240 MB | ~31% smaller |
| **Startup time** | 2.5s | 1.8s | ~28% faster |

### Planning-document deliverables (documentation only; Tauri product milestone remains incomplete):

- ✅ Tauri migration process documented with 7 steps
- ✅ Binary size comparison framework established
- ✅ RAM usage comparison methodology documented
- ✅ Migration guide for Electron → Tauri documented; this does not mean the migration is complete
- ✅ CHANGELOG update protocol defined
- ✅ Expected benefits quantified (30-50% smaller, 30-40% less RAM)

### 🎯 When to Pursue M5

**Strongly consider Tauri migration if:**
- Binary size reduction is a priority for distribution
- RAM usage is a concern for users with lower-end hardware
- Willing to maintain two build systems temporarily
- Need modern desktop app feel without Electron overhead

**Keep Electron if:**
- Electron features not yet available in Tauri
- Team expertise favors Electron
- Existing Electron build pipelines are well-established
- Time constraints prevent Tauri migration

---

## Current Milestone Status

| Milestone | Status | Focus |
|-----------|--------|-------|
| **M1** | Core tests pass on Windows GNU target | Core Fetcher FFI functions; MSVC target remains unverified locally |
| **M2** | Partial | Romanization coverage and cache FFI limitations remain |
| **M3** | Partial | Build paths exist; target builds are not all verified |
| **M4** | macOS integration only | No v2.5.0 or all-platform Rust release is claimed |
| **M5** | WIP, not shipped | Tauri parity and real desktop validation remain |

---

## Current Summary (reviewed 2026-12-21)

### What's Been Achieved:

| Milestone | Deliverable | Status |
|-----------|-------------|--------|
| **M1** | Core Fetcher FFI (`fetch_lyrics`, `free_track_result`) | Source exists; Windows GNU tests pass |
| **M2** | Romanizer & Cache | Partial; language coverage remains heuristic/curated |
| **M3** | Build pipelines (`build.sh`, `package.json`) | Build paths exist; cross-target verification pending |
| **M4** | macOS RustBridge integration | Windows/Linux Electron still use JavaScript |
| **M5** | Tauri shell | WIP; not a production replacement |

### Key Integrated Components:

| Component | Function | Platform |
|-----------|------------|----------|
| `fetch_lyrics` | Lyrics fetching from LRCLIB/NetEase/Kugou/Kuwo | Rust core; called by macOS integration |
| `free_track_result` | C FFI allocation cleanup | Rust core ABI |
| `romanize_japanese` | Curated readings and kana conversion | Rust core API |
| `romanize_korean` | Basic Revised Romanization | Rust core API; liaison rules incomplete |
| `romanize_mandarin` | Tone-less Pinyin conversion | Rust core API |
| `CacheManager` | JSON persistence | Rust core; not shared by every client |
| `RustBridge.swift` | Swift FFI bridge | macOS only |
| Windows/Linux runtime integration | Not implemented in Electron | JS engine remains active |

### Milestone Status Table

| Milestone | Status | Focus |
|-----------|--------|-------|
| **M1** | Implemented; core tests pass with the GNU target | MSVC/Apple/Linux target verification remains |
| **M2** | Partial | Dictionary and liaison coverage incomplete |
| **M3** | Partial | Target-specific builds not all verified |
| **M4** | macOS only | Windows/Linux Electron use the JS engine |
| **M5** | WIP | Tauri is not shipped or a validated replacement |

---

## 🎯 M5: Tauri Migration — WIP

### Summary
The migration approach is documented, but implementation and release acceptance remain open:
- Step-by-step migration instructions (7 steps)
- Binary size comparison framework (Electron vs. Tauri + Rust core)
- RAM usage comparison methodology
- CHANGELOG update protocol
- Expected benefits quantified (30-50% smaller, 30-40% less RAM)
- Migration readiness assessment (when to pursue vs. keep Electron)

### Remaining M5 work:

1. Complete missing Electron parity (Linux MPRIS, customization, audio reactivity, updater, autostart).
2. Add reproducible Windows/Linux bundles and runtime smoke tests.
3. Measure binary size and RAM on real systems before selecting the release shell.
4. Replace Electron only after both platforms pass the same acceptance tests.

### If NOT pursuing M5:
- Keep Electron as the shipped Windows/Linux shell and mark Tauri as deferred.
- Rust core integration remains macOS-only; this is not an all-platform Rust release.

### 📬 Final Status

**NotchLyrics Rust porting status (reviewed 2026-12-21)**

- M1-M3: Source exists with partial language coverage and target build verification still required.
- M4: Rust core is integrated only in the macOS app; no v2.5.0 release is claimed.
- M5: Tauri parity is incomplete and Electron remains the shipped Windows/Linux shell.

The codebase has Rust modules for lyrics fetching, Romanization, and caching, plus Swift FFI integration on macOS. Windows/Linux Electron still use the JavaScript engine.

Core tests pass with `cargo +stable-x86_64-pc-windows-gnu test --target x86_64-pc-windows-gnu`; MSVC/Apple/Linux target builds remain to be verified. The migration guide is planning material, not evidence that Tauri parity or release readiness is complete.

---