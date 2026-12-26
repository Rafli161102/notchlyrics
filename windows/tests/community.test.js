'use strict';

// CLIENT-01..04 tests: NotchLyrics Community lookup client, LyricsDocument v1
// validation, fetcher race/scoring, toggle, and cache metadata/soft TTL.
// The real community backend is not part of this repo, so every network path
// is exercised through injected transports and mocked fetch responses.

const fs = require('fs');
const os = require('os');
const path = require('path');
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
  isCommunityCacheStale,
  scoreCandidate,
  fetchLyrics,
  DiskLyricsCache,
  buildTrackCacheKeys
} = require('../lyrics-engine');

let failures = 0;
function check(cond, name) {
  if (cond) {
    console.log(`PASS ${name}`);
  } else {
    failures++;
    console.error(`FAIL ${name}`);
  }
}

const TRACK = { title: 'Hati-Hati di Jalan', artist: 'Tulus', album: 'Manusia', duration: 200 };
const T0 = 1700000000000;
const DAY_MS = 24 * 60 * 60 * 1000;

function makeUnitDoc() {
  return {
    schemaVersion: 1,
    language: 'ja',
    lines: [
      {
        timeMs: 1000,
        endTimeMs: 4500,
        text: 'kimi ga hitori',
        romaji: 'kimi ga hitori',
        words: [
          { text: 'kimi', timeMs: 1000, durationMs: 400 },
          { text: 'ga', timeMs: 1400, durationMs: 300 }
        ],
        mainWords: [
          { text: 'kimi', timeMs: 1000, durationMs: 400 },
          { text: 'ga', timeMs: 1400, durationMs: 300 }
        ],
        backingText: 'hitori',
        backingTimeMs: 3000,
        backingEndTimeMs: 4200,
        backingIsSuffix: true,
        backingWords: [{ text: 'hitori', timeMs: 3000, durationMs: 1000 }]
      },
      {
        timeMs: 5000,
        endTimeMs: 8000,
        text: 'yoru no naka',
        romaji: 'yoru no naka',
        words: [{ text: 'yoru', timeMs: 5000, durationMs: 400 }]
      }
    ]
  };
}

function makeCommunityDoc({ withWords = true } = {}) {
  const lines = [];
  for (let i = 0; i < 5; i++) {
    const timeMs = 10000 + i * 10000;
    const line = {
      timeMs,
      endTimeMs: timeMs + 4000,
      text: `line ${i + 1} kimi ga hitori`,
      romaji: `line ${i + 1} kimi ga hitori`
    };
    if (withWords) {
      line.words = [
        { text: 'kimi', timeMs, durationMs: 500 },
        { text: 'ga', timeMs: timeMs + 500, durationMs: 300 }
      ];
      line.mainWords = [
        { text: 'kimi', timeMs, durationMs: 500 },
        { text: 'ga', timeMs: timeMs + 500, durationMs: 300 }
      ];
      line.backingText = 'hitori';
      line.backingTimeMs = timeMs + 1500;
      line.backingEndTimeMs = timeMs + 2500;
      line.backingIsSuffix = true;
      line.backingWords = [{ text: 'hitori', timeMs: timeMs + 1500, durationMs: 1000 }];
    }
    lines.push(line);
  }
  return { schemaVersion: 1, language: 'ja', lines };
}

function makeMatch({ revisionId = 'rev-1', doc = makeCommunityDoc(), durationMs = 200000, trackTitle = TRACK.title, trackArtist = TRACK.artist } = {}) {
  return {
    lyricId: 'lyr-1',
    revisionId,
    track: { id: 't_1', title: trackTitle, artist: trackArtist, durationMs, slug: 'tulus-hati-hati-di-jalan' },
    language: 'ja',
    kind: 'original',
    hasWordTimings: true,
    hasTranslation: false,
    translationLanguages: [],
    quality: { wordLevel: true, translationComplete: true, reviewed: true },
    document: doc,
    translations: [],
    source: 'community',
    license: 'CC-BY-SA-4.0 (annotations); lyrics (c) respective rights holders',
    webUrl: 'https://notchlyrics.mrr.my.id/community/tracks/tulus-hati-hati-di-jalan',
    updatedAt: '2026-12-19T10:00:00Z'
  };
}

const LRC_FIVE = [
  '[00:10.00]Line one',
  '[00:20.00]Line two',
  '[00:30.00]Line three',
  '[00:40.00]Line four',
  '[00:50.00]Line five'
].join('\n');

const YRC_FIVE = [
  '[10000,2000](10000,400,0)Line (10400,600,0)one',
  '[20000,2000](20000,400,0)Line (20400,600,0)two',
  '[30000,2000](30000,400,0)Line (30400,600,0)three',
  '[40000,2000](40000,400,0)Line (40400,600,0)four',
  '[50000,2000](50000,400,0)Line (50400,600,0)five'
].join('\n');

