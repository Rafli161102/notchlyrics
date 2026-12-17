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
  findActiveLineIndex,
  computeLineProgress,
  computeFrameState
};
