'use strict';

// D14: Deterministic JS Source Resolver mirroring core/src/resolver.rs (D4).
// Hard eligibility checks, explainable ScoreReason traces, deterministic
// tie-breaking independent of input order, and bounded concurrent source race.

const DEFAULT_LOOKUP_BUDGET_MS = 1500;
const DURATION_TOLERANCE_MS = 3000;

const SOURCE_PRIORITY = {
  local: 6,
  community: 5,
  lrclib: 4,
  netease: 3,
  kugou: 2,
  kuwo: 1,
  other: 0
};

const TIMING_ORIGIN_PRIORITY = {
  native: 2,
  synthesized: 1,
  'line-only': 0
};

const VARIANT_KEYWORDS = ['live', 'cover', 'remix', 'acoustic', 'instrumental', 'studio'];

function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function primaryLanguage(tag) {
  if (typeof tag !== 'string' || !tag.trim()) return null;
  return tag.trim().toLowerCase().split('-')[0];
}

// Read variant markers ONLY from bracket groups (...) / [...] or " - " suffixes
// so titles like "Live Forever" stay studio/unspecified.
function detectVariant(title, explicitVariant) {
  if (typeof explicitVariant === 'string' && explicitVariant.trim()) {
    const v = explicitVariant.trim().toLowerCase();
    if (VARIANT_KEYWORDS.includes(v)) return v;
  }
  if (typeof title !== 'string' || !title.trim()) return null;

  const segments = [];
  const bracketRe = /\(([^)]*)\)|\[([^\]]*)\]/g;
  let match;
  while ((match = bracketRe.exec(title)) !== null) {
    segments.push((match[1] || match[2] || '').toLowerCase());
  }
  const dashIdx = title.indexOf(' - ');
  if (dashIdx !== -1) {
    segments.push(title.slice(dashIdx + 3).toLowerCase());
  }

  for (const seg of segments) {
    for (const kw of VARIANT_KEYWORDS) {
      if (new RegExp(`\\b${kw}\\b`).test(seg)) return kw;
    }
  }
  return null;
}

function sourcePriority(source) {
  const key = normalizeText(source);
  return Object.prototype.hasOwnProperty.call(SOURCE_PRIORITY, key) ? SOURCE_PRIORITY[key] : SOURCE_PRIORITY.other;
}

function timingPriority(origin) {
  const key = normalizeText(origin);
  return Object.prototype.hasOwnProperty.call(TIMING_ORIGIN_PRIORITY, key) ? TIMING_ORIGIN_PRIORITY[key] : 0;
}

function evaluateCandidate(query, candidate) {
  const reasons = [];
  let score = 0;

  const qTitle = normalizeText(query.title);
  const cTitle = normalizeText(candidate.title);
  const qArtist = normalizeText(query.artist);
  const cArtist = normalizeText(candidate.artist);

  // Hard eligibility: language (when both known)
  const qLang = primaryLanguage(query.language);
  const cLang = primaryLanguage(candidate.language);
  if (qLang && cLang && qLang !== cLang) {
    return { eligible: false, rejectReason: 'LANGUAGE_MISMATCH', candidate, score: 0, reasons };
  }

  // Hard eligibility: duration tolerance (when both known)
  if (typeof query.durationMs === 'number' && typeof candidate.durationMs === 'number') {
    const diff = Math.abs(query.durationMs - candidate.durationMs);
    if (diff > DURATION_TOLERANCE_MS) {
      return { eligible: false, rejectReason: 'DURATION_MISMATCH', candidate, score: 0, reasons };
    }
    const proximityPoints = Math.max(0, Math.round(30 * (1 - diff / DURATION_TOLERANCE_MS)));
    score += proximityPoints;
    reasons.push({ code: 'DURATION_PROXIMITY', points: proximityPoints });
  }

  // Hard eligibility: variant separation (checked before title identity so
  // "Song (Live)" vs "Song (Acoustic)" reports VARIANT_MISMATCH).
  const qVariant = detectVariant(query.title, query.variant);
  const cVariant = detectVariant(candidate.title, candidate.variant);
  if (qVariant && cVariant && qVariant !== cVariant) {
    return { eligible: false, rejectReason: 'VARIANT_MISMATCH', candidate, score: 0, reasons };
  }
  if (qVariant && cVariant && qVariant === cVariant) {
    score += 15;
    reasons.push({ code: 'VARIANT_MATCH', points: 15 });
  }

  // Hard eligibility: title/artist identity contradiction
  if (qTitle && cTitle && qTitle !== cTitle && !cTitle.includes(qTitle) && !qTitle.includes(cTitle)) {
    return { eligible: false, rejectReason: 'TITLE_MISMATCH', candidate, score: 0, reasons };
  }
  if (qTitle && cTitle) {
    const pts = qTitle === cTitle ? 40 : 20;
    score += pts;
    reasons.push({ code: qTitle === cTitle ? 'TITLE_EXACT' : 'TITLE_PARTIAL', points: pts });
  }

  if (qArtist && cArtist) {
    if (qArtist !== cArtist && !cArtist.includes(qArtist) && !qArtist.includes(cArtist)) {
      return { eligible: false, rejectReason: 'ARTIST_MISMATCH', candidate, score: 0, reasons };
    }
    const pts = qArtist === cArtist ? 30 : 15;
    score += pts;
    reasons.push({ code: qArtist === cArtist ? 'ARTIST_EXACT' : 'ARTIST_PARTIAL', points: pts });
  }

  // Timing origin score: synthesized never receives native timing score.
  const tOrigin = normalizeText(candidate.timingOrigin || 'line-only');
  if (tOrigin === 'native') {
    score += 25;
    reasons.push({ code: 'NATIVE_TIMING', points: 25 });
  } else if (tOrigin === 'synthesized') {
    score += 5;
    reasons.push({ code: 'SYNTHESIZED_TIMING', points: 5 });
  }

  if (candidate.hasBackingVocals) {
    score += 5;
    reasons.push({ code: 'BACKING_VOCALS', points: 5 });
  }

  const sPrio = sourcePriority(candidate.source);
  const provenancePoints = sPrio * 3;
  score += provenancePoints;
  reasons.push({ code: 'SOURCE_PROVENANCE', points: provenancePoints });

  return { eligible: true, rejectReason: null, candidate, score, reasons };
}

