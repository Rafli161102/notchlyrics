# NotchLyrics Milestones

> Current repository baseline is `v2.4.2` (2026-12-25). The `v2.4.1` x64 NSIS build
> described below is a historical local packaging check, not the current release and
> not an official GitHub Release. CI packaging checks on `main` are recorded separately.

## Milestone 1 — Renderer clarity
**Status:** implemented + tested; extremely long lines use shrink + inside-word last resort + internal karaoke scrolling.
- per-letter + per-word karaoke, real space width, `.kword`, `.kch`, `.kch.space`, `.kch.sung`, `.kch.active`, `.kch.upcoming`, `.kch.preglow`
- no permanent truncation for tested long lines; no `-webkit-line-clamp`
- auto-fit collapsed/expanded; `MIN_FIT_PX`; `renderedLineProgress`
- no known per-frame DOM rebuild; no known full-frame flicker

**Remaining:** not every extremely long + backing + artwork combination screenshot; no dynamic notch height; `MIN_FIT_PX` + auto-scroll fallback rather than unlimited expansion.

## Milestone 2 — Synchronization
**Status:** JS timing fixes for SYNC-01..04 are implemented and tested; shared SYNC-05 corpus is passing in JS and Rust parser tests. Swift fixture tests are wired into macOS CI but cannot be run in this Windows checkout.
- `computeLineProgress`, `computeRenderedLineProgress`, `computeBackingLineProgress`, `renderedLineProgress`, `backingRenderedLineProgress`
- raw Japanese per kana `words`, `mainWords`, `backingWords`, rendered words
- CJK character-unit synthesis in JS and Swift; old cache entries are synthesized and their `hasWordTimings` metadata is corrected/persisted; combined parenthetical word arrays split into main/backing timings
- `ENGINE_CONTRACT.md`, `tests/fixtures/lyrics-regression.json`; corpus assertions in Windows, Swift, and Rust parser tests
- Community TypeScript `LyricsDocument v1` validator test reads the same fixture and checks all five languages, canonical millisecond values, and rejection of fractional timestamps; this is validator coverage, not a TypeScript playback-engine parity claim.
- `renderedWords` output builder uses incremental Kuroshiro prefix rendering + `formatRomajiSpacing`; recovers `motte ki ta`→`mottekita`, `matte i ta`→`matteita`, simple + verbal cases when rendered output comes from Kuroshiro
- `wordSpeedScale`, `endTime`, breaks, `playingLead`, `manualOffset`, `backingOffsetSeconds`, seek, pause/resume, loop, track change, duration sticky
- `tests/handle-media-state`, `tests/lyrics-timing`, `tests/lyrics-engine`

**Remaining:** NetEase `romaText`, LRCLIB/Kugou/Kuwo source accuracy paths + source rendered output + cases not produced by Kuroshiro use `renderedParts` scaling fallback; no claim every platform/source. Real vocal sync not measured.

## Milestone 3 — Japanese romaji + spacing
**Status:** implemented + tested.
- Kuroshiro + Kuromoji Hepburn `mode:"spaced"`, NetEase `romalrc`, `pickRomajiCandidate`, `formatRomajiSpacing`
- `recombineRomajiVerbSpaces`, verbal recombination, punctuation + spacing hygiene, `sa i go`, `kii te`, `motte ki ta`, `matte i ta`, `kimi ga hitori`, `kiite`, `kiite`, `saigo`, `saigo ni`
- Korean `romanizeKoreanHangul`, English; credit filtering; `CREDIT_LINE_RE`, `isCreditLine`
- `renderedWordParts` output + rendered sync recomputed
- `tests/romaji-formatter`

**Remaining:** kanji reading accuracy cannot be guaranteed; Kuromoji vs NetEase differences; no macOS `CFStringTokenizer`; not every verb; rendered output chosen from source NetEase may skip Kuroshiro mapping.

## Milestone 4 — Animation + customization
**Status:** implemented + tested.
- dual-layer outgoing cross-dissolve + incoming; per letter + per word + `preglow` + `syllable` lift + `renderedLineProgress`; `backing-enter`, `backingRenderedLineProgress`, `backingOffsetSeconds`
- progress; `reduceMotion`; `prefers-reduced-motion`; `animationCurve`
- customization: `customizationSnapshot`, `applyCustomizationPatch`, `resetCustomization`, persisted `settings.json`, `renderer/customize`, `preload-customize`, `CustomizationAPI`, `ipcMain`, `customization:*`
- `BUILT_IN_THEMES`, custom + JSON import/export, accent + backing + text + `colorSync=album|custom`, `extractAlbumPalette`, contrast, `mixRgb`, `readableOnBlack`, `contrastOnBlack`, `relativeLuminance`
- `style`, `alignment`, `fontFamily`, `fontScale`, `wordSpeedScale`, `language`, `romanize`, `lineTransitions`, `reduceMotion`, `animationCurve`
- `renderer`, `renderKaraokeText`, `renderBackingKaraokeText`, CSS vars

