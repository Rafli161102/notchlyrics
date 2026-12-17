//! Electron-compatible settings loading, text cleaning, notch geometry
//! and the renderer snapshot shape.

use serde::Serialize;
use std::path::PathBuf;

/// Animation curves, matching `ANIMATION_CURVES` in `windows/main.js`.
pub fn animation_curve_css(curve: &str) -> &'static str {
    match curve {
        "spring" => "cubic-bezier(0.34, 1.56, 0.64, 1)",
        "snappy" => "cubic-bezier(0.2, 0.8, 0.2, 1)",
        "gentle" => "ease",
        "linear" => "linear",
        _ => "cubic-bezier(0.22, 1, 0.36, 1)",
    }
}

fn clamp_range(val: f64, min: f64, max: f64, fallback: f64) -> f64 {
    if !val.is_finite() {
        return fallback;
    }
    val.clamp(min, max)
}

fn is_hex_color(val: &str) -> bool {
    val.len() == 7
        && val.starts_with('#')
        && val[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn one_of(val: &str, allowed: &[&str], fallback: &str) -> String {
    if allowed.contains(&val) {
        val.to_string()
    } else {
        fallback.to_string()
    }
}

/// Subset of Electron's `settings.json` that affects the notch overlay.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub style: String,
    pub romanize: bool,
    pub language: String,
    pub manual_offset_seconds: f64,
    pub theme_id: String,
    pub accent_color: String,
    pub backing_color: String,
    pub text_color: String,
    pub color_sync: String,
    pub font_family: String,
    pub font_scale: f64,
    pub alignment: String,
    pub word_speed_scale: f64,
    pub backing_offset_seconds: f64,
    pub line_transitions: bool,
    pub reduce_motion: bool,
    pub animation_curve: String,
    pub vocal_auto_sync_mode: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            style: "attachedBezel".to_string(),
            romanize: true,
            language: "en".to_string(),
            manual_offset_seconds: 0.0,
            theme_id: "golden-oled".to_string(),
            accent_color: "#F4D06F".to_string(),
            backing_color: "#FBBF24".to_string(),
            text_color: "#FFFFFF".to_string(),
            color_sync: "album".to_string(),
            font_family: "system".to_string(),
            font_scale: 1.0,
            alignment: "center".to_string(),
            word_speed_scale: 1.0,
            backing_offset_seconds: 0.0,
            line_transitions: true,
            reduce_motion: false,
            animation_curve: "smooth".to_string(),
            vocal_auto_sync_mode: "off".to_string(),
        }
    }
}