function installHttpFixture({ lrclib = null, yrc = null, yrcLrc = null, roma = '' } = {}) {
  const calls = [];
  const originalFetch = global.fetch;
  const lrcEntry = lrclib ? {
    trackName: lrclib.trackName,
    artistName: lrclib.artistName,
    duration: lrclib.duration,
    syncedLyrics: lrclib.syncedLyrics
  } : null;
  const json = (data) => ({
    ok: true,
    headers: { get: () => 'application/json; charset=utf-8' },
    arrayBuffer: async () => Buffer.from(JSON.stringify(data), 'utf8')
  });
  const fail = {
    ok: false,
    headers: { get: () => '' },
    arrayBuffer: async () => new ArrayBuffer(0)
  };
  global.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.startsWith('https://lrclib.net/api/get')) return lrcEntry ? json(lrcEntry) : fail;
    if (u.startsWith('https://lrclib.net/api/search')) return json(lrcEntry ? [lrcEntry] : []);
    if (u.startsWith('https://music.163.com/api/search/get')) {
      if (!yrc && !yrcLrc) return json({ result: { songs: [] } });
      return json({ result: { songs: [{ id: 777, name: TRACK.title, duration: 200000, artists: [{ name: TRACK.artist }] }] } });
    }
    if (u.startsWith('https://music.163.com/api/song/lyric')) {
      return json({
        yrc: yrc ? { lyric: yrc } : undefined,
        lrc: yrcLrc ? { lyric: yrcLrc } : undefined,
        romalrc: { lyric: roma }
      });
    }
    if (u.startsWith('https://lyrics.kugou.com')) return json({ candidates: [] });
    if (u.startsWith('https://itunes.apple.com')) return json({ results: [] });
    if (u.startsWith('https://api.deezer.com')) return json({ data: [] });
    return fail;
  };
  return {
    calls,
    restore() { global.fetch = originalFetch; }
  };
}

function makeTransport(factory) {
  const state = { calls: [] };
  state.transport = async (url, timeoutMs) => {
    state.calls.push({ url, timeoutMs });
    return factory(url, timeoutMs);
  };
  return state;
}

function tempCacheDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `notchlyrics-community-${label}-`));
}

function cachedTrack(cacheDir, opts = TRACK) {
  const keys = buildTrackCacheKeys(opts.title, opts.artist, opts.duration);
  return new DiskLyricsCache(cacheDir).load(keys.cacheKey, keys.fuzzyKey, opts.duration);
}