## Milestone 5 — Real-time audio + vocal reactive rendering
**Status:** optional Windows WASAPI + DSP implemented + tested; actual vocal auto-sync accuracy remains limited.
- `native/wasapi-loopback.cpp`, `native/wasapi-loopback.exe`, `native/build-wasapi-loopback.ps1`
- WASAPI shared loopback, float32 stereo, PCM conversion, `sampleRate`, silent, `AUDCLNT_*`, `CoInitialize`, no recorded files, no secrets
- `audio-analysis.js`, `RealtimeAudioAnalysis`, `midSide`, `detectPitch`, FFT `spectrumMagnitudes`, `positiveSpectralFlux`, `bandEnergy`, `vocalMinHz=300`, `vocalMaxHz=3400`, `vocalConfidence`, `pitchConfidence`, `vocalIntonation`, `vocalOnset`, `syllableAttack`, `bpm`, `estimateBPM`, `renderingReactivity`
- renderer `syllableLiftPx`, `syllableScale`, `vocalGlow`, `pitchScale`, `.kch.active` CSS vars
- `vocalAutoSyncMode`: `off`, `balanced`, `stableCrowded`, `aggressive`, `manual`; sensitivity + start/stop + persistence
- `startAudioAnalysis`, `stopAudioAnalysis`, `audioProc`, `audioRemainder`, `audioAnalysisState`, `emitAudioSnapshot`, `mode`, `fallback` timestamp sync; packaged `extraResources` native `.exe`
- `tests/audio-analysis`

**Not implemented:** perfect vocal isolation; perfect pitch/syllable/vocal onset; real vocal verification; actual `manualOffset`, `wordSpeedScale`, `backingOffset` auto-calibration; macOS CoreAudio pitch-scaled lift; `bpm` scaling; stable crowded test; per-platform audio test; CPU full benchmark. `vocalAutoSyncMode` currently changes reactive rendering sensitivity, not proven lyric-to-vocal offset correction.

## Milestone 6 — Release hygiene + production packaging + QA
**Historical local check (v2.4.1):** built a `v2.4.1` x64 NSIS package into an isolated temporary output; installed and uninstalled it silently in a temporary directory, verified the packaged ASAR contains the updated engine, and smoke-launched the installed app for 8 seconds with isolated user data. Existing tracked `v2.4.0` artifacts were not overwritten. No official release.
- `electron-builder` `x64`; NSIS + portable; `dist/NotchLyrics Setup 2.4.0.exe`; `dist/NotchLyrics-2.4.0-x64-portable.exe`; `dist/win-unpacked`
- `package.json build.files`, `extraResources`, `version`, `productName`, `appId`, `native`, `renderer`, `preload`, Kuroshiro; version `2.4.0`
- `win_smtc.ps1`, `audio-analysis`, `romaji-formatter`, `renderer/customize`, `preload-customize`, `native/wasapi-loopback.exe`, `native/wasapi-loopback.cpp`, `native/build-wasapi-loopback.ps1`
- full unit tests; syntax; PowerShell native; renderer; customization; no scratch `_*`; UTF-8 no `\uFFFD`; `README`; `CHANGELOG`; `MILESTONES`
- `windows/Launch-NotchLyrics.vbs`, original `Launch-NotchLyrics`, source vs packaged launch checks

**Remaining:** no ARM64 package/runtime test, Linux/macOS runtime test, code signing, or official release. No clean Windows profile full test; no screenshot model; no secrets checks beyond repo scan. Known M1/M2/M3/M5 limitations above.

## Phase 1 — Sync + engine contract (v2.4.2)
**Release status:** Phase 1 changes are included in v2.4.2. The latest macOS, Windows, Linux, Rust, Swift, and Tauri CI jobs passed; the v2.4.1 x64 installer verification remains a historical local check.

---

## Work protocol
Send `milestone selanjutnya`, `milestone N`, or `milestone N + selesaikan blocked`. Agent will implement + test + report **done / not done / verified / remaining** without inventing results.
