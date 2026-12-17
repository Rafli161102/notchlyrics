use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewWindow};

pub mod media;
pub mod settings;

use settings::Settings;

/// One lyric line returned to the frontend (mirrors core::CoreLine).
#[derive(Serialize)]
struct CoreLineOut {
    start_ms: i64,
    end_ms: i64,
    text: String,
    romaji: String,
}

/// A fetched track returned to the frontend (mirrors core::CoreTrack).
#[derive(Serialize)]
struct CoreTrackOut {
    title: String,
    artist: String,
    lines: Vec<CoreLineOut>,
}

/// Lyric line in the shape expected by `renderer/lyrics-timing.js`.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RendererLine {
    time: f64,
    end_time: f64,
    main_text: String,
    backing_text: String,
    words: Vec<serde_json::Value>,
    backing_is_suffix: bool,
}

/// Snapshot consumed by `renderer/renderer.js` (same contract as the
/// Electron shell's `notch-state` IPC payload).
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    style: String,
    track_title: String,
    artist: String,
    album: String,
    artwork_url: String,
    is_playing: bool,
    base_elapsed: f64,
    duration: f64,
    manual_offset_seconds: f64,
    word_speed_scale: f64,
    backing_offset_seconds: f64,
    animation_curve: String,
    animation_curve_css: String,
    alignment: String,
    font_family: String,
    font_scale: f64,
    line_transitions: bool,
    reduce_motion: bool,
    vocal_auto_sync_mode: String,
    vocal_intonation: f64,
    vocal_onset: f64,
    syllable_attack: f64,
    pitch_hz: f64,
    pitch_confidence: f64,
    vocal_confidence: f64,
    mid_power: f64,
    side_power: f64,
    bpm: f64,
    bpm_confidence: f64,
    syllable_lift_px: f64,
    syllable_scale: f64,
    vocal_glow: f64,
    pitch_scale: f64,
    audio_analysis_available: bool,
    audio_analysis_error: Option<String>,
    color_sync: String,
    accent_color: String,
    backing_color: String,
    text_color: String,
    idle_text: String,
    lines: Vec<RendererLine>,
    window_visible: bool,
}

struct LyricsSlot {
    /// Track key the stored lines/status belong to (empty while idle or
    /// while a fetch for the current track is pending).
    key: String,
    status: String,
    lines: Vec<RendererLine>,
    revision: u64,
}

impl Default for LyricsSlot {
    fn default() -> Self {
        LyricsSlot { key: String::new(), status: String::new(), lines: Vec::new(), revision: 0 }
    }
}

struct Shared {
    settings: Mutex<Settings>,
    lyrics: Mutex<LyricsSlot>,
    refresh_requested: AtomicBool,
}

struct AppState {
    shared: Arc<Shared>,
}

struct FetchJob {
    key: String,
    artist: String,
    title: String,
}

#[derive(Default, Clone)]
struct Playback {
    title: String,
    artist: String,
    album: String,
    duration: f64,
    base_elapsed: f64,
    last_raw_elapsed: f64,
    updated_at: Option<Instant>,
    playing: bool,
    artwork_url: String,
}

fn make_track_key(title: &str, artist: &str) -> String {
    format!("{}|{}", title.trim().to_lowercase(), artist.trim().to_lowercase())
}

fn current_elapsed(pb: &Playback, now: Instant) -> f64 {
    if !pb.playing {
        return pb.base_elapsed.max(0.0);
    }
    let dt = pb
        .updated_at
        .map(|t| now.saturating_duration_since(t).as_secs_f64())
        .unwrap_or(0.0);
    let raw = pb.base_elapsed + dt;
    if pb.duration > 0.0 {
        raw.min(pb.duration)
    } else {
        raw
    }
}

