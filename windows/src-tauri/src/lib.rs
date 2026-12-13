use serde::Serialize;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![core_version, fetch_lyrics])
        .run(tauri::generate_context!())
        .expect("error while running NotchLyrics Tauri spike");
}