impl Settings {
    /// Apply a parsed Electron `settings.json` value over defaults. Unknown
    /// or malformed fields are ignored, mirroring `loadSettings()`.
    pub fn from_electron_json(raw: &serde_json::Value) -> Self {
        let mut s = Settings::default();
        if let Some(obj) = raw.as_object() {
            if let Some(v) = obj.get("style").and_then(|v| v.as_str()) {
                s.style = one_of(v, &["attachedBezel", "floatingIsland", "edgeDockStrip"], &s.style);
            }
            if let Some(v) = obj.get("romanize").and_then(|v| v.as_bool()) {
                s.romanize = v;
            }
            if let Some(v) = obj.get("language").and_then(|v| v.as_str()) {
                // The i18n table covers en, id, ja, ko, zh-Hans and es.
                s.language = one_of(v, &["en", "id", "ja", "ko", "zh-Hans", "es"], "en");
            }
            if let Some(v) = obj.get("manualOffsetSeconds").and_then(|v| v.as_f64()) {
                s.manual_offset_seconds = clamp_range(v, -5.0, 5.0, 0.0);
            }
            if let Some(v) = obj.get("themeId").and_then(|v| v.as_str()) {
                s.theme_id = one_of(v, &["golden-oled", "ice-blue", "mint", "rose"], "golden-oled");
            }
            if let Some(v) = obj.get("accentColor").and_then(|v| v.as_str()).filter(|v| is_hex_color(v)) {
                s.accent_color = v.to_string();
            }
            if let Some(v) = obj.get("backingColor").and_then(|v| v.as_str()).filter(|v| is_hex_color(v)) {
                s.backing_color = v.to_string();
            }
            if let Some(v) = obj.get("textColor").and_then(|v| v.as_str()).filter(|v| is_hex_color(v)) {
                s.text_color = v.to_string();
            }
            if let Some(v) = obj.get("colorSync").and_then(|v| v.as_str()) {
                s.color_sync = one_of(v, &["album", "custom"], "album");
            }
            if let Some(v) = obj.get("fontFamily").and_then(|v| v.as_str()) {
                s.font_family = one_of(v, &["system", "serif", "rounded", "monospace"], "system");
            }
            if let Some(v) = obj.get("fontScale").and_then(|v| v.as_f64()) {
                s.font_scale = clamp_range(v, 0.7, 1.4, 1.0);
            }
            if let Some(v) = obj.get("alignment").and_then(|v| v.as_str()) {
                s.alignment = one_of(v, &["center", "left"], "center");
            }
            if let Some(v) = obj.get("wordSpeedScale").and_then(|v| v.as_f64()) {
                s.word_speed_scale = clamp_range(v, 0.4, 2.2, 1.0);
            }
            if let Some(v) = obj.get("backingOffsetSeconds").and_then(|v| v.as_f64()) {
                s.backing_offset_seconds = clamp_range(v, -1.5, 1.5, 0.0);
            }
            if let Some(v) = obj.get("lineTransitions").and_then(|v| v.as_bool()) {
                s.line_transitions = v;
            }
            if let Some(v) = obj.get("reduceMotion").and_then(|v| v.as_bool()) {
                s.reduce_motion = v;
            }
            if let Some(v) = obj.get("animationCurve").and_then(|v| v.as_str()) {
                s.animation_curve = one_of(v, &["smooth", "spring", "snappy", "gentle", "linear"], "smooth");
            }
            if let Some(v) = obj.get("vocalAutoSyncMode").and_then(|v| v.as_str()) {
                s.vocal_auto_sync_mode =
                    one_of(v, &["off", "balanced", "stableCrowded", "aggressive", "manual"], "off");
            }
        }
        s
    }

    /// Mirrors `t(language, 'idleStatus')` in windows/i18n/<language>.js.
    pub fn idle_text(&self) -> String {
        match self.language.as_str() {
            "id" => "Putar musik di Chrome, Edge, Spotify, atau Apple Music".to_string(),
            "ja" => "Chrome・Edge・Spotify・Apple Musicで再生してください".to_string(),
            "ko" => "Chrome, Edge, Spotify 또는 Apple Music에서 음악을 재생하세요".to_string(),
            "zh-Hans" => "请在 Chrome、Edge、Spotify 或 Apple Music 中播放音乐".to_string(),
            "es" => "Reproduce música en Chrome, Edge, Spotify o Apple Music".to_string(),
            _ => "Play music in Chrome, Edge, Spotify, or Apple Music".to_string(),
        }
    }

    /// Mirrors `t(language, 'searchingLyrics')` in windows/i18n/<language>.js.
    pub fn searching_text(&self) -> String {
        match self.language.as_str() {
            "id" => "Mencari lirik:".to_string(),
            "ja" => "歌詞を検索中:".to_string(),
            "ko" => "가사 검색 중:".to_string(),
            "zh-Hans" => "正在搜索歌词:".to_string(),
            "es" => "Buscando letra:".to_string(),
            _ => "Searching lyrics:".to_string(),
        }
    }
}

/// Electron's per-user data directory (`app.getPath('userData')` for the
/// Windows shell, whose package name is `notchlyrics-windows`).
pub fn user_data_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.is_empty() {
                return PathBuf::from(appdata).join("notchlyrics-windows");
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("notchlyrics-windows");
        }
    }
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.is_empty() {
            return PathBuf::from(xdg).join("notchlyrics-windows");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".config").join("notchlyrics-windows");
    }
    PathBuf::from(".notchlyrics")
}