fn build_snapshot(
    shared: &Shared,
    pb: &Playback,
    current_key: &str,
    now: Instant,
) -> Snapshot {
    let cfg = shared.settings.lock().unwrap().clone();
    let slot = shared.lyrics.lock().unwrap();

    let has_current_track = !current_key.is_empty();
    let (lines, idle_text) = if has_current_track && slot.key == current_key && !slot.lines.is_empty() {
        (slot.lines.clone(), cfg.idle_text())
    } else if has_current_track {
        let searching = format!("{} {}", cfg.searching_text(), settings::clean_title(&pb.title));
        let text = if slot.status.is_empty() { searching } else { slot.status.clone() };
        (Vec::new(), text)
    } else {
        (Vec::new(), cfg.idle_text())
    };

    Snapshot {
        style: cfg.style.clone(),
        track_title: settings::clean_title(&pb.title),
        artist: settings::clean_artist(&pb.artist),
        album: pb.album.clone(),
        artwork_url: pb.artwork_url.clone(),
        is_playing: pb.playing,
        base_elapsed: current_elapsed(pb, now),
        duration: pb.duration,
        manual_offset_seconds: cfg.manual_offset_seconds,
        word_speed_scale: cfg.word_speed_scale,
        backing_offset_seconds: cfg.backing_offset_seconds,
        animation_curve: cfg.animation_curve.clone(),
        animation_curve_css: settings::animation_curve_css(&cfg.animation_curve).to_string(),
        alignment: cfg.alignment.clone(),
        font_family: cfg.font_family.clone(),
        font_scale: cfg.font_scale,
        line_transitions: cfg.line_transitions,
        reduce_motion: cfg.reduce_motion,
        vocal_auto_sync_mode: cfg.vocal_auto_sync_mode.clone(),
        // Audio-reactivity fields stay at the calm baseline: WASAPI
        // loopback analysis is not ported to the Tauri shell yet.
        vocal_intonation: 0.5,
        vocal_onset: 0.0,
        syllable_attack: 0.0,
        pitch_hz: 0.0,
        pitch_confidence: 0.0,
        vocal_confidence: 0.0,
        mid_power: 0.0,
        side_power: 0.0,
        bpm: 0.0,
        bpm_confidence: 0.0,
        syllable_lift_px: 1.4,
        syllable_scale: 1.04,
        vocal_glow: 0.35,
        pitch_scale: 1.0,
        audio_analysis_available: false,
        audio_analysis_error: None,
        color_sync: cfg.color_sync.clone(),
        accent_color: cfg.accent_color.clone(),
        backing_color: cfg.backing_color.clone(),
        text_color: cfg.text_color.clone(),
        idle_text,
        lines,
        window_visible: true,
    }
}

/// Apply one polled media state to `pb` using the same heuristics as the
/// Electron shell's `handleMediaState()`. Returns true when the visible
/// state or lyrics changed and a snapshot should be emitted.
fn apply_media_state(
    pb: &mut Playback,
    current_key: &mut String,
    next: &media::MediaState,
    shared: &Shared,
    tx: &mpsc::Sender<FetchJob>,
    now: Instant,
) -> bool {
    let title = next.title.trim().to_string();
    let artist = next.artist.trim().to_string();
    let album = next.album.clone();
    let duration = next.duration.max(0.0);
    let next_elapsed = next.elapsed.max(0.0);

    let music_like = media::is_probably_music_session(&title, &artist, duration, &next.app_id);
    // Ignore non-music sessions with a title (short videos, browser tabs).
    // An empty title is treated as "no session" → clears the current track.
    if !music_like && !title.is_empty() {
        return false;
    }
    let next_playing = next.playing && !title.is_empty();
    let incoming_key = make_track_key(&title, &artist);
    let same_as_current = incoming_key == *current_key;

    // Don't let a paused secondary session yank focus away from the
    // currently playing track.
    if !title.is_empty() && pb.playing && !pb.title.is_empty() && !next_playing && !same_as_current {
        return false;
    }

    let effective_duration = if duration > 0.0 {
        duration
    } else if same_as_current {
        pb.duration
    } else {
        0.0
    };
    let predicted = current_elapsed(pb, now);
    let track_changed = !title.is_empty() && incoming_key != *current_key;
    let cleared_track = title.is_empty() && !current_key.is_empty();
    let play_state_changed = next_playing != pb.playing;
    let meta_changed = album != pb.album
        || next.artwork_url != pb.artwork_url
        || (effective_duration - pb.duration).abs() > 2.5;
    let reported_fresh = (next_elapsed - pb.last_raw_elapsed).abs() > 0.04;
    let seeked = reported_fresh && (next_elapsed - predicted).abs() > 1.6;

    if !(track_changed || cleared_track || play_state_changed || meta_changed || seeked) {
        return false;
    }

    pb.title = title.clone();
    pb.artist = artist.clone();
    pb.album = album;
    pb.duration = effective_duration;
    pb.base_elapsed = next_elapsed;
    pb.last_raw_elapsed = next_elapsed;
    pb.updated_at = Some(now);
    pb.playing = next_playing;
    pb.artwork_url = next.artwork_url.clone();

    if track_changed {
        *current_key = incoming_key.clone();
        {
            let mut slot = shared.lyrics.lock().unwrap();
            slot.key = String::new();
            slot.lines.clear();
            slot.status = String::new();
            slot.revision += 1;
        }
        let _ = tx.send(FetchJob {
            key: incoming_key,
            artist,
            title,
        });
        return true;
    }

    if title.is_empty() && !current_key.is_empty() {
        *current_key = String::new();
        let mut slot = shared.lyrics.lock().unwrap();
        slot.key = String::new();
        slot.lines.clear();
        slot.status = String::new();
        slot.revision += 1;
    }
    true
}

