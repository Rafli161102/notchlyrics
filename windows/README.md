# NotchLyrics for Windows (`10 / 11`) & Linux (`X11 / Wayland`)

Cross-platform Windows & Linux desktop companion and Chromium browser extension bringing TouchBarLyrics' Golden Ratio OLED Notch synchronized karaoke experience to PC desktops.

## Desktop App (`Always-On-Top` System-Wide Overlay)

Uses **Electron** for a transparent always-on-top top-center overlay paired with built-in **PowerShell WinRT `GlobalSystemMediaTransportControlsSessionManager`** (`win_smtc.ps1`) on Windows and zero-dependency **MPRIS2 (`playerctl --follow` + `gdbus`/`dbus-send` fallback)** (`mpris_bridge.js`) on Linux.

Supports Spotify, Chrome, Edge, Brave, Firefox, YouTube Music PWA, Apple Music Windows, Tidal, Rhythmbox, and VLC.

### Run Locally
```powershell
cd windows
npm install
npm test
npm start
```

### Build Windows Installer & Portable `.exe` (`x64` + `ARM64`)
```powershell
cd windows
npm install
npm run dist:win
```
Produces dual-arch NSIS installer (`NotchLyrics Setup 2.4.2.exe`), architecture-specific portables (`NotchLyrics-2.4.2-x64-portable.exe`, `NotchLyrics-2.4.2-arm64-portable.exe`), and dual-arch portable inside `windows/dist/`.

### Build Linux `.AppImage` & `.deb` (`x64`)
```sh
cd windows
npm install
npm run dist:linux
```
For optimal event-driven Linux playback tracking, install `playerctl` (`sudo apt install playerctl` / `sudo pacman -S playerctl` / `sudo dnf install playerctl`).

Also supports live System Tray language switching (`English` default, `Bahasa Indonesia`, `日本語`, `한국어`, `简体中文`, and `Español`), Refetch Lyrics (Clear Cache), and Manual Lyrics Offset (`±0.1s` / `±0.5s`).

---

## Browser Extension (`Chrome / Edge / Brave`)

For a lightweight zero-Node setup directly inside your browser:

1. Navigate to `chrome://extensions` or `edge://extensions`.
2. Toggle **Developer mode** ON.
3. Click **Load unpacked** and choose `windows/browser-extension`.
4. Play tracks on YouTube, YouTube Music, Spotify Web, SoundCloud, or Apple Music Web.

### Customization (macOS-style Studio)
Open **System Tray → NotchLyrics → Customization…**. Built-in + custom themes; accent + backing + text; album or custom color; JSON import/export; reset; notch style; alignment; fonts + scale; karaoke; `wordSpeedScale`; `backingOffsetSeconds`; `manualOffsetSeconds`; `±0.05s`; `±0.1s`; `±0.5s`; `lineTransitions`; `animationCurve`; `reduceMotion`; `vocalAutoSyncMode`; `romanize`; language. Settings persist in `settings.json`.

### Community lyrics (contract-first)
`communityLyrics` (default ON in Customization) adds the `NotchLyrics Community` source via `GET /api/v1/lyrics/lookup` with a 1500 ms deadline; when OFF no community request is made. Only track title, artist, album and duration are sent, with a short privacy note in the UI. Results are cached with `communityRevisionId`/`communityFetchedAt` metadata and a 7-day soft TTL, and stale results survive API outages. Base URL can be overridden with the `communityBaseUrl` setting or `NOTCHLYRICS_COMMUNITY_BASE_URL`. **The public community backend is not deployed yet**: the backend now lives in `community/` and is connected to Supabase locally (see `community/README.md`), but the production Vercel/DNS deployment is still pending, so the default URL fails soft (`null`) and existing LRCLIB/NetEase/Kugou/Kuwo sources continue as before. Client tests use mocked transports; the Next.js route was verified live against Supabase.

### Realtime audio (optional, Windows)
Enable `vocalAutoSyncMode` (`balanced`, `stableCrowded`, `aggressive`, `manual`, `off`). On Windows, `native/wasapi-loopback.exe` analyzes rendered output in memory. **Do not enable if system policy forbids loopback.** `WASAPI`, `DSP`, `pitch`, `onset`, `spectral flux`, `BPM`, `mid/side`, `vocalConfidence`, `vocalIntonation`, `vocalOnset`, `syllableAttack`, `renderingReactivity`. No audio is recorded. Falls back to timestamp sync. **Audio reactivity + mode are implemented; verified lyric-to-vocal accuracy, perfect vocal separation, and reliable automatic offset correction are not claimed.** See `MILESTONES.md`.

### Release verification (v2.4.1 local unsigned `x64`)
```powershell
npm test
npm run dist:win
```
Or build only x64 production targets used for verification:
```powershell
npx electron-builder --win portable nsis --x64 --publish never
```
Local outputs: `dist\NotchLyrics Setup 2.4.1.exe`, `dist\NotchLyrics-2.4.1-x64-portable.exe`, `dist\win-unpacked`. **Unsigned**; no official GitHub Release; published observed `v2.3.0`. Packaged `win_smtc.ps1`, `native/wasapi-loopback.exe`, renderer/customization, Kuroshiro assets, `audio-analysis`, `romaji-formatter`.

**Development patching:** keep edits UTF-8; don't use PowerShell `Get-Content`/`Set-Content` on Unicode; no scratch `_*`; no test logs/cache; verify no `\uFFFD`. Native helper can be rebuilt with `native\build-wasapi-loopback.ps1` (stop app first; MSVC or MinGW `g++`; Windows-only). See `CHANGELOG.md`, `MILESTONES.md`.