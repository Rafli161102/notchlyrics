'use strict';

// Lyrics engine aggregator. Implementation is split by function under
// ./engine/ (text, romanizer, scoring, parsers, cache, http, kuwo, fetcher)
// so each concern can be maintained independently while this file keeps the
// original public API for main.js and the tests.

const {
  findActiveLineIndex,
  computeLineProgress,
  computeFrameState
} = require('./renderer/lyrics-timing');
const {
  normalizeDashSeparators,
  cleanTitle,
  cleanArtist,
  stripFeaturing,
  isRTLScript,
  resolveExpectedTitleArtist,
  buildQueryCandidates,
  splitMainAndBacking
} = require('./engine/text');
const { romanizeKoreanHangul, romanizeText } = require('./engine/romanizer');
const { scoreCandidate } = require('./engine/scoring');
const { parseYRC, parseLRC } = require('./engine/parsers');
const { parseKuwoSearchResponse, mapKuwoLrcList } = require('./engine/kuwo');
const { synthesizeWordTimings } = require('./engine/timing');
const { DiskLyricsCache, buildTrackCacheKeys, clearTrackCache } = require('./engine/cache');
const { fetchLyrics } = require('./engine/fetcher');
const {
  DEFAULT_COMMUNITY_BASE_URL,
  COMMUNITY_SOURCE_NAME,
  COMMUNITY_TIMEOUT_MS,
  COMMUNITY_TTL_MS,
  normalizeBaseUrl,
  buildLookupUrl,
  validateLyricsDocument,
  documentToResult,
  fetchCommunityLyrics,
  isCommunityCacheStale
} = require('./engine/community');
const {
  SCHEMA_VERSION,
  MAX_DOCUMENT_BYTES,
  MAX_LINES,
  MAX_WORDS_PER_LINE,
  toMs,
  toSeconds,
  validateLyricPayload,
  linesToDocument,
  documentToLines,
  linesToLrc,
  linesToEnhancedLrc
} = require('./engine/validator');
const {
  DEFAULT_LOOKUP_BUDGET_MS,
  DURATION_TOLERANCE_MS,
  SOURCE_PRIORITY,
  TIMING_ORIGIN_PRIORITY,
  detectVariant,
  evaluateCandidate,
  resolveCandidates,
  raceSources
} = require('./engine/resolver');

module.exports = {
  normalizeDashSeparators,
  cleanTitle,
  cleanArtist,
  stripFeaturing,
  isRTLScript,
  romanizeKoreanHangul,
  romanizeText,
  resolveExpectedTitleArtist,
  buildQueryCandidates,
  scoreCandidate,
  splitMainAndBacking,
  parseYRC,
  parseLRC,
  parseKuwoSearchResponse,
  mapKuwoLrcList,
  synthesizeWordTimings,
  DiskLyricsCache,
  buildTrackCacheKeys,
  clearTrackCache,
  fetchLyrics,
  DEFAULT_COMMUNITY_BASE_URL,
  COMMUNITY_SOURCE_NAME,
  COMMUNITY_TIMEOUT_MS,
  COMMUNITY_TTL_MS,
  normalizeBaseUrl,
  buildLookupUrl,
  validateLyricsDocument,
  documentToResult,
  fetchCommunityLyrics,
  isCommunityCacheStale,
  SCHEMA_VERSION,
  MAX_DOCUMENT_BYTES,
  MAX_LINES,
  MAX_WORDS_PER_LINE,
  toMs,
  toSeconds,
  validateLyricPayload,
  linesToDocument,
  documentToLines,
  linesToLrc,
  linesToEnhancedLrc,
  DEFAULT_LOOKUP_BUDGET_MS,
  DURATION_TOLERANCE_MS,
  SOURCE_PRIORITY,
  TIMING_ORIGIN_PRIORITY,
  detectVariant,
  evaluateCandidate,
  resolveCandidates,
  raceSources,
  findActiveLineIndex,
  computeLineProgress,
  computeFrameState
};