function compareRanked(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  const tDiff = timingPriority(b.candidate.timingOrigin) - timingPriority(a.candidate.timingOrigin);
  if (tDiff !== 0) return tDiff;
  const sDiff = sourcePriority(b.candidate.source) - sourcePriority(a.candidate.source);
  if (sDiff !== 0) return sDiff;
  const uA = typeof a.candidate.updatedAtMs === 'number' ? a.candidate.updatedAtMs : 0;
  const uB = typeof b.candidate.updatedAtMs === 'number' ? b.candidate.updatedAtMs : 0;
  if (uB !== uA) return uB - uA;
  const idA = String(a.candidate.id || '');
  const idB = String(b.candidate.id || '');
  if (idA < idB) return -1;
  if (idA > idB) return 1;
  return 0;
}

function resolveCandidates(query, candidates) {
  const safeQuery = query || {};
  const ranked = [];
  const rejected = [];

  for (const cand of Array.isArray(candidates) ? candidates : []) {
    const res = evaluateCandidate(safeQuery, cand || {});
    if (res.eligible) ranked.push(res);
    else rejected.push({ candidate: res.candidate, reason: res.rejectReason });
  }

  ranked.sort(compareRanked);
  return {
    selected: ranked.length > 0 ? ranked[0] : null,
    ranked,
    rejected
  };
}

async function raceSources(tasks, options = {}) {
  const budgetMs = typeof options.budgetMs === 'number' && options.budgetMs >= 0
    ? options.budgetMs
    : DEFAULT_LOOKUP_BUDGET_MS;
  const list = Array.isArray(tasks) ? tasks : [];
  if (list.length === 0) return { results: [], timedOut: [], failed: [] };

  const results = [];
  const timedOut = [];
  const failed = [];
  const settled = new Set();

  let timer = null;
  const deadlinePromise = new Promise((resolve) => {
    timer = setTimeout(() => resolve('DEADLINE'), budgetMs);
  });

  const wrapped = list.map((task) =>
    Promise.resolve()
      .then(() => task.run())
      .then((value) => {
        if (!settled.has(task.name)) {
          settled.add(task.name);
          if (value !== null && value !== undefined) {
            results.push({ source: task.name, value });
          }
        }
      })
      .catch((err) => {
        if (!settled.has(task.name)) {
          settled.add(task.name);
          failed.push({ source: task.name, error: err ? String(err.message || err) : 'UNKNOWN_ERROR' });
        }
      })
  );

  await Promise.race([Promise.all(wrapped), deadlinePromise]);
  if (timer) clearTimeout(timer);

  for (const task of list) {
    if (!settled.has(task.name)) timedOut.push(task.name);
  }

  return { results, timedOut, failed };
}

module.exports = {
  DEFAULT_LOOKUP_BUDGET_MS,
  DURATION_TOLERANCE_MS,
  SOURCE_PRIORITY,
  TIMING_ORIGIN_PRIORITY,
  detectVariant,
  evaluateCandidate,
  resolveCandidates,
  raceSources
};