fn spawn_lyrics_worker(shared: Arc<Shared>, rx: mpsc::Receiver<FetchJob>) {
    std::thread::spawn(move || {
        while let Ok(mut job) = rx.recv() {
            // Keep only the newest request if several queued up while the
            // network fetch was running.
            while let Ok(newer) = rx.try_recv() {
                job = newer;
            }
            let cache = settings::cache_path();
            if let Some(parent) = cache.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let result = notchlyrics_core::fetch_track_with_cache_path(
                &job.artist,
                &job.title,
                &cache.to_string_lossy(),
            );
            let romanize = shared.settings.lock().unwrap().romanize;
            let mut slot = shared.lyrics.lock().unwrap();
            slot.key = job.key.clone();
            slot.revision += 1;
            match result {
                Some(track) => {
                    slot.lines = track
                        .lines
                        .into_iter()
                        .map(|line| {
                            let display = if romanize && !line.romaji.trim().is_empty() {
                                line.romaji
                            } else {
                                line.text
                            };
                            RendererLine {
                                time: line.start_ms as f64 / 1000.0,
                                end_time: line.end_ms as f64 / 1000.0,
                                main_text: display,
                                backing_text: String::new(),
                                words: Vec::new(),
                                backing_is_suffix: false,
                            }
                        })
                        .collect();
                    slot.status = String::new();
                }
                None => {
                    slot.lines = Vec::new();
                    slot.status = format!(
                        "No lyrics found: {} - {}",
                        settings::clean_title(&job.title),
                        settings::clean_artist(&job.artist)
                    );
                }
            }
        }
    });
}

fn spawn_media_watcher(app: AppHandle, shared: Arc<Shared>, tx: mpsc::Sender<FetchJob>) {
    std::thread::spawn(move || {
        let mut watcher = media::MediaWatcher::new();
        let mut retry_at = Instant::now() + Duration::from_secs(2);
        let mut playback = Playback::default();
        let mut current_key = String::new();
        let mut last_revision = 0u64;
        let mut last_emit: Option<Instant> = None;

        loop {
            let now = Instant::now();
            let mut changed = false;

            if shared.refresh_requested.swap(false, Ordering::SeqCst) && !playback.title.is_empty() {
                let key = make_track_key(&playback.title, &playback.artist);
                {
                    let mut slot = shared.lyrics.lock().unwrap();
                    slot.key = String::new();
                    slot.lines.clear();
                    slot.status = String::new();
                    slot.revision += 1;
                    last_revision = slot.revision;
                }
                let _ = tx.send(FetchJob {
                    key: key.clone(),
                    artist: playback.artist.clone(),
                    title: playback.title.clone(),
                });
                current_key = key;
                changed = true;
            }

            if watcher.is_none() && now >= retry_at {
                watcher = media::MediaWatcher::new();
                retry_at = now + Duration::from_secs(2);
            }
            if let Some(w) = watcher.as_mut() {
                let state = w.poll().unwrap_or_default();
                if apply_media_state(
                    &mut playback,
                    &mut current_key,
                    &state,
                    &shared,
                    &tx,
                    now,
                ) {
                    changed = true;
                }
            }

            {
                let slot = shared.lyrics.lock().unwrap();
                if slot.revision != last_revision {
                    last_revision = slot.revision;
                    changed = true;
                }
            }

            let due = last_emit
                .map(|t| t.elapsed() >= Duration::from_secs(1))
                .unwrap_or(true);
            if changed || due {
                let snapshot = build_snapshot(&shared, &playback, &current_key, now);
                let _ = app.emit("notch-state", snapshot);
                last_emit = Some(now);
            }

            std::thread::sleep(Duration::from_millis(250));
        }
    });
}

fn apply_bounds(window: &WebviewWindow, style: &str, expanded: bool) {
    let (mx, my, mw, mh) = match window.current_monitor() {
        Ok(Some(monitor)) => {
            let scale = monitor.scale_factor();
            let pos = monitor.position();
            let size = monitor.size();
            (
                pos.x as f64 / scale,
                pos.y as f64 / scale,
                size.width as f64 / scale,
                size.height as f64 / scale,
            )
        }
        _ => (0.0, 0.0, 1920.0, 1080.0),
    };
    let (x, y, w, h) = settings::compute_bounds(style, expanded, mx, my, mw, mh);
    let _ = window.set_size(LogicalSize::new(w, h));
    let _ = window.set_position(LogicalPosition::new(x, y));
}

