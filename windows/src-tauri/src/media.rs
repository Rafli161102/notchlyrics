//! Cross-platform media-session watcher.
//!
//! On Windows this talks to the System Media Transport Controls (SMTC)
//! WinRT API directly through the `windows` crate, mirroring the rules
//! of the Electron shell's `win_smtc.ps1` script (best-session scoring,
//! timeline drift compensation, artwork caching, transport commands)
//! without spawning PowerShell. On other platforms it is a stub that
//! reports no session.

use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    pub playing: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: f64,
    pub elapsed: f64,
    pub app_id: String,
    pub artwork_url: String,
}

/// Heuristic score for choosing which SMTC session represents "what the
/// user is actually playing right now". Mirrors `Select-BestSession` in
/// `win_smtc.ps1`: prefer playing sessions, sessions with an artist and a
/// real track length, and sessions whose timeline was updated recently.
/// Short clips / ads (duration <= 15s) are penalized heavily.
pub fn session_score(
    playing: bool,
    has_artist: bool,
    duration_secs: f64,
    last_update_age_secs: Option<f64>,
) -> f64 {
    let mut score = if playing { 100.0 } else { 10.0 };
    if has_artist {
        score += 30.0;
    }
    if duration_secs >= 30.0 {
        score += 25.0;
    } else if duration_secs > 0.0 && duration_secs <= 15.0 {
        score -= 55.0;
    }
    if duration_secs <= 0.0 {
        score -= 10.0;
    }
    if let Some(age) = last_update_age_secs {
        if (0.0..5.0).contains(&age) {
            score += 15.0;
        } else if age >= 30.0 {
            score -= 10.0;
        }
    }
    score
}

/// Whether a session looks like real music playback rather than a random
/// browser tab / short video. Mirrors `isProbablyMusicSession`.
pub fn is_probably_music_session(
    title: &str,
    artist: &str,
    duration_secs: f64,
    app_id: &str,
) -> bool {
    if title.trim().is_empty() {
        return false;
    }
    let app = app_id.to_ascii_lowercase();
    let browser_like = ["chrome", "brave", "edge", "firefox", "opera", "vivaldi", "chromium", "msedge"]
        .iter()
        .any(|needle| app.contains(needle));
    if browser_like && artist.trim().is_empty() && duration_secs < 20.0 {
        return false;
    }
    true
}