(async () => {
  // -------------------------------------------------------------------------
  // Constants + URL builder (CLIENT-01)
  // -------------------------------------------------------------------------
  check(DEFAULT_COMMUNITY_BASE_URL === 'https://notchlyrics.mrr.my.id/community', 'default community base URL is the production domain');
  check(COMMUNITY_TIMEOUT_MS === 1500, 'community lookup deadline is 1500 ms');
  check(COMMUNITY_TTL_MS === 7 * DAY_MS, 'community soft TTL is 7 days');
  check(normalizeBaseUrl('staging.example.test///') === 'https://staging.example.test', 'normalizeBaseUrl adds scheme and trims trailing slashes');
  check(normalizeBaseUrl('http://127.0.0.1:8787/') === 'http://127.0.0.1:8787', 'normalizeBaseUrl keeps http loopback origins');

  const lookupUrl = new URL(buildLookupUrl({
    baseUrl: 'https://staging.example.test/',
    title: 'A B', artist: 'C&D', album: 'Alb', duration: 200.4
  }));
  check(lookupUrl.origin + lookupUrl.pathname === 'https://staging.example.test/api/v1/lyrics/lookup', 'buildLookupUrl targets /api/v1/lyrics/lookup on the configured base');
  check(lookupUrl.searchParams.get('title') === 'A B' && lookupUrl.searchParams.get('artist') === 'C&D', 'buildLookupUrl encodes title and artist');
  check(lookupUrl.searchParams.get('album') === 'Alb' && lookupUrl.searchParams.get('durationMs') === '200400', 'buildLookupUrl sends album and durationMs');
  check(!lookupUrl.searchParams.has('language'), 'buildLookupUrl omits empty optional params');
  const bareUrl = buildLookupUrl({ title: 'Only Title' });
  check(!bareUrl.includes('album=') && !bareUrl.includes('durationMs=') && bareUrl.includes('artist='), 'buildLookupUrl sends empty artist and skips zero duration');

  // -------------------------------------------------------------------------
  // LyricsDocument v1 validator (PRD 8.3)
  // -------------------------------------------------------------------------
  check(validateLyricsDocument(makeUnitDoc(), { trackDurationMs: 200000 }).ok === true, 'valid LyricsDocument v1 passes validation');
  check(validateLyricsDocument({ schemaVersion: 1, language: 'zh-Hans', lines: [] }).ok === true, 'empty lines array and BCP-47 region/script subtags are valid');
  check(validateLyricsDocument({ schemaVersion: 1, language: 'en', lines: [{ timeMs: 1000, text: '' }] }).ok === true, 'empty instrument line text is valid');

  const invalidCases = [
    ['null document is rejected', null, null],
    ['non-object document is rejected', null, []],
    ['schemaVersion other than 1 is rejected', (doc) => { doc.schemaVersion = 2; }, undefined],
    ['unknown top-level field is rejected', (doc) => { doc.extra = true; }, undefined],
    ['non-BCP-47 language is rejected', (doc) => { doc.language = 'ja_JP'; }, undefined],
    ['missing language is rejected', (doc) => { delete doc.language; }, undefined],
    ['lines not an array is rejected', (doc) => { doc.lines = {}; }, undefined],
    ['unknown line field is rejected', (doc) => { doc.lines[0].foo = 1; }, undefined],
    ['non-integer timeMs is rejected', (doc) => { doc.lines[0].timeMs = 1000.5; }, undefined],
    ['negative timeMs is rejected', (doc) => { doc.lines[0].timeMs = -1; }, undefined],
    ['equal line timeMs is rejected', (doc) => { doc.lines[1].timeMs = 1000; doc.lines[1].words[0].timeMs = 1000; doc.lines[1].endTimeMs = undefined; }, undefined],
    ['decreasing line timeMs is rejected', (doc) => { doc.lines[1].timeMs = 500; doc.lines[1].words = undefined; doc.lines[1].endTimeMs = undefined; }, undefined],
    ['endTimeMs equal to timeMs is rejected', (doc) => { doc.lines[0].endTimeMs = 1000; }, undefined],
    ['endTimeMs beyond track duration + 5000 ms is rejected', (doc) => { doc.lines[0].endTimeMs = 205001; doc.lines[0].words = undefined; doc.lines[0].mainWords = undefined; doc.lines[0].backingTimeMs = undefined; doc.lines[0].backingEndTimeMs = undefined; doc.lines[0].backingWords = undefined; doc.lines[1].timeMs = 210000; }, undefined],
    ['line text with newline is rejected', (doc) => { doc.lines[0].text = 'two\nlines'; }, undefined],
    ['line text with control char is rejected', (doc) => { doc.lines[0].text = 'bad\u0001char'; }, undefined],
    ['non-string romaji is rejected', (doc) => { doc.lines[0].romaji = 5; }, undefined],
    ['non-boolean backingIsSuffix is rejected', (doc) => { doc.lines[0].backingIsSuffix = 'yes'; }, undefined],
    ['unknown word field is rejected', (doc) => { doc.lines[0].words[0].extra = 1; }, undefined],
    ['empty word text is rejected', (doc) => { doc.lines[0].words[0].text = ' '; }, undefined],
    ['word before line start is rejected', (doc) => { doc.lines[0].words[0].timeMs = 999; }, undefined],
    ['word duration below 50 ms is rejected', (doc) => { doc.lines[0].words[0].durationMs = 49; }, undefined],
    ['overlapping words are rejected', (doc) => { doc.lines[0].words[1].timeMs = 1300; }, undefined],
    ['word beyond line end + 5000 ms is rejected', (doc) => { doc.lines[0].words[1].timeMs = 9001; doc.lines[0].words[1].durationMs = 500; }, undefined],
    ['backingTimeMs before line start is rejected', (doc) => { doc.lines[0].backingTimeMs = 999; }, undefined],
    ['backingTimeMs after next line is rejected', (doc) => { doc.lines[0].backingTimeMs = 5001; doc.lines[0].backingEndTimeMs = 5200; doc.lines[0].backingWords = undefined; }, undefined],
    ['backingEndTimeMs after next line is rejected', (doc) => { doc.lines[0].backingEndTimeMs = 5001; doc.lines[0].backingWords = undefined; }, undefined],
    ['backingEndTimeMs before backingTimeMs is rejected', (doc) => { doc.lines[0].backingEndTimeMs = 2000; doc.lines[0].backingWords = undefined; }, undefined]
  ];
  for (const [name, mutate, replacement] of invalidCases) {
    let result;
    if (replacement !== undefined) {
      result = validateLyricsDocument(replacement, { trackDurationMs: 200000 });
    } else {
      const doc = makeUnitDoc();
      mutate(doc);
      result = validateLyricsDocument(doc, { trackDurationMs: 200000 });
    }
    check(result.ok === false && typeof result.error === 'string', name);
  }
  check(validateLyricsDocument({ schemaVersion: 1, language: 'en', lines: [{ timeMs: 1000, endTimeMs: 205000, text: 'x' }] }, { trackDurationMs: 200000 }).ok === true, 'endTimeMs exactly at duration + 5000 ms is allowed');
  check(validateLyricsDocument(makeUnitDoc(), { trackDurationMs: 1000 }).ok === false, 'document lines beyond track duration + 5000 ms are rejected');
  const edgeWordDoc = makeUnitDoc();
  edgeWordDoc.lines[0].words[1].timeMs = 9000;
  edgeWordDoc.lines[0].words[1].durationMs = 500;
  check(validateLyricsDocument(edgeWordDoc, { trackDurationMs: 200000 }).ok === true, 'word ending exactly at line end + 5000 ms is allowed');
  const touchingDoc = makeUnitDoc();
  touchingDoc.lines[0].words[1].timeMs = 1400;
  check(validateLyricsDocument(touchingDoc, { trackDurationMs: 200000 }).ok === true, 'touching words (no overlap) are valid');
  const tooManyLines = { schemaVersion: 1, language: 'en', lines: Array.from({ length: 1001 }, (_, i) => ({ timeMs: i * 1000, text: '' })) };
  check(validateLyricsDocument(tooManyLines).ok === false, 'more than 1000 lines is rejected');
  const tooLargeDoc = { schemaVersion: 1, language: 'en', lines: [{ timeMs: 0, text: 'a'.repeat(600 * 1024) }] };
  check(validateLyricsDocument(tooLargeDoc).ok === false, 'document larger than 512 KB is rejected');

  // -------------------------------------------------------------------------
  // ms -> seconds conversion + metadata (CLIENT-02/04)
  // -------------------------------------------------------------------------
  const converted = documentToResult(makeMatch(), { now: () => T0 });
  const convertedLine = converted.lines[0];
  check(converted.sourceName === COMMUNITY_SOURCE_NAME && COMMUNITY_SOURCE_NAME === 'NotchLyrics Community', 'converted result uses the NotchLyrics Community source name');
  check(convertedLine.time === 10 && convertedLine.endTime === 14, 'line timeMs/endTimeMs convert to seconds');
  check(convertedLine.mainText === 'line 1 kimi ga hitori' && convertedLine.backingText === 'hitori', 'line text and backing text map to internal fields');
  check(convertedLine.romaText === 'line 1 kimi ga hitori', 'document romaji maps to romaText');
  check(convertedLine.backingTime === 11.5 && convertedLine.backingEndTime === 12.5 && convertedLine.backingIsSuffix === true, 'backing timing fields convert to seconds');
  check(convertedLine.words.length === 2 && convertedLine.words[0].time === 10 && convertedLine.words[0].duration === 0.5 && convertedLine.words[0].text === 'kimi', 'words convert to {time,duration,text} in seconds');
  check(convertedLine.mainWords.length === 2 && convertedLineLineBackingCheck(convertedLine), 'mainWords and backingWords convert to seconds');
  check(converted.hasWordTimings === true && converted.communityNativeWordTimings === true, 'word-level documents set hasWordTimings');
  check(converted.referenceDuration === 200, 'referenceDuration comes from the matched track duration');
  check(converted.communityRevisionId === 'rev-1' && converted.communityFetchedAt === T0, 'result carries communityRevisionId and communityFetchedAt');
  check(converted.community && converted.community.lyricId === 'lyr-1' && converted.community.revisionId === 'rev-1' &&
    converted.community.webUrl.includes('/tracks/') && /CC-BY-SA/.test(converted.community.license) &&
    converted.community.language === 'ja' && converted.community.updatedAt === '2026-12-19T10:00:00Z' &&
    converted.community.title === TRACK.title && converted.community.artist === TRACK.artist, 'community metadata block is preserved');

  const rounded = documentToResult(makeMatch({
    doc: { schemaVersion: 1, language: 'en', lines: [{ timeMs: 1235, endTimeMs: 2234, text: 'round me' }] }
  }), { now: () => T0 });
  check(rounded.lines[0].time === 1.235 && rounded.lines[0].endTime === 2.234, 'ms -> seconds keeps 3 decimal places');
  const millisecondEdges = documentToResult(makeMatch({
    doc: {
      schemaVersion: 1,
      language: 'en',
      lines: [{
        timeMs: 1,
        endTimeMs: 1234,
        text: 'millisecond edges',
        words: [{ text: 'edge', timeMs: 999, durationMs: 50 }]
      }]
    }
  }), { now: () => T0 });
  check(millisecondEdges.lines[0].time === 0.001 &&
    millisecondEdges.lines[0].endTime === 1.234 &&
    millisecondEdges.lines[0].words[0].time === 0.999 &&
    millisecondEdges.lines[0].words[0].duration === 0.05,
  'canonical integer milliseconds preserve 1 ms and sub-second word boundaries at the JS adapter');
  check(rounded.hasWordTimings === false && rounded.communityNativeWordTimings === false, 'line-level document reports no native word timings');
  check(!Object.prototype.hasOwnProperty.call(rounded.lines[0], 'words') && rounded.lines[0].backingText === null && rounded.lines[0].backingIsSuffix === false, 'line-level conversion fills safe defaults');
  check(!Object.prototype.hasOwnProperty.call(rounded.lines[0], 'backingTime') && !Object.prototype.hasOwnProperty.call(rounded.lines[0], 'romaText'), 'absent optional fields stay absent');

  function convertedLineLineBackingCheck(line) {
    return Array.isArray(line.backingWords) && line.backingWords.length === 1 &&
      line.backingWords[0].time === 11.5 && line.backingWords[0].duration === 1 &&
      line.mainWords[0].time === 10;
  }

  // -------------------------------------------------------------------------
  // fetchCommunityLyrics: success, invalid, far duration, timeout, errors
  // -------------------------------------------------------------------------
  const successTransport = makeTransport(() => ({ match: makeMatch(), candidates: [] }));
  const success = await fetchCommunityLyrics({
    title: TRACK.title, artist: TRACK.artist, album: TRACK.album, duration: TRACK.duration,
    baseUrl: 'https://staging.example.test', timeoutMs: 1500, now: () => T0,
    transport: successTransport.transport
  });
  check(success && success.sourceName === COMMUNITY_SOURCE_NAME && success.communityRevisionId === 'rev-1', 'fetchCommunityLyrics converts a lookup match');
  check(successTransport.calls.length === 1 && successTransport.calls[0].url.startsWith('https://staging.example.test/api/v1/lyrics/lookup?') &&
    successTransport.calls[0].url.includes('durationMs=200000') && successTransport.calls[0].timeoutMs === 1500, 'lookup request uses the configured base URL, query and deadline');
  check(success.communityFetchedAt === T0, 'fetchCommunityLyrics stamps communityFetchedAt with the injected clock');

  const noMatch = await fetchCommunityLyrics({ title: 'X', transport: async () => ({ match: null, candidates: [] }) });
  check(noMatch === null, 'match:null response yields null');
  const badPayload = await fetchCommunityLyrics({ title: 'X', transport: async () => 'not json' });
  check(badPayload === null, 'non-object payload yields null');
  const invalidDoc = await fetchCommunityLyrics({
    title: TRACK.title, duration: TRACK.duration,
    transport: async () => ({ match: makeMatch({ doc: { ...makeCommunityDoc(), schemaVersion: 2 } }) })
  });
  check(invalidDoc === null, 'invalid LyricsDocument is rejected');
  const unknownFieldJson = makeCommunityDoc();
  unknownFieldJson.lines[0].surprise = true;
  const invalidUnknown = await fetchCommunityLyrics({
    title: TRACK.title, duration: TRACK.duration,
    transport: async () => ({ match: makeMatch({ doc: unknownFieldJson }) })
  });
  check(invalidUnknown === null, 'document with unknown fields is rejected by the client');
  const emptyDoc = await fetchCommunityLyrics({
    title: TRACK.title, duration: TRACK.duration,
    transport: async () => ({ match: makeMatch({ doc: { schemaVersion: 1, language: 'en', lines: [] } }) })
  });
  check(emptyDoc === null, 'empty lyrics document yields null');
  const farDuration = await fetchCommunityLyrics({
    title: TRACK.title, artist: TRACK.artist, duration: 210,
    transport: async () => ({ match: makeMatch({ durationMs: 200000 }) })
  });
  check(farDuration === null, 'match far outside the track duration is rejected');
  const boundaryDuration = await fetchCommunityLyrics({
    title: TRACK.title, artist: TRACK.artist, duration: 203,
    transport: async () => ({ match: makeMatch({ durationMs: 200000 }) })
  });
  check(boundaryDuration !== null, 'match at the 3000 ms duration tolerance is accepted');
  const beyondEnd = makeCommunityDoc();
  beyondEnd.lines[4].endTimeMs = 205001;
  beyondEnd.lines[4].words = undefined;
  beyondEnd.lines[4].mainWords = undefined;
  beyondEnd.lines[4].backingWords = undefined;
  beyondEnd.lines[4].backingTimeMs = undefined;
  beyondEnd.lines[4].backingEndTimeMs = undefined;
  const beyondEndResult = await fetchCommunityLyrics({
    title: TRACK.title, duration: TRACK.duration,
    transport: async () => ({ match: makeMatch({ doc: beyondEnd, durationMs: 200000 }) })
  });
  check(beyondEndResult === null, 'lines past track duration + 5000 ms are rejected end-to-end');

  let missingTitleCalls = 0;
  const missingTitle = await fetchCommunityLyrics({
    title: '  ', transport: async () => { missingTitleCalls++; return { match: makeMatch() }; }
  });
  check(missingTitle === null && missingTitleCalls === 0, 'empty title skips the request');

  const throwing = await fetchCommunityLyrics({ title: 'X', transport: async () => { throw new Error('boom'); } });
  check(throwing === null, 'transport exceptions return null without throwing');
  const syncThrow = await fetchCommunityLyrics({ title: 'X', transport: () => { throw new Error('sync boom'); } });
  check(syncThrow === null, 'synchronous transport exceptions return null');

  const hangStart = Date.now();
  const hung = await fetchCommunityLyrics({ title: 'X', timeoutMs: 40, transport: () => new Promise(() => {}) });
  const hangElapsed = Date.now() - hangStart;
  check(hung === null && hangElapsed >= 30 && hangElapsed < 1000, 'hung transport is cut off by the deadline');

  const originalFetch = global.fetch;
  try {
    global.fetch = async () => ({ ok: false, headers: { get: () => '' }, arrayBuffer: async () => new ArrayBuffer(0) });
    const http500 = await fetchCommunityLyrics({ title: 'X' });
    check(http500 === null, 'HTTP 500 from the community API returns null');
    global.fetch = async () => ({ ok: true, headers: { get: () => 'application/json' }, arrayBuffer: async () => Buffer.from('{broken', 'utf8') });
    const badJson = await fetchCommunityLyrics({ title: 'X' });
    check(badJson === null, 'malformed JSON from the community API returns null');
    global.fetch = async () => { throw new Error('offline'); };
    const offline = await fetchCommunityLyrics({ title: 'X' });
    check(offline === null, 'network failure on the default transport returns null');
    global.fetch = async () => ({
      ok: true,
      headers: { get: () => 'application/json; charset=utf-8' },
      arrayBuffer: async () => Buffer.from(JSON.stringify({ match: makeMatch(), candidates: [] }), 'utf8')
    });
    const httpOk = await fetchCommunityLyrics({ title: TRACK.title, artist: TRACK.artist, duration: TRACK.duration });
    check(httpOk && httpOk.sourceName === COMMUNITY_SOURCE_NAME && httpOk.communityRevisionId === 'rev-1', 'default HTTP transport parses a valid lookup response');
  } finally {
    global.fetch = originalFetch;
  }

  // -------------------------------------------------------------------------
  // Soft TTL helper (CLIENT-04)
  // -------------------------------------------------------------------------
  const communityResult = documentToResult(makeMatch(), { now: () => T0 });
  check(isCommunityCacheStale(communityResult, T0 + DAY_MS) === false, 'fresh community cache is not stale');
  check(isCommunityCacheStale(communityResult, T0 + 7 * DAY_MS) === false, 'community cache at exactly 7 days is still fresh');
  check(isCommunityCacheStale(communityResult, T0 + 7 * DAY_MS + 1) === true, 'community cache older than 7 days is stale');
  check(isCommunityCacheStale({ sourceName: COMMUNITY_SOURCE_NAME, lines: [], communityFetchedAt: undefined }, T0) === true, 'community cache without fetchedAt is treated as stale');
  check(isCommunityCacheStale({ sourceName: 'LRCLIB', lines: [] }, T0 + 1000 * DAY_MS) === false, 'non-community cache is never reported stale');

  // -------------------------------------------------------------------------
  // Scoring precedence (CLIENT-02 / D-09)
  // -------------------------------------------------------------------------
  const scoreBase = {
    trackName: TRACK.title, artistName: TRACK.artist, rawInputTitle: TRACK.title,
    expectedTitle: TRACK.title, expectedArtist: TRACK.artist,
    refDuration: 200, targetDuration: 200, hasSynced: true,
    parsedLines: [{ time: 10 }, { time: 20 }, { time: 30 }, { time: 40 }, { time: 50 }]
  };
  const scoreCommunityWord = scoreCandidate({ ...scoreBase, hasWordTimings: true, isCommunity: true });
  const scoreYrc = scoreCandidate({ ...scoreBase, hasWordTimings: true });
  const scoreCommunityLine = scoreCandidate({ ...scoreBase, hasWordTimings: false, isCommunity: true });
  const scoreOtherLine = scoreCandidate({ ...scoreBase, hasWordTimings: false });
  check(scoreCommunityWord > scoreYrc, 'exact community word-level outranks native YRC word timing');
  check(scoreYrc > scoreCommunityLine && scoreCommunityLine > scoreOtherLine, 'community line-level stays below YRC and above other line-level sources');
  const nonExactWithBonus = scoreCandidate({ ...scoreBase, trackName: 'Other Song', artistName: 'Other Artist', hasWordTimings: true, isCommunity: true });
  const nonExactNoBonus = scoreCandidate({ ...scoreBase, trackName: 'Other Song', artistName: 'Other Artist', hasWordTimings: true });
  check(nonExactWithBonus === nonExactNoBonus && nonExactWithBonus < 65, 'community bonus only applies to exact title and artist matches');

  // -------------------------------------------------------------------------
  // Fetcher integration (mocked HTTP + injected community transport)
  // -------------------------------------------------------------------------
  const tempDirs = [];
  const fixtures = [];
  function trackDir(label) {
    const dir = tempCacheDir(label);
    tempDirs.push(dir);
    return dir;
  }
  function fixture(options) {
    const fx = installHttpFixture(options);
    fixtures.push(fx);
    return fx;
  }

  try {
    // A. Community word-level wins the race and is persisted with metadata.
    {
      const fx = fixture({
        lrclib: { trackName: TRACK.title, artistName: TRACK.artist, duration: 200, syncedLyrics: LRC_FIVE },
        yrc: YRC_FIVE
      });
      const cacheDir = trackDir('word-wins');
      const community = makeTransport(() => ({ match: makeMatch({ revisionId: 'rev-community-1' }), candidates: [] }));
      const res = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: community.transport, now: () => T0 });
      check(res.sourceName === COMMUNITY_SOURCE_NAME && res.communityRevisionId === 'rev-community-1', 'community word-level result wins against LRCLIB and NetEase YRC');
      check(res.hasWordTimings === true && res.lines[0].words.length === 2 && res.lines[0].words[0].time === 10, 'winning community result keeps native word timings');
      check(res.communityFetchedAt === T0 && res.community && res.community.revisionId === 'rev-community-1', 'fetcher result carries community metadata');
      check(fx.calls.some((u) => u.startsWith('https://lrclib.net/')) && fx.calls.some((u) => u.startsWith('https://music.163.com/api/search/get')), 'other sources raced concurrently with the community lookup');
      check(community.calls.length === 1 && community.calls[0].url.includes('durationMs=200000') && community.calls[0].url.includes('album=Manusia'), 'lookup request includes track metadata');
      const cached = cachedTrack(cacheDir);
      check(cached && cached.sourceName === COMMUNITY_SOURCE_NAME && cached.communityRevisionId === 'rev-community-1' && cached.communityFetchedAt === T0, 'community metadata is saved to the disk cache');
    }

    // B. Community line-level stays below native NetEase YRC.
    {
      fixture({ yrc: YRC_FIVE });
      const cacheDir = trackDir('line-loses');
      const community = makeTransport(() => ({ match: makeMatch({ revisionId: 'rev-line', doc: makeCommunityDoc({ withWords: false }) }), candidates: [] }));
      const res = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: community.transport, now: () => T0 });
      check(community.calls.length === 1 && res.sourceName === 'NetEase YRC' && res.hasWordTimings === true, 'community line-level loses to native NetEase YRC');
      check(res.communityRevisionId === undefined, 'non-community winner does not carry community revision metadata');
    }

    // C. Community timeout never blocks the other sources.
    {
      fixture({ lrclib: { trackName: TRACK.title, artistName: TRACK.artist, duration: 200, syncedLyrics: LRC_FIVE } });
      const cacheDir = trackDir('timeout');
      const community = makeTransport(() => new Promise(() => {}));
      const started = Date.now();
      const res = await fetchLyrics({ ...TRACK, cacheDir, communityTimeoutMs: 40, communityTransport: community.transport, now: () => T0 });
      const elapsed = Date.now() - started;
      check(res.sourceName === 'LRCLIB' && res.lines.length === 5, 'timeout falls back to LRCLIB lyrics');
      check(community.calls.length === 1 && elapsed < 1000, 'hung community lookup is abandoned at its deadline');
      check(res.hasWordTimings === true, 'synthesized word timings keep hasWordTimings consistent on fallback');
    }

    // Community errors fall back silently.
    {
      fixture({ lrclib: { trackName: TRACK.title, artistName: TRACK.artist, duration: 200, syncedLyrics: LRC_FIVE } });
      const cacheDir = trackDir('throw');
      const res = await fetchLyrics({
        ...TRACK, cacheDir, now: () => T0,
        communityTransport: async () => { throw new Error('community down'); }
      });
      check(res.sourceName === 'LRCLIB' && res.lines.length === 5, 'community transport error falls back without throwing');
    }

    // D. Setting OFF sends no request; default ON sends one.
    {
      fixture({ lrclib: { trackName: TRACK.title, artistName: TRACK.artist, duration: 200, syncedLyrics: LRC_FIVE } });
      const cacheDir = trackDir('toggle-off');
      const community = makeTransport(() => ({ match: makeMatch(), candidates: [] }));
      const res = await fetchLyrics({ ...TRACK, cacheDir, communityLyrics: false, communityTransport: community.transport, now: () => T0 });
      check(community.calls.length === 0 && res.sourceName === 'LRCLIB', 'communityLyrics:false makes no request to the community API');
      check(res.communityRevisionId === undefined, 'communityLyrics:false never attaches community metadata');
    }
    {
      fixture();
      const cacheDir = trackDir('toggle-on');
      const community = makeTransport(() => ({ match: null, candidates: [] }));
      const res = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: community.transport, now: () => T0 });
      check(community.calls.length === 1 && res.sourceName === 'None', 'communityLyrics defaults to ON and races the lookup');
    }

    // E. Cache hit, stale refresh, forceRefresh (CLIENT-04 / D-10).
    {
      fixture();
      const cacheDir = trackDir('cache');
      let revision = 1;
      const community = makeTransport(() => ({ match: makeMatch({ revisionId: `rev-${revision}` }), candidates: [] }));
      const first = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: community.transport, now: () => T0 });
      check(first.communityRevisionId === 'rev-1' && community.calls.length === 1, 'first fetch stores community lyrics');

      revision = 2;
      const second = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: community.transport, now: () => T0 + DAY_MS });
      check(second.communityRevisionId === 'rev-1' && second.communityFetchedAt === T0 && community.calls.length === 1, 'fresh community cache hit returns without calling the API');

      const third = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: community.transport, now: () => T0 + 8 * DAY_MS });
      check(third.communityRevisionId === 'rev-2' && third.communityFetchedAt === T0 + 8 * DAY_MS && community.calls.length === 2, 'stale community cache is refreshed after 7 days');
      const refreshedCache = cachedTrack(cacheDir);
      check(refreshedCache.communityRevisionId === 'rev-2' && refreshedCache.communityFetchedAt === T0 + 8 * DAY_MS, 'refreshed community metadata replaces the old cache');

      revision = 3;
      const fourth = await fetchLyrics({ ...TRACK, cacheDir, forceRefresh: true, communityTransport: community.transport, now: () => T0 + 8 * DAY_MS + 5000 });
      check(fourth.communityRevisionId === 'rev-3' && fourth.communityFetchedAt === T0 + 8 * DAY_MS + 5000 && community.calls.length === 3, 'forceRefresh bypasses and replaces the cache');
    }

    // F. Stale community cache survives an API outage, even against other sources.
    {
      fixture({
        lrclib: { trackName: TRACK.title, artistName: TRACK.artist, duration: 200, syncedLyrics: LRC_FIVE },
        yrc: YRC_FIVE
      });
      const cacheDir = trackDir('stale-down');
      const okCommunity = makeTransport(() => ({ match: makeMatch({ revisionId: 'rev-cached' }), candidates: [] }));
      const first = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: okCommunity.transport, now: () => T0 });
      check(first.communityRevisionId === 'rev-cached', 'priming fetch stores community lyrics before the outage');

      const downCommunity = makeTransport(() => { throw new Error('API down'); });
      const second = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: downCommunity.transport, now: () => T0 + 9 * DAY_MS });
      check(downCommunity.calls.length === 1, 'stale cache triggers a revalidation attempt');
      check(second.sourceName === COMMUNITY_SOURCE_NAME && second.communityRevisionId === 'rev-cached' && second.communityFetchedAt === T0, 'stale community cache is served when the API is down');
      check(second.lines.length === 5 && second.hasWordTimings === true && second.lines[0].time === 10, 'stale community lyrics keep their lines and word timings');
    }

    // Stale community cache with no usable other source also stays available.
    {
      fixture();
      const cacheDir = trackDir('stale-only');
      const okCommunity = makeTransport(() => ({ match: makeMatch({ revisionId: 'rev-only' }), candidates: [] }));
      await fetchLyrics({ ...TRACK, cacheDir, communityTransport: okCommunity.transport, now: () => T0 });
      const downCommunity = makeTransport(async () => null);
      const second = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: downCommunity.transport, now: () => T0 + 9 * DAY_MS });
      check(second.sourceName === COMMUNITY_SOURCE_NAME && second.communityRevisionId === 'rev-only' && second.communityFetchedAt === T0, 'stale community cache is served when nothing else is found');
    }

    // G. Stale line-level community cache must not outrank fresh native YRC.
    {
      fixture();
      const cacheDir = trackDir('stale-line');
      const lineCommunity = makeTransport(() => ({
        match: makeMatch({ revisionId: 'rev-line-old', doc: makeCommunityDoc({ withWords: false }) }),
        candidates: []
      }));
      const first = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: lineCommunity.transport, now: () => T0 });
      check(first.sourceName === COMMUNITY_SOURCE_NAME && first.communityRevisionId === 'rev-line-old' && first.hasWordTimings === true, 'line-level community cache is synthesized for rendering');
      const stored = cachedTrack(cacheDir);
      check(stored.communityNativeWordTimings === false, 'native word-timing flag is persisted so synthesized timings are not re-scored as native');

      fixture({ yrc: YRC_FIVE });
      const downCommunity = makeTransport(async () => null);
      const second = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: downCommunity.transport, now: () => T0 + 9 * DAY_MS });
      check(second.sourceName === 'NetEase YRC' && second.hasWordTimings === true, 'fresh NetEase YRC replaces a stale line-level community cache');
      check(cachedTrack(cacheDir).sourceName === 'NetEase YRC' && cachedTrack(cacheDir).communityRevisionId === undefined, 'replacement cache entry drops the old community metadata');
    }

    // H. Setting OFF serves an old community cache locally without any request.
    {
      fixture();
      const cacheDir = trackDir('off-stale');
      const okCommunity = makeTransport(() => ({ match: makeMatch({ revisionId: 'rev-off' }), candidates: [] }));
      await fetchLyrics({ ...TRACK, cacheDir, communityTransport: okCommunity.transport, now: () => T0 });

      const fx = fixture({ lrclib: { trackName: TRACK.title, artistName: TRACK.artist, duration: 200, syncedLyrics: LRC_FIVE } });
      const offCommunity = makeTransport(() => ({ match: makeMatch({ revisionId: 'rev-should-not-happen' }), candidates: [] }));
      const second = await fetchLyrics({ ...TRACK, cacheDir, communityLyrics: false, communityTransport: offCommunity.transport, now: () => T0 + 30 * DAY_MS });
      check(second.sourceName === COMMUNITY_SOURCE_NAME && second.communityRevisionId === 'rev-off', 'communityLyrics:false serves the local community cache as-is');
      check(offCommunity.calls.length === 0 && fx.calls.length === 0, 'communityLyrics:false with a cache hit makes no network requests at all');
    }

    // I. Legacy caches without community metadata keep working, no crash.
    {
      const fx = fixture({ lrclib: { trackName: TRACK.title, artistName: TRACK.artist, duration: 200, syncedLyrics: LRC_FIVE } });
      const cacheDir = trackDir('legacy');
      const legacy = {
        lines: [
          { time: 10, mainText: 'Legacy line one' },
          { time: 20, mainText: 'Legacy line two' },
          { time: 30, mainText: 'Legacy line three' },
          { time: 40, mainText: 'Legacy line four' },
          { time: 50, mainText: 'Legacy line five' }
        ],
        sourceName: 'LRCLIB',
        isEstimated: false,
        hasWordTimings: false,
        referenceDuration: 200
      };
      const keys = buildTrackCacheKeys(TRACK.title, TRACK.artist, TRACK.duration);
      new DiskLyricsCache(cacheDir).save(legacy, keys.cacheKey, keys.fuzzyKey);
      const community = makeTransport(() => ({ match: makeMatch(), candidates: [] }));
      const res = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: community.transport, now: () => T0 + 100 * DAY_MS });
      check(res.sourceName === 'LRCLIB' && res.lines.length === 5 && res.hasWordTimings === true, 'legacy cache without metadata is served and prepared safely');
      check(community.calls.length === 0 && fx.calls.length === 0, 'legacy non-community cache hit is not revalidated');
    }

    // Legacy community-shaped cache entry missing communityFetchedAt.
    {
      fixture();
      const cacheDir = trackDir('legacy-community');
      const legacyCommunity = {
        lines: [
          { time: 10, mainText: 'Old line one' },
          { time: 20, mainText: 'Old line two' },
          { time: 30, mainText: 'Old line three' },
          { time: 40, mainText: 'Old line four' },
          { time: 50, mainText: 'Old line five' }
        ],
        sourceName: COMMUNITY_SOURCE_NAME,
        isEstimated: false,
        hasWordTimings: false,
        referenceDuration: 200,
        communityRevisionId: 'rev-legacy'
      };
      const keys = buildTrackCacheKeys(TRACK.title, TRACK.artist, TRACK.duration);
      new DiskLyricsCache(cacheDir).save(legacyCommunity, keys.cacheKey, keys.fuzzyKey);
      const community = makeTransport(async () => null);
      const res = await fetchLyrics({ ...TRACK, cacheDir, communityTransport: community.transport, now: () => T0 });
      check(community.calls.length === 1, 'community cache without fetchedAt is treated as stale');
      check(res && res.sourceName === COMMUNITY_SOURCE_NAME && res.communityRevisionId === 'rev-legacy' && res.lines.length === 5, 'metadata-less community cache is still served when refresh fails');
    }
  } finally {
    for (const fx of fixtures.slice().reverse()) fx.restore();
    for (const dir of tempDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  if (failures > 0) {
    console.error(`${failures} failing Windows community test(s)`);
    process.exit(1);
  }
  console.log('All Windows community tests passed');
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
