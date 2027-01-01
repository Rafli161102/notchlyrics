//! Deterministic source resolver (D4/D14).
//!
//! Collects lyric candidates from one or more sources, applies hard matching
//! rules (language, duration, track variant, artist/title identity), ranks the
//! eligible candidates with an explainable score, and provides a bounded
//! non-blocking source race. Ranking never uses popularity or play counts.

use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::types::{CoreLineV2, ParsedTrack};

/// Client lookup budget from PRD §8.3 / D-09.
pub const LOOKUP_DEADLINE_MS: u64 = 1500;
/// Same duration window the Community lookup uses.
pub const DURATION_TOLERANCE_MS: i64 = 3000;
const DURATION_CLOSE_MS: i64 = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceKind {
    Local,
    Community,
    Lrclib,
    Netease,
    Kugou,
    Kuwo,
    #[default]
    Other,
}

impl SourceKind {
    pub(crate) fn priority(self) -> u8 {
        match self {
            SourceKind::Local => 0,
            SourceKind::Community => 1,
            SourceKind::Lrclib => 2,
            SourceKind::Netease => 3,
            SourceKind::Kugou => 4,
            SourceKind::Kuwo => 5,
            SourceKind::Other => 6,
        }
    }

    pub(crate) fn label(self) -> &'static str {
        match self {
            SourceKind::Local => "local",
            SourceKind::Community => "community",
            SourceKind::Lrclib => "lrclib",
            SourceKind::Netease => "netease",
            SourceKind::Kugou => "kugou",
            SourceKind::Kuwo => "kuwo",
            SourceKind::Other => "other",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Variant {
    Studio,
    Live,
    Cover,
    Remix,
    Acoustic,
    Instrumental,
    #[default]
    Unknown,
}

impl Variant {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Variant::Studio => "studio",
            Variant::Live => "live",
            Variant::Cover => "cover",
            Variant::Remix => "remix",
            Variant::Acoustic => "acoustic",
            Variant::Instrumental => "instrumental",
            Variant::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TimingOrigin {
    Native,
    Synthesized,
    #[default]
    LineOnly,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ResolverQuery {
    pub title: String,
    pub artist: String,
    pub duration_ms: Option<i64>,
    pub language: Option<String>,
    /// Explicit desired variant; when `None` the variant marker (if any) in
    /// `title` is used instead.
    pub variant: Option<Variant>,
}

impl ResolverQuery {
    pub fn new(artist: &str, title: &str) -> Self {
        Self {
            title: title.to_string(),
            artist: artist.to_string(),
            ..Self::default()
        }
    }

    pub fn with_duration_ms(mut self, duration_ms: i64) -> Self {
        self.duration_ms = (duration_ms > 0).then_some(duration_ms);
        self
    }

    pub fn with_language(mut self, language: &str) -> Self {
        let trimmed = language.trim();
        self.language = (!trimmed.is_empty()).then(|| trimmed.to_string());
        self
    }

    pub fn with_variant(mut self, variant: Variant) -> Self {
        self.variant = Some(variant);
        self
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LyricCandidate {
    pub id: String,
    pub source: SourceKind,
    pub source_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: Option<i64>,
    pub language: Option<String>,
    pub variant: Variant,
    pub timing_origin: TimingOrigin,
    pub updated_at_ms: Option<i64>,
    pub lines: Vec<CoreLineV2>,
}

impl LyricCandidate {
    /// Build a candidate from a fetched source track. Word timing that the
    /// source returned is native; line-level sources stay `LineOnly` until
    /// synthesis runs after selection.
    pub(crate) fn from_parsed(source: SourceKind, parsed: ParsedTrack) -> Self {
        let timing_origin = if parsed.lines.iter().any(line_has_word_timing) {
            TimingOrigin::Native
        } else {
            TimingOrigin::LineOnly
        };
        let id = format!(
            "{}:{}:{}",
            source.label(),
            normalize_text(&parsed.artist),
            normalize_text(&parsed.title)
        );
        Self {
            id,
            source,
            title: parsed.title,
            artist: parsed.artist,
            timing_origin,
            lines: parsed.lines,
            ..Self::default()
        }
    }
}

fn line_has_word_timing(line: &CoreLineV2) -> bool {
    !line.words.is_empty() || !line.main_words.is_empty() || !line.backing_words.is_empty()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScoreReason {
    pub code: String,
    pub points: i32,
}

impl ScoreReason {
    fn new(code: &str, points: i32) -> Self {
        Self {
            code: code.to_string(),
            points,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CandidateScore {
    pub candidate_id: String,
    pub source: SourceKind,
    pub score: i32,
    pub reasons: Vec<ScoreReason>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RejectedCandidate {
    pub candidate_id: String,
    pub source: SourceKind,
    pub code: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Resolution {
    pub selected: Option<LyricCandidate>,
    pub ranked: Vec<CandidateScore>,
    pub rejected: Vec<RejectedCandidate>,
}

fn normalize_text(value: &str) -> String {
    value
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn positive_duration(value: Option<i64>) -> Option<i64> {
    value.filter(|duration| *duration > 0)
}

fn language_matches(want: &str, got: &str) -> bool {
    let want = want.trim().to_ascii_lowercase();
    let got = got.trim().to_ascii_lowercase();
    if want.is_empty() || got.is_empty() || want == got {
        return true;
    }
    got.starts_with(&format!("{want}-")) || want.starts_with(&format!("{got}-"))
}

fn detect_variant_in_span(span: &str) -> Variant {
    for token in span.split(|ch: char| !ch.is_alphanumeric()) {
        if token.is_empty() {
            continue;
        }
        let variant = match token {
            "live" => Variant::Live,
            "remix" | "rmx" => Variant::Remix,
            "acoustic" | "unplugged" => Variant::Acoustic,
            "cover" => Variant::Cover,
            "instrumental" | "karaoke" | "inst" => Variant::Instrumental,
            "studio" => Variant::Studio,
            _ => continue,
        };
        return variant;
    }
    Variant::Unknown
}

/// Only bracket groups and the suffix after ` - ` are treated as variant
/// markers, so titles such as "Live Forever" are not misclassified.
fn detect_variant(text: &str) -> Option<Variant> {
    let lower = text.to_lowercase();
    let mut spans: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut in_bracket = false;
    for ch in lower.chars() {
        match ch {
            '(' | '[' => {
                in_bracket = true;
                current.clear();
            }
            ')' | ']' if in_bracket => {
                in_bracket = false;
                spans.push(std::mem::take(&mut current));
            }
            _ if in_bracket => current.push(ch),
            _ => {}
        }
    }
    if let Some((_, suffix)) = lower.rsplit_once(" - ") {
        spans.push(suffix.to_string());
    }
    spans
        .iter()
        .map(|span| detect_variant_in_span(span))
        .find(|variant| *variant != Variant::Unknown)
}

fn candidate_variant(candidate: &LyricCandidate) -> Variant {
    if candidate.variant != Variant::Unknown {
        return candidate.variant;
    }
    detect_variant(&candidate.title)
        .or_else(|| candidate.album.as_deref().and_then(detect_variant))
        .unwrap_or(Variant::Unknown)
}

fn requested_variant(query: &ResolverQuery) -> Option<Variant> {
    match query.variant {
        Some(Variant::Unknown) | None => detect_variant(&query.title),
        Some(variant) => Some(variant),
    }
}

fn reject(candidate: &LyricCandidate, code: &str, detail: String) -> RejectedCandidate {
    RejectedCandidate {
        candidate_id: candidate.id.clone(),
        source: candidate.source,
        code: code.to_string(),
        detail,
    }
}

fn evaluate_candidate(
    query: &ResolverQuery,
    candidate: &LyricCandidate,
    query_title: &str,
    query_artist: &str,
    query_variant: Option<Variant>,
) -> Result<(i32, Vec<ScoreReason>), RejectedCandidate> {
    if candidate.lines.is_empty() {
        return Err(reject(candidate, "empty_lyrics", String::new()));
    }

    if let (Some(want), Some(got)) = (query.language.as_deref(), candidate.language.as_deref()) {
        if !language_matches(want, got) {
            return Err(reject(
                candidate,
                "language_mismatch",
                format!("wanted {}, got {}", want.trim(), got.trim()),
            ));
        }
    }

    let wanted_duration = positive_duration(query.duration_ms);
    let candidate_duration = positive_duration(candidate.duration_ms);
    let duration_delta = match (wanted_duration, candidate_duration) {
        (Some(want), Some(got)) => {
            let delta = want.abs_diff(got) as i64;
            if delta > DURATION_TOLERANCE_MS {
                return Err(reject(
                    candidate,
                    "duration_mismatch",
                    format!("{delta} ms outside {DURATION_TOLERANCE_MS} ms tolerance"),
                ));
            }
            Some(delta)
        }
        _ => None,
    };

    let variant = candidate_variant(candidate);
    match query_variant {
        Some(Variant::Studio) => {
            if !matches!(variant, Variant::Studio | Variant::Unknown) {
                return Err(reject(
                    candidate,
                    "variant_mismatch",
                    format!("wanted studio, got {}", variant.label()),
                ));
            }
        }
        Some(want) => {
            if variant != want {
                return Err(reject(
                    candidate,
                    "variant_mismatch",
                    format!("wanted {}, got {}", want.label(), variant.label()),
                ));
            }
        }
        None => {
            if !matches!(variant, Variant::Studio | Variant::Unknown) {
                return Err(reject(
                    candidate,
                    "variant_mismatch",
                    format!(
                        "candidate is {} but query has no variant marker",
                        variant.label()
                    ),
                ));
            }
        }
    }

    let mut score = 0;
    let mut reasons: Vec<ScoreReason> = Vec::new();
    let mut award = |code: &str, points: i32| {
        score += points;
        reasons.push(ScoreReason::new(code, points));
    };

    let candidate_title = normalize_text(&candidate.title);
    if candidate_title == query_title {
        award("title_exact", 50);
    } else if !candidate_title.is_empty()
        && (candidate_title.contains(query_title) || query_title.contains(&candidate_title))
    {
        award("title_partial", 20);
    } else {
        return Err(reject(
            candidate,
            "title_mismatch",
            format!(
                "wanted {}, got {}",
                query.title.trim(),
                candidate.title.trim()
            ),
        ));
    }

    if !query_artist.is_empty() {
        let candidate_artist = normalize_text(&candidate.artist);
        if candidate_artist == query_artist {
            award("artist_exact", 30);
        } else if !candidate_artist.is_empty()
            && (candidate_artist.contains(query_artist) || query_artist.contains(&candidate_artist))
        {
            award("artist_partial", 10);
        } else if candidate_artist.is_empty() {
            // Missing artist metadata is unknown, not a mismatch.
        } else {
            return Err(reject(
                candidate,
                "artist_mismatch",
                format!(
                    "wanted {}, got {}",
                    query.artist.trim(),
                    candidate.artist.trim()
                ),
            ));
        }
    }

    if let Some(delta) = duration_delta {
        award("duration_within_tolerance", 10);
        if delta <= DURATION_CLOSE_MS {
            award("duration_close", 2);
        }
    }

    if let Some(want) = query_variant {
        if variant == want {
            award("variant_exact", 15);
        }
    } else if variant == Variant::Studio {
        award("variant_studio", 5);
    }

    match candidate.timing_origin {
        TimingOrigin::Native => award("native_word_timings", 12),
        TimingOrigin::Synthesized => award("synthesized_word_timings", 4),
        TimingOrigin::LineOnly => {}
    }

    if candidate
        .lines
        .iter()
        .any(|line| line.backing_text.is_some() || !line.backing_words.is_empty())
    {
        award("backing_vocals", 2);
    }

    match candidate.source {
        SourceKind::Local => award("local_override", 60),
        SourceKind::Community => award("community_source", 25),
        _ => {}
    }

    Ok((score, reasons))
}

fn timing_rank(origin: TimingOrigin) -> u8 {
    match origin {
        TimingOrigin::Native => 2,
        TimingOrigin::Synthesized => 1,
        TimingOrigin::LineOnly => 0,
    }
}

fn stable_candidate_key(candidate: &LyricCandidate) -> String {
    serde_json::to_string(candidate).unwrap_or_default()
}

/// Resolve the best eligible candidate and return a deterministic, explainable
/// ranking. Identical inputs and candidate sets always produce the same order,
/// independent of the order candidates were supplied in.
pub fn resolve_candidates(query: &ResolverQuery, candidates: Vec<LyricCandidate>) -> Resolution {
    let query_title = normalize_text(&query.title);
    if query_title.is_empty() {
        let mut rejected: Vec<RejectedCandidate> = candidates
            .iter()
            .map(|candidate| reject(candidate, "query_title_empty", String::new()))
            .collect();
        sort_rejected(&mut rejected);
        return Resolution {
            selected: None,
            ranked: Vec::new(),
            rejected,
        };
    }

    let query_artist = normalize_text(&query.artist);
    let query_variant = requested_variant(query);
    let mut eligible: Vec<(LyricCandidate, i32, Vec<ScoreReason>)> = Vec::new();
    let mut rejected: Vec<RejectedCandidate> = Vec::new();

    for candidate in candidates {
        match evaluate_candidate(
            query,
            &candidate,
            &query_title,
            &query_artist,
            query_variant,
        ) {
            Ok((score, reasons)) => eligible.push((candidate, score, reasons)),
            Err(rejection) => rejected.push(rejection),
        }
    }

    eligible.sort_by(|(left, left_score, _), (right, right_score, _)| {
        right_score
            .cmp(left_score)
            .then_with(|| timing_rank(right.timing_origin).cmp(&timing_rank(left.timing_origin)))
            .then_with(|| left.source.priority().cmp(&right.source.priority()))
            .then_with(|| {
                right
                    .updated_at_ms
                    .unwrap_or(i64::MIN)
                    .cmp(&left.updated_at_ms.unwrap_or(i64::MIN))
            })
            .then_with(|| left.id.cmp(&right.id))
            .then_with(|| stable_candidate_key(left).cmp(&stable_candidate_key(right)))
    });

    sort_rejected(&mut rejected);
    let ranked: Vec<CandidateScore> = eligible
        .iter()
        .map(|(candidate, score, reasons)| CandidateScore {
            candidate_id: candidate.id.clone(),
            source: candidate.source,
            score: *score,
            reasons: reasons.clone(),
        })
        .collect();
    let selected = eligible
        .into_iter()
        .next()
        .map(|(candidate, _, _)| candidate);

    Resolution {
        selected,
        ranked,
        rejected,
    }
}

fn sort_rejected(rejected: &mut [RejectedCandidate]) {
    rejected.sort_by(|left, right| {
        left.candidate_id
            .cmp(&right.candidate_id)
            .then_with(|| left.source.priority().cmp(&right.source.priority()))
            .then_with(|| left.code.cmp(&right.code))
            .then_with(|| left.detail.cmp(&right.detail))
    });
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceOutcome<T> {
    pub source: SourceKind,
    pub value: Option<T>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RaceResult<T> {
    /// Completed sources in task input order (including `None` outcomes).
    pub completed: Vec<SourceOutcome<T>>,
    /// Sources that had not reported when the deadline expired.
    pub timed_out: Vec<SourceKind>,
    pub elapsed_ms: u64,
}

/// Boxed source closure raced by [`race_sources`].
pub type SourceTask<T> = Box<dyn FnOnce() -> Option<T> + Send>;

/// Run source tasks concurrently and collect whatever finishes before the
/// deadline. Slow or hung sources never block a completed one past `deadline`.
pub fn race_sources<T: Send + 'static>(
    tasks: Vec<(SourceKind, SourceTask<T>)>,
    deadline: Duration,
) -> RaceResult<T> {
    let total = tasks.len();
    let mut sources = Vec::with_capacity(total);
    let (sender, receiver) = mpsc::channel::<(usize, SourceKind, Option<T>)>();
    for (index, (source, task)) in tasks.into_iter().enumerate() {
        sources.push(source);
        let sender = sender.clone();
        std::thread::spawn(move || {
            let value = task();
            let _ = sender.send((index, source, value));
        });
    }
    drop(sender);

    let started = Instant::now();
    let deadline_at = started + deadline;
    let mut finished = vec![false; total];
    let mut completed_raw: Vec<(usize, SourceKind, Option<T>)> = Vec::new();

    while completed_raw.len() < total {
        let now = Instant::now();
        if now >= deadline_at {
            break;
        }
        match receiver.recv_timeout(deadline_at.saturating_duration_since(now)) {
            Ok((index, source, value)) => {
                if index < finished.len() {
                    finished[index] = true;
                }
                completed_raw.push((index, source, value));
            }
            Err(mpsc::RecvTimeoutError::Timeout) => break,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    let elapsed_ms = started.elapsed().as_millis() as u64;
    completed_raw.sort_by_key(|(index, _, _)| *index);
    let completed = completed_raw
        .into_iter()
        .map(|(_, source, value)| SourceOutcome { source, value })
        .collect();
    let mut timed_out: Vec<SourceKind> = sources
        .iter()
        .enumerate()
        .filter(|(index, _)| !finished[*index])
        .map(|(_, source)| *source)
        .collect();
    timed_out.sort_by_key(|source| source.priority());

    RaceResult {
        completed,
        timed_out,
        elapsed_ms,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::CoreWordV2;
    use std::collections::HashMap;

    fn base_line() -> CoreLineV2 {
        let mut line = CoreLineV2::new(1000, "hello world".into(), "hello world".into());
        line.end_ms = 3000;
        line
    }

    fn candidate(
        id: &str,
        source: SourceKind,
        title: &str,
        artist: &str,
        variant: Variant,
        timing: TimingOrigin,
    ) -> LyricCandidate {
        LyricCandidate {
            id: id.to_string(),
            source,
            title: title.to_string(),
            artist: artist.to_string(),
            variant,
            timing_origin: timing,
            lines: vec![base_line()],
            ..LyricCandidate::default()
        }
    }

    fn reason_points(score: &CandidateScore) -> HashMap<&str, i32> {
        score
            .reasons
            .iter()
            .map(|reason| (reason.code.as_str(), reason.points))
            .collect()
    }

    #[test]
    fn exact_title_and_artist_outrank_partial_match_with_reasons() {
        let query = ResolverQuery::new("Artist", "Song");
        let exact = candidate(
            "exact",
            SourceKind::Lrclib,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::LineOnly,
        );
        let partial = candidate(
            "partial",
            SourceKind::Lrclib,
            "Song (Remastered)",
            "Artist",
            Variant::Unknown,
            TimingOrigin::LineOnly,
        );
        let resolution = resolve_candidates(&query, vec![partial, exact]);
        let selected = resolution.selected.expect("exact candidate selected");
        assert_eq!(selected.id, "exact");
        assert_eq!(resolution.ranked.len(), 2);
        assert_eq!(resolution.ranked[0].candidate_id, "exact");
        assert_eq!(resolution.ranked[0].score, 80);
        let points = reason_points(&resolution.ranked[0]);
        assert_eq!(points.get("title_exact"), Some(&50));
        assert_eq!(points.get("artist_exact"), Some(&30));
        let partial_points = reason_points(&resolution.ranked[1]);
        assert_eq!(partial_points.get("title_partial"), Some(&20));
        assert_eq!(resolution.ranked[1].score, 50);
    }

    #[test]
    fn native_timing_beats_synthesized_for_equal_track_match() {
        let query = ResolverQuery::new("Artist", "Song");
        let native = candidate(
            "native",
            SourceKind::Lrclib,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Native,
        );
        let synthesized = candidate(
            "synth",
            SourceKind::Lrclib,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Synthesized,
        );
        let resolution = resolve_candidates(&query, vec![synthesized, native]);
        assert_eq!(resolution.selected.unwrap().id, "native");
        assert_eq!(resolution.ranked[0].score - resolution.ranked[1].score, 8);
        assert!(reason_points(&resolution.ranked[0]).contains_key("native_word_timings"));
        assert!(reason_points(&resolution.ranked[1]).contains_key("synthesized_word_timings"));
    }

    #[test]
    fn variant_markers_prevent_live_and_studio_mixups() {
        let live = candidate(
            "live",
            SourceKind::Community,
            "Song (Live)",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Native,
        );
        let studio = candidate(
            "studio",
            SourceKind::Community,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Native,
        );

        let plain_query = ResolverQuery::new("Artist", "Song");
        let resolution = resolve_candidates(&plain_query, vec![live.clone(), studio.clone()]);
        assert_eq!(resolution.selected.unwrap().id, "studio");
        assert_eq!(resolution.rejected.len(), 1);
        assert_eq!(resolution.rejected[0].candidate_id, "live");
        assert_eq!(resolution.rejected[0].code, "variant_mismatch");

        let live_query = ResolverQuery::new("Artist", "Song (Live)");
        let resolution = resolve_candidates(&live_query, vec![studio, live]);
        assert_eq!(resolution.selected.unwrap().id, "live");
        assert_eq!(resolution.ranked[0].score, 50 + 30 + 15 + 12 + 25);
        assert!(reason_points(&resolution.ranked[0]).contains_key("variant_exact"));
        assert_eq!(resolution.rejected[0].candidate_id, "studio");
        assert_eq!(resolution.rejected[0].code, "variant_mismatch");
    }

    #[test]
    fn explicit_variant_overrides_title_marker_and_live_forever_is_not_a_marker() {
        let plain_title = candidate(
            "title",
            SourceKind::Lrclib,
            "Live Forever",
            "Artist",
            Variant::Unknown,
            TimingOrigin::LineOnly,
        );
        let resolution = resolve_candidates(
            &ResolverQuery::new("Artist", "Live Forever"),
            vec![plain_title],
        );
        assert_eq!(resolution.selected.unwrap().id, "title");
        assert!(resolution.rejected.is_empty());

        let live = candidate(
            "live",
            SourceKind::Lrclib,
            "Song (Live)",
            "Artist",
            Variant::Unknown,
            TimingOrigin::LineOnly,
        );
        let studio_request = ResolverQuery::new("Artist", "Song").with_variant(Variant::Studio);
        let resolution = resolve_candidates(&studio_request, vec![live]);
        assert!(resolution.selected.is_none());
        assert_eq!(resolution.rejected[0].code, "variant_mismatch");
    }

    #[test]
    fn duration_outside_tolerance_is_rejected_and_close_duration_scores() {
        let query = ResolverQuery::new("Artist", "Song").with_duration_ms(200_000);
        let far = {
            let mut candidate = candidate(
                "far",
                SourceKind::Lrclib,
                "Song",
                "Artist",
                Variant::Unknown,
                TimingOrigin::LineOnly,
            );
            candidate.duration_ms = Some(204_000);
            candidate
        };
        let close = {
            let mut candidate = candidate(
                "close",
                SourceKind::Lrclib,
                "Song",
                "Artist",
                Variant::Unknown,
                TimingOrigin::LineOnly,
            );
            candidate.duration_ms = Some(200_400);
            candidate
        };
        let within = {
            let mut candidate = candidate(
                "within",
                SourceKind::Lrclib,
                "Song",
                "Artist",
                Variant::Unknown,
                TimingOrigin::LineOnly,
            );
            candidate.duration_ms = Some(202_000);
            candidate
        };
        let resolution = resolve_candidates(&query, vec![far, within, close]);
        assert_eq!(resolution.selected.unwrap().id, "close");
        assert!(resolution
            .rejected
            .iter()
            .any(|item| { item.candidate_id == "far" && item.code == "duration_mismatch" }));
        let close_points = reason_points(&resolution.ranked[0]);
        assert_eq!(close_points.get("duration_within_tolerance"), Some(&10));
        assert_eq!(close_points.get("duration_close"), Some(&2));
        let within_points = reason_points(&resolution.ranked[1]);
        assert_eq!(within_points.get("duration_within_tolerance"), Some(&10));
        assert!(!within_points.contains_key("duration_close"));
    }

    #[test]
    fn language_filter_matches_bcp47_primary_subtag() {
        let query = ResolverQuery::new("Artist", "Song").with_language("en");
        let french = {
            let mut candidate = candidate(
                "fr",
                SourceKind::Community,
                "Song",
                "Artist",
                Variant::Unknown,
                TimingOrigin::Native,
            );
            candidate.language = Some("fr".into());
            candidate
        };
        let english = {
            let mut candidate = candidate(
                "en",
                SourceKind::Community,
                "Song",
                "Artist",
                Variant::Unknown,
                TimingOrigin::Native,
            );
            candidate.language = Some("en-US".into());
            candidate
        };
        let unknown = candidate(
            "unknown",
            SourceKind::Community,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Native,
        );
        let resolution = resolve_candidates(&query, vec![french, english, unknown]);
        assert_eq!(resolution.selected.unwrap().id, "en");
        assert_eq!(resolution.rejected.len(), 1);
        assert_eq!(resolution.rejected[0].candidate_id, "fr");
        assert_eq!(resolution.rejected[0].code, "language_mismatch");
        assert_eq!(resolution.ranked.len(), 2);
    }

    #[test]
    fn local_and_community_sources_outrank_provider_candidates() {
        let query = ResolverQuery::new("Artist", "Song");
        let provider = candidate(
            "provider",
            SourceKind::Lrclib,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Native,
        );
        let community = candidate(
            "community",
            SourceKind::Community,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Native,
        );
        let local = candidate(
            "local",
            SourceKind::Local,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Native,
        );
        let resolution = resolve_candidates(&query, vec![provider, community, local]);
        let order: Vec<&str> = resolution
            .ranked
            .iter()
            .map(|item| item.candidate_id.as_str())
            .collect();
        assert_eq!(order, vec!["local", "community", "provider"]);
        let local_points = reason_points(&resolution.ranked[0]);
        assert_eq!(local_points.get("local_override"), Some(&60));
        let community_points = reason_points(&resolution.ranked[1]);
        assert_eq!(community_points.get("community_source"), Some(&25));
    }

    #[test]
    fn tie_breaks_use_freshness_then_stable_id() {
        let query = ResolverQuery::new("Artist", "Song");
        let mut older = candidate(
            "older",
            SourceKind::Lrclib,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::LineOnly,
        );
        older.updated_at_ms = Some(100);
        let mut newer = older.clone();
        newer.id = "newer".into();
        newer.updated_at_ms = Some(200);
        let first = resolve_candidates(&query, vec![older.clone(), newer.clone()]);
        assert_eq!(first.selected.unwrap().id, "newer");

        older.updated_at_ms = Some(200);
        let mut tie_a = older.clone();
        tie_a.id = "a".into();
        let mut tie_b = older;
        tie_b.id = "b".into();
        let tied = resolve_candidates(&query, vec![tie_b, tie_a]);
        assert_eq!(tied.selected.unwrap().id, "a");
    }

    #[test]
    fn rejection_and_ranking_are_deterministic_across_input_permutations() {
        let query = ResolverQuery::new("Artist", "Song")
            .with_duration_ms(200_000)
            .with_language("en");
        let mut a = candidate(
            "b-id",
            SourceKind::Lrclib,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Native,
        );
        a.updated_at_ms = Some(10);
        a.language = Some("en".into());
        a.duration_ms = Some(201_000);
        let mut b = a.clone();
        b.id = "a-id".into();
        let mut c = a.clone();
        c.id = "community".into();
        c.source = SourceKind::Community;
        let mut mismatch = a.clone();
        mismatch.id = "mismatch".into();
        mismatch.title = "Different Track".into();
        let mut no_lyrics = a.clone();
        no_lyrics.id = "empty".into();
        no_lyrics.lines.clear();

        let input_one = vec![
            a.clone(),
            b.clone(),
            c.clone(),
            mismatch.clone(),
            no_lyrics.clone(),
        ];
        let mut input_two = input_one.clone();
        input_two.reverse();
        let first = resolve_candidates(&query, input_one);
        let second = resolve_candidates(&query, input_two);
        assert_eq!(first, second);
        assert_eq!(
            serde_json::to_string(&first).unwrap(),
            serde_json::to_string(&second).unwrap()
        );
        assert_eq!(first.selected.unwrap().id, "community");
        assert_eq!(first.ranked.len(), 3);
        assert_eq!(first.rejected.len(), 2);
    }

    #[test]
    fn missing_query_title_and_empty_lyrics_are_rejected_explicitly() {
        let valid = candidate(
            "id",
            SourceKind::Lrclib,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::LineOnly,
        );
        let empty_query =
            resolve_candidates(&ResolverQuery::new("Artist", "  "), vec![valid.clone()]);
        assert!(empty_query.selected.is_none());
        assert!(empty_query.ranked.is_empty());
        assert_eq!(empty_query.rejected[0].code, "query_title_empty");

        let mut empty_lines = valid;
        empty_lines.lines.clear();
        let resolution =
            resolve_candidates(&ResolverQuery::new("Artist", "Song"), vec![empty_lines]);
        assert!(resolution.selected.is_none());
        assert_eq!(resolution.rejected[0].code, "empty_lyrics");
    }

    #[test]
    fn from_parsed_marks_native_word_timing_only_when_words_exist() {
        let line_level = ParsedTrack {
            title: "Song".into(),
            artist: "Artist".into(),
            lines: vec![base_line()],
        };
        let line_only = LyricCandidate::from_parsed(SourceKind::Lrclib, line_level);
        assert_eq!(line_only.timing_origin, TimingOrigin::LineOnly);
        assert_eq!(line_only.id, "lrclib:artist:song");

        let mut worded_line = base_line();
        worded_line.words.push(CoreWordV2 {
            text: "hello".into(),
            start_ms: 1000,
            duration_ms: 400,
        });
        let native = LyricCandidate::from_parsed(
            SourceKind::Netease,
            ParsedTrack {
                title: "Song".into(),
                artist: "Artist".into(),
                lines: vec![worded_line],
            },
        );
        assert_eq!(native.timing_origin, TimingOrigin::Native);
    }

    #[test]
    fn backing_vocals_add_explainable_bonus() {
        let query = ResolverQuery::new("Artist", "Song");
        let plain = candidate(
            "plain",
            SourceKind::Lrclib,
            "Song",
            "Artist",
            Variant::Unknown,
            TimingOrigin::Native,
        );
        let mut with_backing = plain.clone();
        with_backing.id = "backing".into();
        with_backing.lines[0].backing_text = Some("echo".into());
        let resolution = resolve_candidates(&query, vec![plain, with_backing]);
        assert_eq!(resolution.selected.unwrap().id, "backing");
        assert!(reason_points(&resolution.ranked[0]).contains_key("backing_vocals"));
    }

    fn boxed<T: Send + 'static>(value: Option<T>, delay_ms: u64) -> SourceTask<T> {
        Box::new(move || {
            if delay_ms > 0 {
                std::thread::sleep(Duration::from_millis(delay_ms));
            }
            value
        })
    }

    #[test]
    fn race_sources_collects_fast_results_and_does_not_wait_for_slow_sources() {
        let tasks: Vec<(SourceKind, SourceTask<u32>)> = vec![
            (SourceKind::Lrclib, boxed(Some(1), 0)),
            (SourceKind::Netease, boxed(None, 0)),
            (SourceKind::Kugou, boxed(Some(2), 2_000)),
            (SourceKind::Kuwo, boxed(Some(3), 2_000)),
        ];
        let started = Instant::now();
        let result = race_sources(tasks, Duration::from_millis(500));
        let wall = started.elapsed();
        assert!(
            wall < Duration::from_millis(1_500),
            "race blocked on slow sources: {wall:?}"
        );
        assert_eq!(
            result.completed,
            vec![
                SourceOutcome {
                    source: SourceKind::Lrclib,
                    value: Some(1)
                },
                SourceOutcome {
                    source: SourceKind::Netease,
                    value: None
                }
            ]
        );
        assert_eq!(result.timed_out, vec![SourceKind::Kugou, SourceKind::Kuwo]);
        assert!(result.elapsed_ms < 1_500);
    }

    #[test]
    fn race_sources_returns_early_when_every_source_finishes() {
        let tasks: Vec<(SourceKind, SourceTask<u32>)> = vec![
            (SourceKind::Lrclib, boxed(Some(7), 0)),
            (SourceKind::Community, boxed(None, 0)),
        ];
        let started = Instant::now();
        let result = race_sources(tasks, Duration::from_millis(LOOKUP_DEADLINE_MS));
        assert!(
            started.elapsed() < Duration::from_millis(1_000),
            "completed race should not wait for the full deadline"
        );
        assert_eq!(result.completed.len(), 2);
        assert!(result.timed_out.is_empty());
    }
}