/// `settings.json` written by the Electron customization window. Shared so
/// the Tauri shell picks up the user's existing theme/style/offset.
pub fn settings_path() -> PathBuf {
    user_data_dir().join("settings.json")
}

pub fn cache_path() -> PathBuf {
    user_data_dir().join("notchlyrics-cache.json")
}

pub fn load_settings_from_disk() -> Settings {
    let path = settings_path();
    let Ok(text) = std::fs::read_to_string(&path) else {
        return Settings::default();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Settings::default();
    };
    Settings::from_electron_json(&value)
}

const PHI: f64 = 1.6180339887;

/// Collapsed/expanded dimensions (logical px) for the three notch styles,
/// mirroring `STYLE_DIMENSIONS` in `windows/main.js`.
pub fn style_dimensions(style: &str) -> ((f64, f64, f64), (f64, f64, f64)) {
    match style {
        "floatingIsland" => (
            (318.0, 48.0, 8.0),
            ((318.0 * PHI).round(), 108.0, 8.0),
        ),
        "edgeDockStrip" => (
            (488.0, 46.0, 0.0),
            (610.0, 104.0, 0.0),
        ),
        _ => (
            (336.0, 48.0, 0.0),
            ((336.0 * PHI).round(), 110.0, 0.0),
        ),
    }
}

/// Top-centered notch bounds on the primary monitor, mirroring
/// `computeBounds()` in `windows/main.js`. All inputs and outputs are in
/// logical pixels.
pub fn compute_bounds(
    style: &str,
    expanded: bool,
    monitor_x: f64,
    monitor_y: f64,
    monitor_width: f64,
    _monitor_height: f64,
) -> (f64, f64, f64, f64) {
    let (collapsed, expanded_dims) = style_dimensions(style);
    let (spec_w, spec_h, top) = if expanded { expanded_dims } else { collapsed };
    let w = (monitor_width - 24.0).min(spec_w);
    let x = (monitor_x + (monitor_width - w) / 2.0).round();
    let y = (monitor_y + top).round();
    (x, y, w.max(0.0), spec_h)
}

/// Lightweight port of `cleanTitle()` from `windows/lyrics-engine.js`:
/// strips common upload/stream suffixes so lyric providers match better.
pub fn clean_title(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    if s.is_empty() {
        return s;
    }
    // "Title | Official Video ..." / "Title // Lyrics ..."
    for (sep, markers) in [
        (" | ", vec!["official", "lyric", "lirik", "mv", "m/v", "music video", "audio", "video", "live", "topic", "visualizer", "hd", "4k", "sub", "karaoke", "full", "prod"]),
        (" // ", vec!["official", "lyric", "lirik", "mv", "m/v", "music video", "audio", "video", "live", "topic", "visualizer", "hd", "4k", "sub", "karaoke", "full", "prod"]),
    ] {
        if let Some(idx) = s.find(sep) {
            let rest = s[idx + sep.len()..].trim().to_ascii_lowercase();
            if markers.iter().any(|m| rest.starts_with(m)) {
                s = s[..idx].trim().to_string();
            }
        }
    }
    // Leading [MV] / [Lyrics] / [Audio] / [Official]
    if s.starts_with('[') {
        if let Some(end) = s.find(']') {
            let tag = s[1..end].trim().to_ascii_lowercase();
            if ["mv", "m/v", "lyric", "lyrics", "audio", "official"].contains(&tag.as_str()) {
                s = s[end + 1..].trim().to_string();
            }
        }
    }
    // Parenthesized / bracketed noise tags.
    let noise = [
        "official", "lyric", "lirik", "karaoke", "audio", "visualizer", "music video", "m/v", "mv",
        "sub indo", "sub eng", "sub indonesia", "sub english", "remaster", "slowed", "sped up",
        "speed up", "live", "hd", "4k", "explicit", "clean", "single version", "radio edit",
        "album version", "color coded", "prod.",
    ];
    let mut out = String::with_capacity(s.len());
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c == '(' || c == '[' {
            let close = if c == '(' { ')' } else { ']' };
            if let Some(rel) = chars[i + 1..].iter().position(|&x| x == close) {
                let inner: String = chars[i + 1..i + 1 + rel].iter().collect();
                let lower = inner.trim().to_ascii_lowercase();
                if noise.iter().any(|n| lower.contains(n)) {
                    i += rel + 2;
                    continue;
                }
            }
        }
        out.push(c);
        i += 1;
    }
    // Trailing " - Official Video" / "- Remastered" style suffixes.
    for suffix in [
        " - official", " - lyric", " - lirik", " - audio", " - remaster", " - single version",
        " - radio edit", " - youtube", "\u{2013} official", "\u{2014} official",
    ] {
        let lower = out.to_ascii_lowercase();
        if let Some(idx) = lower.rfind(suffix) {
            out.truncate(idx);
            break;
        }
    }
    let cleaned = out.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        raw.trim().to_string()
    } else {
        cleaned
    }
}

