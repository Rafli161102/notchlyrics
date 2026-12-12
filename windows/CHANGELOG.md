# Changelog

## 2.4.0 — local patched source + production package

### Fixed
- Reliable Windows SMTC session selection; prefer actually playing music; ignore paused secondary/junk browser sessions; filter noise; reconnect `win_smtc.ps1`; playback position drift; track-key stability; paused/resume/seek/loop/track changes; duration sticky.
- Lyrics fetching + scoring + encoding; restore UTF-8; reduce broken output; filter metadata credits; JP + Korean romanization; NetEase `romalrc`; Kugou/Kuwo/LRCLIB; cache handling; source accuracy fallbacks.
- Japanese rendered output spacing; `formatRomajiSpacing`; verb recombination; `pickRomajiCandidate`; mora vs word spacing; rendered karaoke sync recomputation.
- Flicker; per-letter + per-word stable rendering; space rendering; no permanent truncation for tested long lines + extremely long scrolling; auto-fit; animation stability.
- `renderedLineProgress` + rendered-word timings + raw per kana→rendered-word recovery when Kuroshiro output aligns; `mainWords` + `backingWords`; backing timing + `backingOffsetSeconds`; backing rendering.
- `renderedWords`; `renderedParts`, `renderedWeights`; `computeRenderedLineProgress` source `renderedWords` + `mainWords`, exact mapping when available, scaling fallback otherwise.
- Fixed renderer production packaging for external `native/wasapi-loopback.exe`; packaged `win_smtc.ps1` external resource; packaged `__dirname` / `app.isPackaged` / `process.resourcesPath` paths.

### Added
- **Customization** window + tray; `customizationSnapshot`, `applyCustomizationPatch`, `resetCustomization`; `settings.json`.
- `BUILT_IN_THEMES`, custom, JSON import/export; color sync + accent + backing + text + album palette + contrast.
- `style`, `alignment`, `fontFamily`, `fontScale`, `wordSpeedScale`, `manualOffsetSeconds`, `backingOffsetSeconds`, `lineTransitions`, `animationCurve`, `reduceMotion`, `vocalAutoSyncMode`, `language`, `romanize`.
- **Animation**: dual-layer cross-dissolve + incoming + backing; per letter + per word; `renderedLineProgress`; `preglow`; `syllableLift`, `syllableScale`, `vocalGlow`, `pitchScale`; `renderingReactivity`.
- **Audio**: optional WASAPI loopback; `native/wasapi-loopback`; PCM conversion; `audio-analysis`; mid/side; pitch; spectral flux; `vocalOnset`, `vocalIntonation`, `syllableAttack`, `bpm`; `vocalAutoSyncMode`.
- `native/build-wasapi-loopback.ps1`, `native/wasapi-loopback.cpp`, `native/wasapi-loopback.exe`.
- **Tests**: `tests/lyrics-timing`, `tests/romaji-formatter`, `tests/handle-media-state`, `tests/audio-analysis`, plus existing `tests/lyrics-engine`, `tests/mpris-bridge`.
- **Docs**: `MILESTONES.md`, `CHANGELOG.md`, customization + audio + packaged release notes.
- Local **production builds** `dist/NotchLyrics Setup 2.4.0.exe`, `dist/NotchLyrics-2.4.0-x64-portable.exe`, `dist/win-unpacked`, unsigned, x64; no official `v2.4.0` GitHub Release; no claim official `v2.3.0` replacement release.
- No perfect macOS CoreAudio / vocal accuracy / perfect kanji / perfect sync claims.

### Notes
- Audio analysis is opt-in. Fallback to timestamp sync when audio unavailable.
- WASAPI output is transient in memory; no audio recording. No secrets logged.
- Unsigned local builds may trigger Windows SmartScreen.
- `renderedLineProgress` + `backingRenderedLineProgress`, source backing timing varies.
- Romanization accuracy depends on NetEase `romalrc`, Kuromoji reading, source.