#[cfg(windows)]
mod platform {
    use super::{session_score, MediaState};
    use base64::Engine as _;
    use std::time::{SystemTime, UNIX_EPOCH};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionMediaProperties as MediaProperties,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus,
    };
    use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};

    /// Offset between the Windows FILETIME epoch (1601-01-01) and the Unix
    /// epoch (1970-01-01), in 100-nanosecond ticks.
    const EPOCH_DIFF_TICKS: i64 = 116_444_736_000_000_000;

    fn now_filetime_ticks() -> i64 {
        let unix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos() as i64)
            .unwrap_or(0);
        unix / 100 + EPOCH_DIFF_TICKS
    }

    fn read_artwork(thumb: &IRandomAccessStreamReference) -> String {
        let result = (|| -> windows::core::Result<String> {
            let stream = thumb.OpenReadAsync()?.join()?;
            let size = stream.Size()?;
            if size == 0 || size > 6 * 1024 * 1024 {
                return Ok(String::new());
            }
            let input = stream.GetInputStreamAt(0)?;
            let reader = DataReader::CreateDataReader(&input)?;
            let _loaded = reader.LoadAsync(size as u32)?.join()?;
            let mut bytes = vec![0u8; size as usize];
            reader.ReadBytes(&mut bytes)?;
            Ok(format!(
                "data:image/jpeg;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(&bytes)
            ))
        })();
        result.unwrap_or_default()
    }

    pub struct Smtc {
        manager: Manager,
        last_thumb_key: String,
        last_thumb_data: String,
    }

    impl Smtc {
        pub fn new() -> Option<Self> {
            let manager = Manager::RequestAsync().ok()?.join().ok()?;
            Some(Smtc {
                manager,
                last_thumb_key: String::new(),
                last_thumb_data: String::new(),
            })
        }

        fn best_session(&self) -> Option<(Session, MediaProperties)> {
            let sessions = self.manager.GetSessions().ok()?;
            let iter = sessions.First().ok()?;
            let mut best: Option<(Session, MediaProperties)> = None;
            let mut best_score = f64::NEG_INFINITY;
            let now = now_filetime_ticks();

            loop {
                if !iter.HasCurrent().unwrap_or(false) {
                    break;
                }
                let session = match iter.Current() {
                    Ok(s) => s,
                    Err(_) => break,
                };
                let has_next = iter.MoveNext().unwrap_or(false);
                let props = match session.TryGetMediaPropertiesAsync().and_then(|op| op.join()) {
                    Ok(p) => p,
                    Err(_) => {
                        if !has_next {
                            break;
                        }
                        continue;
                    }
                };
                let title = props.Title().map(|h| h.to_string_lossy()).unwrap_or_default();
                if title.trim().is_empty() {
                    if !has_next {
                        break;
                    }
                    continue;
                }
                let artist = props.Artist().map(|h| h.to_string_lossy()).unwrap_or_default();
                let playing = session
                    .GetPlaybackInfo()
                    .and_then(|info| info.PlaybackStatus())
                    .map(|s| s == PlaybackStatus::Playing)
                    .unwrap_or(false);
                let timeline = session.GetTimelineProperties().ok();
                let (duration, age) = match &timeline {
                    Some(tl) => {
                        let start = tl.StartTime().map(|t| t.Duration as f64 / 1e7).unwrap_or(0.0);
                        let end = tl.EndTime().map(|t| t.Duration as f64 / 1e7).unwrap_or(0.0);
                        let age = tl
                            .LastUpdatedTime()
                            .ok()
                            .map(|d| (now - d.UniversalTime) as f64 / 1e7)
                            .filter(|a| *a >= 0.0);
                        ((end - start).max(0.0), age)
                    }
                    None => (0.0, None),
                };
                let score = session_score(playing, !artist.trim().is_empty(), duration, age);
                if score > best_score {
                    best_score = score;
                    best = Some((session, props));
                }
                if !has_next {
                    break;
                }
            }
            best
        }

        pub fn poll(&mut self) -> Option<MediaState> {
            let (session, props) = self.best_session()?;
            let title = props.Title().map(|h| h.to_string_lossy()).unwrap_or_default();
            let artist = props.Artist().map(|h| h.to_string_lossy()).unwrap_or_default();
            let album = props.AlbumTitle().map(|h| h.to_string_lossy()).unwrap_or_default();
            let app_id = session
                .SourceAppUserModelId()
                .map(|h| h.to_string_lossy())
                .unwrap_or_default();

            let playing = session
                .GetPlaybackInfo()
                .and_then(|info| info.PlaybackStatus())
                .map(|s| s == PlaybackStatus::Playing)
                .unwrap_or(false);
            let timeline = session.GetTimelineProperties().ok();
            let mut duration = 0.0f64;
            let mut raw_pos = 0.0f64;
            if let Some(tl) = &timeline {
                let start = tl.StartTime().map(|t| t.Duration as f64 / 1e7).unwrap_or(0.0);
                let end = tl.EndTime().map(|t| t.Duration as f64 / 1e7).unwrap_or(0.0);
                duration = (end - start).max(0.0);
                raw_pos = (tl.Position().map(|t| t.Duration as f64 / 1e7).unwrap_or(0.0) - start).max(0.0);
                if playing {
                    if let Ok(updated) = tl.LastUpdatedTime() {
                        let mut drift = (now_filetime_ticks() - updated.UniversalTime) as f64 / 1e7;
                        if drift > 0.0 {
                            if drift > 3600.0 {
                                drift = 3600.0;
                            }
                            raw_pos += drift;
                        }
                    }
                }
            }
            if duration > 0.0 && raw_pos > duration {
                raw_pos = duration;
            }

            let thumb_key = format!("{}|{}|{}", title, artist, album);
            if thumb_key != self.last_thumb_key {
                self.last_thumb_key = thumb_key;
                self.last_thumb_data = props
                    .Thumbnail()
                    .ok()
                    .map(|thumb| read_artwork(&thumb))
                    .unwrap_or_default();
            }

            Some(MediaState {
                playing,
                title,
                artist,
                album,
                duration,
                elapsed: raw_pos,
                app_id,
                artwork_url: self.last_thumb_data.clone(),
            })
        }

        pub fn send_command(&self, command: &str) {
            let Some((session, _props)) = self.best_session() else {
                return;
            };
            let result = match command {
                "togglePlayPause" | "toggle" => session.TryTogglePlayPauseAsync().and_then(|op| op.join()),
                "next" => session.TrySkipNextAsync().and_then(|op| op.join()),
                "previous" => session.TrySkipPreviousAsync().and_then(|op| op.join()),
                _ => return,
            };
            let _ = result;
        }
    }

    pub fn com_init() -> bool {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
        // S_OK / S_FALSE (already initialized) are both fine.
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() }
    }

    pub fn create_smtc() -> Option<Smtc> {
        Smtc::new()
    }
}

