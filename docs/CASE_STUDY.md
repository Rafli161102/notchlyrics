# NotchLyrics — Engineering Case Study

> **Scope note:** This case study documents real architectural decisions, implementation trade-offs, and current status directly from the NotchLyrics repository (`v2.4.2`, build `5`). It intentionally omits unmeasured user counts, latency numbers, or device benchmarks that have not been verified in CI or on physical hardware.

---

## 1. The Problem

Listening to music while working on a laptop usually forces a choice between:
- switching windows to check lyrics in a full app or browser tab, or
- installing heavy overlays that cover active content, steal keyboard focus, or break across full-screen Spaces.

On top of window-management friction, open lyric sources are inconsistent:
- Some sources provide **word-level** timing (e.g., NetEase YRC), while others only provide **line-level** LRC or plain text.
- Search results frequently mix **studio**, **live**, **cover**, **remix**, **acoustic**, and **instrumental** versions, or return English translations instead of native Japanese/Korean/Chinese/Indonesian lyrics.
- Multi-script songs (Kanji, Hangul, Hanzi, Cyrillic, Arabic/Hebrew RTL) require clean romanization and direction handling without breaking cursive ligatures.

---

## 2. Design Principles

1. **Zero-focus-stealing OLED surface** — Pure `#000000` black backgrounds with Golden Ratio ($\varphi \approx 1.618$) proportions, album-matched text tints enforced to WCAG AA (`>= 4.5:1`), and zero-truncation multi-line wrapping inside Notch bounds.
2. **Contract-first cross-platform core** — A single timing and validation specification (`ENGINE_CONTRACT.md`) shared across Rust (`core/`), Swift (macOS), and JavaScript (Windows/Linux).
3. **Explicit time units** — Rust core and C FFI strictly use integer milliseconds (`i64`); Swift and JavaScript renderers use seconds. Conversions happen only at explicit adapter boundaries.
4. **Fail-soft concurrency** — Lyric lookups race within a bounded **1500 ms** client budget so one slow or unreachable provider never blocks a faster result.

---

## 3. Architecture Overview

```text
Now Playing Media (MediaRemote / SMTC WinRT / MPRIS2 / MV3 Extension)
        │
        ▼
Metadata Normalization & Cache Lookup (7-day Community TTL / 24h legacy)
        │
        ▼
Bounded Concurrent Source Race (1500 ms budget)
  ├─ NotchLyrics Community (Next.js + Supabase, contract-first)
  ├─ LRCLIB (/api/get, /api/search, ?q=)
  ├─ NetEase Cloud Music (YRC word-level / LRC)
  ├─ Kugou Music (LRC)
  └─ Kuwo Music (LRC; fallback when not returning 301)
        │
        ▼
Deterministic Source Resolver (core/src/resolver.rs)
  ├─ Hard eligibility: BCP-47 language, ±3000 ms duration, variant separation
  ├─ Explainable score trace (ScoreReason codes; popularity never used)
  └─ Deterministic tie-break: score → native timing → priority → freshness → id
        │
        ▼
Timing Synthesis & Multi-Script Romanizer (core/src/timing.rs, core/src/kamus/)
        │
        ▼
60 FPS Renderer (macOS Touch Bar & NSPanel / Electron / Browser Overlay)
  └─ macOS optional CoreAudio DSP Vocal Auto-Sync (300–3400 Hz mid/side)
```

---

## 4. Key Technical Decisions & Case Highlights

### A. Deterministic Source Selection (D4 / `core/src/resolver.rs`)
- **Before:** Sequential fallback chains could pick the first result returned rather than the best match, and could differ depending on response order.
- **After:** All providers race concurrently via `race_sources` inside the remaining **1500 ms** lookup budget. Every candidate is checked against hard eligibility rules:
  - BCP-47 primary language match (when both sides are known)
  - Duration tolerance of **±3000 ms** (when both sides are known)
  - Explicit variant separation (`live`, `cover`, `remix`, `acoustic`, `instrumental`, `studio`) parsed only from bracket groups and ` - ` suffixes so titles like *"Live Forever"* remain studio/unspecified