/// Lightweight port of `cleanArtist()` from `windows/lyrics-engine.js`.
pub fn clean_artist(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    // Suffixes stripped by Electron's cleanArtist(): " - Topic", "VEVO",
    // "Official", "Channel" (the regex allows zero whitespace before them).
    let lower = s.to_ascii_lowercase();
    let mut stripped = false;
    for dash in [" - topic", " \u{2013} topic", " \u{2014} topic", "- topic", "\u{2013} topic", "\u{2014} topic"] {
        if lower.ends_with(dash) {
            s.truncate(s.len() - dash.len());
            stripped = true;
            break;
        }
    }
    if !stripped {
        for suffix in ["vevo", "official", "channel"] {
            if lower.ends_with(suffix) && s.len() > suffix.len() {
                s.truncate(s.len() - suffix.len());
                break;
            }
        }
    }
    s = s.trim_end_matches([' ', '-', '\u{2013}', '\u{2014}']).trim().to_string();
    // Strip feat./ft./featuring and everything after it.
    let lower = s.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut cut_at: Option<usize> = None;
    for marker in ["feat.", "feat ", "ft.", "ft ", "featuring"] {
        let mut start = 0usize;
        while let Some(pos) = lower[start..].find(marker) {
            let abs = start + pos;
            let boundary_before = abs == 0
                || matches!(bytes[abs - 1], b' ' | b'(' | b'[');
            if boundary_before {
                if abs == 0 || bytes[abs - 1] != b' ' {
                    cut_at = Some(abs);
                } else {
                    cut_at = Some(abs - 1);
                }
                break;
            }
            start = abs + marker.len();
        }
        if cut_at.is_some() {
            break;
        }
    }
    if let Some(cut) = cut_at {
        s.truncate(cut);
    }
    // Drop unmatched trailing open paren/bracket left by the feat cut.
    let trimmed = s.trim().trim_end_matches(['(', '[']).trim().to_string();
    if trimmed.is_empty() {
        raw.trim().to_string()
    } else {
        trimmed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_electron() {
        let s = Settings::default();
        assert_eq!(s.style, "attachedBezel");
        assert_eq!(s.accent_color, "#F4D06F");
        assert_eq!(s.animation_curve, "smooth");
        assert_eq!(animation_curve_css("spring"), "cubic-bezier(0.34, 1.56, 0.64, 1)");
        assert!(s.romanize);
    }

    #[test]
    fn parses_electron_settings_and_clamps() {
        let raw = serde_json::json!({
            "style": "floatingIsland",
            "romanize": false,
            "language": "id",
            "manualOffsetSeconds": 9.0,
            "themeId": "mint",
            "accentColor": "#86EFAC",
            "backingColor": "not-a-color",
            "fontScale": 4.0,
            "wordSpeedScale": 0.1,
            "backingOffsetSeconds": -9.0,
            "animationCurve": "spring",
            "vocalAutoSyncMode": "balanced",
            "alignment": "left",
            "reduceMotion": true
        });
        let s = Settings::from_electron_json(&raw);
        assert_eq!(s.style, "floatingIsland");
        assert!(!s.romanize);
        assert_eq!(s.language, "id");
        assert_eq!(s.manual_offset_seconds, 5.0);
        assert_eq!(s.theme_id, "mint");
        assert_eq!(s.accent_color, "#86EFAC");
        assert_eq!(s.backing_color, "#FBBF24");
        assert_eq!(s.font_scale, 1.4);
        assert_eq!(s.word_speed_scale, 0.4);
        assert_eq!(s.backing_offset_seconds, -1.5);
        assert_eq!(s.animation_curve, "spring");
        assert_eq!(s.vocal_auto_sync_mode, "balanced");
        assert_eq!(s.alignment, "left");
        assert!(s.reduce_motion);
    }

    #[test]
    fn accepts_all_six_i18n_languages_and_localizes_status() {
        for (code, idle, searching) in [
            ("en", "Play music in Chrome, Edge, Spotify, or Apple Music", "Searching lyrics:"),
            ("id", "Putar musik di Chrome, Edge, Spotify, atau Apple Music", "Mencari lirik:"),
            ("ja", "Chrome・Edge・Spotify・Apple Musicで再生してください", "歌詞を検索中:"),
            ("ko", "Chrome, Edge, Spotify 또는 Apple Music에서 음악을 재생하세요", "가사 검색 중:"),
            ("zh-Hans", "请在 Chrome、Edge、Spotify 或 Apple Music 中播放音乐", "正在搜索歌词:"),
            ("es", "Reproduce música en Chrome, Edge, Spotify o Apple Music", "Buscando letra:"),
        ] {
            let s = Settings::from_electron_json(&serde_json::json!({ "language": code }));
            assert_eq!(s.language, code);
            assert_eq!(s.idle_text(), idle, "idle text for {code}");
            assert_eq!(s.searching_text(), searching, "searching text for {code}");
        }
        let unknown = Settings::from_electron_json(&serde_json::json!({ "language": "fr" }));
        assert_eq!(unknown.language, "en");
    }

    #[test]
    fn bounds_match_electron_for_all_styles() {
        let (x, y, w, h) = compute_bounds("attachedBezel", false, 0.0, 0.0, 1920.0, 1080.0);
        assert_eq!((x, y, w, h), (792.0, 0.0, 336.0, 48.0));
        let (x, y, w, h) = compute_bounds("attachedBezel", true, 0.0, 0.0, 1920.0, 1080.0);
        assert_eq!((x, y, w, h), (688.0, 0.0, 544.0, 110.0));
        let (x, y, w, h) = compute_bounds("floatingIsland", false, 0.0, 0.0, 1920.0, 1080.0);
        assert_eq!((x, y, w, h), (801.0, 8.0, 318.0, 48.0));
        // Narrow monitors clamp to monitor width - 24.
        let (_, _, w, _) = compute_bounds("edgeDockStrip", true, 0.0, 0.0, 500.0, 800.0);
        assert_eq!(w, 476.0);
    }

    #[test]
    fn cleans_stream_title_suffixes() {
        assert_eq!(clean_title("YOASOBI - Yoru ni Kakeru | Official Video"), "YOASOBI - Yoru ni Kakeru");
        assert_eq!(clean_title("Song (Official Music Video)"), "Song");
        assert_eq!(clean_title("[MV] Some Song"), "Some Song");
        assert_eq!(clean_title("Song - Remastered 2011"), "Song");
        assert_eq!(clean_title("Plain Title"), "Plain Title");
    }

    #[test]
    fn cleans_artist_and_collab_suffixes() {
        assert_eq!(clean_artist("Aimer - Topic"), "Aimer");
        assert_eq!(clean_artist("ArtistOfficial"), "Artist");
        assert_eq!(clean_artist("ArtistVEVO"), "Artist");
        assert_eq!(clean_artist("Singer feat. Guest"), "Singer");
        assert_eq!(clean_artist("Singer (ft. Guest)"), "Singer");
        assert_eq!(clean_artist("Band Name"), "Band Name");
    }
}