fn toggle_notch(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(true);
        if visible {
            let _ = window.hide();
        } else {
            let _ = window.show();
        }
    }
}

/// Version of the linked Rust core library.
#[tauri::command]
fn core_version() -> String {
    notchlyrics_core::core_version_string().to_string()
}

/// Fetch lyrics through the Rust core multi-source fallback chain
/// (LRCLIB -> NetEase -> Kugou -> Kuwo, with on-disk cache first).
/// Returns None when no source has usable lyrics.
#[tauri::command]
fn fetch_lyrics(artist: String, title: String) -> Option<CoreTrackOut> {
    notchlyrics_core::fetch_track(&artist, &title).map(|track| CoreTrackOut {
        title: track.title,
        artist: track.artist,
        lines: track
            .lines
            .into_iter()
            .map(|l| CoreLineOut {
                start_ms: l.start_ms,
                end_ms: l.end_ms,
                text: l.text,
                romaji: l.romaji,
            })
            .collect(),
    })
}

/// Forward a transport command from the notch controls to the active media
/// session ("togglePlayPause" | "next" | "previous").
#[tauri::command]
fn media_command(command: String) {
    std::thread::spawn(move || media::send_command(&command));
}

/// Resize/reposition the notch between its collapsed and expanded frame,
/// mirroring `updateWindowFrame()` in the Electron shell.
#[tauri::command]
fn set_hovered(window: WebviewWindow, state: State<'_, AppState>, expanded: bool) {
    let style = state.shared.settings.lock().unwrap().style.clone();
    apply_bounds(&window, &style, expanded);
}

/// Request a fresh lyric lookup for the current track (tray menu).
#[tauri::command]
fn refetch_lyrics(state: State<'_, AppState>) {
    state.shared.refresh_requested.store(true, Ordering::SeqCst);
}