- **Trade-off:** Missing metadata is treated as *unknown* rather than a penalty, keeping recall high while still blocking contradictions. Synthesized word timings are never scored as native timings.

### B. Rust Core Extraction & C ABI v2
- **Problem:** Duplicating parsing, romanization, caching, and source resolution in Swift and JavaScript caused subtle drift in word-timing math and CJK tokenization.
- **Solution:** Extracted `notchlyrics-core` (`core/`) as a `cdylib` + `rlib` with a size-checked **C ABI v2** exposing millisecond word and backing-vocal windows (`CoreLineV2` / `CoreTrackV2`), while keeping ABI v1 line-only compatibility. On macOS, `RustBridge.swift` dynamically loads the universal (`arm64` + `x86_64`) dylib via `dlopen`/`dlsym` and falls back cleanly if absent.

### C. Indexed Multi-Script Romanization (`core/src/kamus/`)
- Curated dictionaries for Japanese (371 kanji words), Chinese (264 hanzi words), and Korean (144 hanja words) are lazily indexed once via `OnceLock` with O(1) exact lookup and first-character longest-match buckets.
- Ambiguous CJK-only lines (e.g., `世界` / `時間`) are intentionally left untouched rather than risking wrong cross-language readings.

### D. Real-Time Vocal Auto-Sync on macOS (`VocalAutoSyncEngine*.swift`)
- Taps system audio via CoreAudio using `300–3400 Hz` mid/side vocal separation to align lead and backing vocals, track BPM, and drive pitch/onset-reactive syllable lift.
- Gracefully falls back to timestamp-based playback when system audio permission is declined.

### E. Community Backend Contract (Not Yet Publicly Deployed)
- `community/` implements a Next.js 16 + Supabase Postgres backend with `GET /api/v1/lyrics/lookup` validated against `LyricsDocument v1` (512 KB limit, strictly increasing line starts, BCP-47 language).
- Both the Windows/Linux JS engine and Rust core enforce the same 1500 ms deadline and treat every error as no result so the app remains fully usable offline or while public deployment is pending.

---

## 5. Current Status & Open Gaps

| Area | Current State | Next Step |
| :--- | :--- | :--- |
| macOS & Windows/Linux desktop | Released (`v2.4.2`) | Align JS/Swift adapters with D4 resolver |
| Rust core & C ABI v2 | Merged on `main` (`5dbe875`) | Keep shared fixture coverage green |
| Community backend (`community/`) | Verified locally against Supabase | Deploy to Vercel + configure DNS |
| Tauri 2 shell (`windows/src-tauri/`) | WIP parity layer | Add WASAPI reactivity, settings UI, updater, MPRIS |
| Android (`android/`) | Debug-signed preview APK | Validate on physical devices (outside `v3.0.0` gate) |
| Kuwo source | Intermittent HTTP `301` by IP | Monitor fallback reliability |

---

## 6. Related Documentation

- [README.md](../README.md) — Product overview, features, and downloads
- [ENGINE_CONTRACT.md](../ENGINE_CONTRACT.md) — Shared timing, validation, and resolver contract
- [DESIGN.md](../DESIGN.md) — Visual and UX direction
- [PRD.md](../PRD.md) — Authoritative product requirements and release gates
- [MILESTONE_RUST_PORTING.md](../MILESTONE_RUST_PORTING.md) — Rust porting history and status
- [ROADMAP_UNIVERSAL_PLATFORM_25D.md](../ROADMAP_UNIVERSAL_PLATFORM_25D.md) — 25-day roadmap to `v3.0.0` RC
- [CHANGELOG.md](../CHANGELOG.md) — Release and unreleased change log