#[cfg(not(windows))]
mod platform {
    use super::MediaState;

    pub struct Smtc;

    impl Smtc {
        pub fn new() -> Option<Self> {
            None
        }
        pub fn poll(&mut self) -> Option<MediaState> {
            None
        }
        pub fn send_command(&self, _command: &str) {}
    }

    pub fn com_init() -> bool {
        true
    }

    pub fn create_smtc() -> Option<Smtc> {
        None
    }
}

/// Handle to one media-session watcher (owned by the watcher thread).
pub struct MediaWatcher {
    smtc: platform::Smtc,
}

impl MediaWatcher {
    pub fn new() -> Option<Self> {
        platform::com_init();
        platform::create_smtc().map(|smtc| MediaWatcher { smtc })
    }

    pub fn poll(&mut self) -> Option<MediaState> {
        self.smtc.poll()
    }
}

/// Send a transport command ("togglePlayPause" | "next" | "previous") to the
/// best current media session. Blocking — call from a worker thread.
pub fn send_command(command: &str) {
    platform::com_init();
    if let Some(smtc) = platform::create_smtc() {
        smtc.send_command(command);
    }
}

/// One-shot probe used by the `smtc_probe` example for diagnostics.
/// Returns an error string when the SMTC manager could not be activated.
pub fn probe_once() -> Result<Option<MediaState>, String> {
    platform::com_init();
    match platform::create_smtc() {
        Some(mut smtc) => Ok(smtc.poll()),
        None => Err("SMTC session manager unavailable".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playing_music_beats_paused_short_clip() {
        let playing = session_score(true, true, 240.0, Some(1.0));
        let paused_clip = session_score(false, false, 10.0, Some(120.0));
        assert!(playing > paused_clip);
    }

    #[test]
    fn ads_and_short_clips_are_penalized() {
        let full_song = session_score(false, true, 180.0, None);
        let ad = session_score(false, true, 10.0, None);
        assert!(full_song - ad > 50.0);
    }

    #[test]
    fn recent_timeline_update_adds_bonus() {
        let fresh = session_score(true, true, 200.0, Some(2.0));
        let stale = session_score(true, true, 200.0, Some(45.0));
        assert!((fresh - stale - 25.0).abs() < 1e-9);
    }

    #[test]
    fn browser_sessions_need_artist_or_length() {
        assert!(!is_probably_music_session("Random video", "", 5.0, "msedge.exe"));
        assert!(is_probably_music_session("Random video", "", 5.0, "spotify.exe"));
        assert!(is_probably_music_session("Song", "Artist", 5.0, "chrome.exe"));
        assert!(is_probably_music_session("Song", "", 200.0, "chrome.exe"));
        assert!(!is_probably_music_session("", "Artist", 200.0, "spotify.exe"));
    }
}