/// Currently loaded Electron-compatible settings (diagnostics).
#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.shared.settings.lock().unwrap().clone()
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle_item = MenuItem::with_id(app, "toggle", "Show / Hide notch", true, None::<&str>)?;
    let refetch_item = MenuItem::with_id(app, "refetch", "Refetch lyrics", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit NotchLyrics", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&toggle_item, &refetch_item, &separator, &quit_item])?;
    let tray = TrayIconBuilder::with_id("main")
        .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?)
        .tooltip("NotchLyrics")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle" => toggle_notch(app),
            "refetch" => {
                if let Some(state) = app.try_state::<AppState>() {
                    state.shared.refresh_requested.store(true, Ordering::SeqCst);
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_notch(tray.app_handle());
            }
        })
        .build(app)?;
    // Keep the tray icon alive for the lifetime of the app.
    app.manage(tray);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let loaded = settings::load_settings_from_disk();
    let initial_style = loaded.style.clone();
    let shared = Arc::new(Shared {
        settings: Mutex::new(loaded),
        lyrics: Mutex::new(LyricsSlot::default()),
        refresh_requested: AtomicBool::new(false),
    });
    let (tx, rx) = mpsc::channel::<FetchJob>();
    spawn_lyrics_worker(shared.clone(), rx);

    let state_shared = shared.clone();
    tauri::Builder::default()
        .manage(AppState { shared: state_shared })
        .setup(move |app| {
            let handle = app.handle().clone();
            // Position the notch on the primary monitor using the style from
            // the user's Electron settings.
            if let Some(window) = app.get_webview_window("main") {
                apply_bounds(&window, &initial_style, false);
            }
            build_tray(&handle)?;
            spawn_media_watcher(handle, shared.clone(), tx);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            core_version,
            fetch_lyrics,
            media_command,
            set_hovered,
            refetch_lyrics,
            get_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running NotchLyrics Tauri shell");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(title: &str, artist: &str, playing: bool, elapsed: f64) -> media::MediaState {
        media::MediaState {
            playing,
            title: title.to_string(),
            artist: artist.to_string(),
            album: "Album".to_string(),
            duration: 200.0,
            elapsed,
            app_id: "spotify.exe".to_string(),
            artwork_url: String::new(),
        }
    }

    fn shared() -> Arc<Shared> {
        Arc::new(Shared {
            settings: Mutex::new(Settings::default()),
            lyrics: Mutex::new(LyricsSlot::default()),
            refresh_requested: AtomicBool::new(false),
        })
    }

    #[test]
    fn track_change_requests_lyrics_once_and_keeps_anchor() {
        let sh = shared();
        let (tx, rx) = mpsc::channel();
        let mut pb = Playback::default();
        let mut key = String::new();
        let now = Instant::now();

        assert!(apply_media_state(&mut pb, &mut key, &state("Song", "Singer", true, 12.0), &sh, &tx, now));
        assert_eq!(key, "song|singer");
        assert!(pb.playing);
        assert!(rx.try_recv().is_ok());

        // Identical poll: nothing changed, no new fetch.
        let later = now + Duration::from_millis(250);
        assert!(!apply_media_state(&mut pb, &mut key, &state("Song", "Singer", true, 12.2), &sh, &tx, later));
        assert!(rx.try_recv().is_err());

        // Seek beyond threshold re-anchors playback.
        let later2 = now + Duration::from_secs(1);
        assert!(apply_media_state(&mut pb, &mut key, &state("Song", "Singer", true, 90.0), &sh, &tx, later2));
        assert_eq!(pb.base_elapsed, 90.0);

        let snap = build_snapshot(&sh, &pb, &key, later2);
        assert_eq!(snap.track_title, "Song");
        assert_eq!(snap.artist, "Singer");
        assert!(snap.is_playing);
        assert_eq!(snap.base_elapsed, 90.0);
    }

    #[test]
    fn paused_secondary_session_does_not_steal_focus() {
        let sh = shared();
        let (tx, _rx) = mpsc::channel();
        let mut pb = Playback::default();
        let mut key = String::new();
        let now = Instant::now();
        assert!(apply_media_state(&mut pb, &mut key, &state("Song A", "Artist", true, 5.0), &sh, &tx, now));
        assert!(!apply_media_state(&mut pb, &mut key, &state("Song B", "Other", false, 30.0), &sh, &tx, now));
        assert_eq!(pb.title, "Song A");
        assert_eq!(key, "song a|artist");
    }

    #[test]
    fn short_browser_clip_is_ignored() {
        let sh = shared();
        let (tx, _rx) = mpsc::channel();
        let mut pb = Playback::default();
        let mut key = String::new();
        let mut clip = state("Random clip", "", false, 0.0);
        clip.duration = 8.0;
        clip.app_id = "msedge.exe".to_string();
        assert!(!apply_media_state(&mut pb, &mut key, &clip, &sh, &tx, Instant::now()));
        assert_eq!(key, "");
        assert!(pb.title.is_empty());
    }

    #[test]
    fn empty_session_clears_current_track() {
        let sh = shared();
        let (tx, _rx) = mpsc::channel();
        let mut pb = Playback::default();
        let mut key = String::new();
        let now = Instant::now();
        assert!(apply_media_state(&mut pb, &mut key, &state("Song", "Artist", true, 1.0), &sh, &tx, now));
        let empty = media::MediaState::default();
        assert!(apply_media_state(&mut pb, &mut key, &empty, &sh, &tx, now));
        assert_eq!(key, "");
        assert!(pb.title.is_empty());
        let snap = build_snapshot(&sh, &pb, &key, now);
        assert!(snap.lines.is_empty());
        assert_eq!(snap.idle_text, Settings::default().idle_text());
    }

    #[test]
    fn snapshot_maps_core_lines_and_romanize_toggle() {
        let sh = shared();
        let (tx, _rx) = mpsc::channel();
        let mut pb = Playback::default();
        let mut key = String::new();
        let now = Instant::now();
        apply_media_state(&mut pb, &mut key, &state("Song", "Artist", true, 0.0), &sh, &tx, now);
        {
            let mut slot = sh.lyrics.lock().unwrap();
            slot.key = key.clone();
            slot.lines = vec![RendererLine {
                time: 1.0,
                end_time: 2.0,
                main_text: "line".to_string(),
                backing_text: String::new(),
                words: Vec::new(),
                backing_is_suffix: false,
            }];
        }
        let snap = build_snapshot(&sh, &pb, &key, now);
        assert_eq!(snap.lines.len(), 1);
        assert_eq!(snap.lines[0].main_text, "line");
        assert_eq!(snap.lines[0].time, 1.0);
        let json = serde_json::to_value(&snap).unwrap();
        assert!(json.get("isPlaying").is_some());
        assert!(json.get("animationCurveCss").is_some());
        assert!(json["lines"][0].get("mainText").is_some());
        assert!(json["lines"][0].get("endTime").is_some());
    }
}
