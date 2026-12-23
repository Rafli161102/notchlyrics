'use strict';

// Multi-source lyrics fetcher: LRCLIB + NetEase + Kugou + Kuwo + NotchLyrics
// Community racing, canonical metadata fallback and cache read/write.

const { buildQueryCandidates, cleanTitle, cleanArtist } = require('./text');
const { parseLRC, parseYRC } = require('./parsers');
const { scoreCandidate } = require('./scoring');
const { fetchJson } = require('./http');
const { fetchKuwoForCandidate } = require('./kuwo');
const { DiskLyricsCache, buildTrackCacheKeys } = require('./cache');
const { synthesizeWordTimings } = require('./timing');
const {
  fetchCommunityLyrics,
  isCommunityCacheStale,
  COMMUNITY_SOURCE_NAME
} = require('./community');

function lineHasMainWordTimings(line) {
  if (!line || typeof line !== 'object') return false;
  return Boolean(
    (Array.isArray(line.mainWords) && line.mainWords.length) ||
    (Array.isArray(line.words) && line.words.length)
  );
}

function lineHasAnyWordTimings(line) {
  if (!line || typeof line !== 'object') return false;
  return Boolean(lineHasMainWordTimings(line) ||
    (Array.isArray(line.backingWords) && line.backingWords.length));
}

function prepareLyricsResult(result) {
  if (!result || !Array.isArray(result.lines)) return result;

  const needsSynthesis = result.lines.some((line) => {
    if (!line || typeof line !== 'object') return false;
    const hasMainText = String(line.mainText || '').trim().length > 0;
    const hasBackingText = String(line.backingText || '').trim().length > 0;
    const hasExplicitMainWords = Array.isArray(line.mainWords) && line.mainWords.length > 0;
    const hasBackingWords = Array.isArray(line.backingWords) && line.backingWords.length > 0;
    const hasCombinedWords = Array.isArray(line.words) && line.words.length > 0;
    return (hasMainText && !lineHasMainWordTimings(line)) ||
      (hasBackingText && !hasBackingWords && !hasCombinedWords) ||
      (hasBackingText && hasCombinedWords && !hasExplicitMainWords);
  });
  const lines = needsSynthesis ? synthesizeWordTimings(result.lines) : result.lines;
  const hasWordTimings = lines.some(lineHasAnyWordTimings);
  return { ...result, lines, hasWordTimings };
}

function prepareCacheHit(diskCache, cached, cacheKey, fuzzyKey) {
  const prepared = prepareLyricsResult(cached);
  if (prepared.lines !== cached.lines || prepared.hasWordTimings !== cached.hasWordTimings) {
    diskCache.save(prepared, cacheKey, fuzzyKey);
  }
  return prepared;
}

function pushCommunityCandidate(pool, communityResult, { title, resolved, duration }) {
  if (!communityResult || !Array.isArray(communityResult.lines) || !communityResult.lines.length) return;
  // Score with only the word timing present in the document (before synthesis),
  // so community line-level stays below native word-level sources (D-09). The
  // flag is persisted because stale cache hits already went through synthesis.
  const nativeWordTimings = typeof communityResult.communityNativeWordTimings === 'boolean'
    ? communityResult.communityNativeWordTimings
    : communityResult.lines.some(lineHasAnyWordTimings);
  const meta = communityResult.community || {};
  const sc = scoreCandidate({
    trackName: meta.title || resolved.title,
    artistName: meta.artist || resolved.artist,
    rawInputTitle: title,
    expectedTitle: resolved.title,
    expectedArtist: resolved.artist,
    refDuration: communityResult.referenceDuration || duration,
    targetDuration: duration,
    hasSynced: true,
    hasWordTimings: nativeWordTimings,
    parsedLines: communityResult.lines,
    isCommunity: true
  });
  pool.push({ ...communityResult, matchScore: sc });
}

async function fetchLyrics({
  title, artist, album = '', duration = 0, cacheDir, forceRefresh = false,
  communityLyrics = true, communityBaseUrl = '', communityTransport,
  communityTimeoutMs, now = Date.now
}) {
  const { cacheKey, fuzzyKey, resolved } = buildTrackCacheKeys(title, artist, duration);
  const diskCache = cacheDir ? new DiskLyricsCache(cacheDir) : null;
  let staleCommunityHit = null;
  if (diskCache) {
    if (forceRefresh) {
      diskCache.remove(cacheKey, fuzzyKey);
    } else {
      const hit = diskCache.load(cacheKey, fuzzyKey, duration);
      if (hit) {
        const prepared = prepareCacheHit(diskCache, hit, cacheKey, fuzzyKey);
        // Soft TTL (D-10): fresh cache returns immediately; a stale community
        // entry is refreshed below and only served again if nothing better
        // arrives. With the community setting OFF no request is made at all,
        // so the local cache is served as-is.
        if (!communityLyrics || !isCommunityCacheStale(prepared, now())) return prepared;
        staleCommunityHit = prepared;
      }
    }
  }

  // Community lookup races the other sources with a 1500 ms deadline. When the
  // communityLyrics setting is OFF no request is made at all (CLIENT-03).
  const communityPromise = communityLyrics
    ? fetchCommunityLyrics({
        title, artist, album, duration,
        baseUrl: communityBaseUrl,
        transport: communityTransport,
        timeoutMs: communityTimeoutMs,
        now
      }).catch(() => null)
    : Promise.resolve(null);

  const candidates = buildQueryCandidates(title, artist);
  const first = candidates[0] || { track: resolved.title, artist: resolved.artist };
  const requests = [];

  if (first.track && first.artist) {
    const durParam = duration > 15 ? `&duration=${Math.round(duration)}` : '';
    const albParam = album ? `&album_name=${encodeURIComponent(album)}` : '';
    requests.push(fetchJson(`https://lrclib.net/api/get?track_name=${encodeURIComponent(first.track)}&artist_name=${encodeURIComponent(first.artist)}${albParam}${durParam}`).then((j) => j ? [j] : []));
    requests.push(fetchJson(`https://lrclib.net/api/search?track_name=${encodeURIComponent(first.track)}&artist_name=${encodeURIComponent(first.artist)}`));
  }
  const qStr = first.artist ? `${first.track} ${first.artist}` : first.track;
  if (qStr) {
    requests.push(fetchJson(`https://lrclib.net/api/search?q=${encodeURIComponent(qStr)}`));
  }

  const batches = await Promise.all(requests);
  const pool = [];

  for (const arr of batches) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr.slice(0, 10)) {
      if (item.syncedLyrics) {
        const lines = parseLRC(item.syncedLyrics);
        if (!lines.length) continue;
        const sc = scoreCandidate({
          trackName: item.trackName || '',
          artistName: item.artistName || '',
          rawInputTitle: title,
          expectedTitle: resolved.title,
          expectedArtist: resolved.artist,
          refDuration: item.duration || duration,
          targetDuration: duration,
          hasSynced: true,
          hasWordTimings: false,
          parsedLines: lines
        });
        pool.push({ lines, sourceName: 'LRCLIB', isEstimated: false, hasWordTimings: false, referenceDuration: item.duration || duration, matchScore: sc });
      }
    }
  }

  // Concurrent NetEase YRC / LRC + Kugou LRC multi-source racing
  if (qStr) {
    const nePromise = (async () => {
      const ne = await fetchJson(`https://music.163.com/api/search/get?s=${encodeURIComponent(qStr)}&type=1&limit=5`, 2800, { 'User-Agent': 'Mozilla/5.0' });
      const songs = ne?.result?.songs || [];
      for (const song of songs.slice(0, 2)) {
        const sDur = (song.duration || 0) / 1000;
        const sArtist = song.artists?.[0]?.name || '';
        const payload = await fetchJson(`https://music.163.com/api/song/lyric?os=pc&id=${song.id}&lv=-1&yv=-1&tv=-1&rv=-1`, 2600, { 'User-Agent': 'Mozilla/5.0' });
        const yrcRaw = payload?.yrc?.lyric;
        const lrcRaw = payload?.lrc?.lyric;
        const romaRaw = payload?.romalrc?.lyric || payload?.romanlrc?.lyric || payload?.roma?.lyric || '';
        const romaLines = romaRaw ? parseLRC(romaRaw) : [];
        const attachRoma = (lines) => {
          if (!romaLines.length || !lines.length) return lines;
          const byTime = new Map();
          for (const rl of romaLines) {
            const k = Math.round((Number(rl.time) || 0) * 10) / 10;
            const txt = String(rl.mainText || '').trim();
            if (txt) byTime.set(k, txt);
          }
          return lines.map((l) => {
            const k = Math.round((Number(l.time) || 0) * 10) / 10;
            let roma = byTime.get(k);
            if (!roma) {
              // nearest within 0.6s
              let best = null; let bestD = 0.6;
              for (const rl of romaLines) {
                const d = Math.abs((Number(rl.time)||0) - (Number(l.time)||0));
                if (d < bestD) { bestD = d; best = String(rl.mainText||'').trim(); }
              }
              roma = best || '';
            }
            return roma ? { ...l, romaText: roma } : l;
          });
        };
        if (yrcRaw) {
          const yrcLines = parseYRC(yrcRaw);
          if (yrcLines.length) {
            const finalLines = attachRoma(yrcLines);
            const romaCount = finalLines.filter((l) => l.romaText).length;
            const sc = scoreCandidate({ trackName: song.name || '', artistName: sArtist, rawInputTitle: title, expectedTitle: resolved.title, expectedArtist: resolved.artist, refDuration: sDur || duration, targetDuration: duration, hasSynced: true, hasWordTimings: true, parsedLines: finalLines }) + (romaCount > 0 ? 8 : 0);
            pool.push({ lines: finalLines, sourceName: romaCount > 0 ? 'NetEase YRC+Roma' : 'NetEase YRC', isEstimated: false, hasWordTimings: true, referenceDuration: sDur || duration, matchScore: sc });
          }
        } else if (lrcRaw) {
          const lrcLines = parseLRC(lrcRaw);
          if (lrcLines.length) {
            const finalLines = attachRoma(lrcLines);
            const romaCount = finalLines.filter((l) => l.romaText).length;
            const sc = scoreCandidate({ trackName: song.name || '', artistName: sArtist, rawInputTitle: title, expectedTitle: resolved.title, expectedArtist: resolved.artist, refDuration: sDur || duration, targetDuration: duration, hasSynced: true, hasWordTimings: false, parsedLines: finalLines }) + (romaCount > 0 ? 8 : 0);
            pool.push({ lines: finalLines, sourceName: romaCount > 0 ? 'NetEase LRC+Roma' : 'NetEase LRC', isEstimated: false, hasWordTimings: false, referenceDuration: sDur || duration, matchScore: sc });
          }
        }
      }
    })();

    const kgPromise = (async () => {
      const kw = first.artist ? `${first.artist} - ${first.track}` : first.track;
      const kg = await fetchJson(`https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(kw)}&duration=${Math.round((duration || 0) * 1000)}`, 2800, { 'User-Agent': 'Mozilla/5.0' });
      const cands = kg?.candidates || [];
      for (const item of cands.slice(0, 2)) {
        if (!item?.id || !item?.accesskey) continue;
        const dl = await fetchJson(`https://lyrics.kugou.com/download?ver=1&client=pc&id=${item.id}&accesskey=${item.accesskey}&fmt=lrc&charset=utf8`, 2600, { 'User-Agent': 'Mozilla/5.0' });
        if (!dl?.content) continue;
        const rawBuf = Buffer.from(dl.content, 'base64');
        let rawLrc = rawBuf.toString('utf8').replace(/^\uFEFF/, '');
        if (rawLrc.includes('\uFFFD')) {
          try { rawLrc = new TextDecoder('gb18030').decode(rawBuf).replace(/^\uFEFF/, ''); } catch (_) {}
        }
        const lines = parseLRC(rawLrc);
        if (!lines.length) continue;
        const refDur = (Number(item.duration) || 0) / 1000 || duration;
        const sc = scoreCandidate({
          trackName: item.song || resolved.title,
          artistName: item.singer || resolved.artist,
          rawInputTitle: title,
          expectedTitle: resolved.title,
          expectedArtist: resolved.artist,
          refDuration: refDur,
          targetDuration: duration,
          hasSynced: true,
          hasWordTimings: false,
          parsedLines: lines
        });
        pool.push({ lines, sourceName: 'Kugou LRC', isEstimated: false, hasWordTimings: false, referenceDuration: refDur, matchScore: sc });
      }
    })();

    const kwPromise = (async () => {
      const hits = await fetchKuwoForCandidate(first, { title, resolvedTitle: resolved.title, resolvedArtist: resolved.artist, duration });
      pool.push(...hits);
    })();

    const [, , , communityResult] = await Promise.all([nePromise, kgPromise, kwPromise, communityPromise]);
    pushCommunityCandidate(pool, communityResult || staleCommunityHit, { title, resolved, duration });
  } else {
    pushCommunityCandidate(pool, (await communityPromise) || staleCommunityHit, { title, resolved, duration });
  }

  let validSynced = pool.filter((p) => !p.isEstimated && p.matchScore >= 65);

  // Canonical Metadata Resolver (iTunes + Deezer) for Romanized / misspelled tracks
  if (!validSynced.length && qStr) {
    const enc = encodeURIComponent(qStr);
    const [itJson, dzJson] = await Promise.all([
      fetchJson(`https://itunes.apple.com/search?term=${enc}&media=music&entity=song&limit=4`, 2600),
      fetchJson(`https://api.deezer.com/search?q=${enc}&limit=4`, 2600)
    ]);
    const meta = [];
    for (const r of (itJson?.results || [])) {
      const tn = cleanTitle(r.trackName || '');
      const an = cleanArtist(r.artistName || '');
      if (tn && an) meta.push({ track: tn, artist: an, dur: (r.trackTimeMillis || 0) / 1000 });
    }
    for (const r of (dzJson?.data || [])) {
      const tn = cleanTitle(r.title || '');
      const an = cleanArtist(r.artist?.name || '');
      if (tn && an) meta.push({ track: tn, artist: an, dur: Number(r.duration || 0) });
    }
    meta.sort((a, b) => scoreCandidate({ trackName: b.track, artistName: b.artist, rawInputTitle: title, expectedTitle: resolved.title, expectedArtist: resolved.artist, refDuration: b.dur, targetDuration: duration, hasSynced: true, hasWordTimings: false }) - scoreCandidate({ trackName: a.track, artistName: a.artist, rawInputTitle: title, expectedTitle: resolved.title, expectedArtist: resolved.artist, refDuration: a.dur, targetDuration: duration, hasSynced: true, hasWordTimings: false }));
    if (meta[0]) {
      const top = meta[0];
      const [lrcCanon, kwCanon] = await Promise.all([
        fetchJson(`https://lrclib.net/api/get?track_name=${encodeURIComponent(top.track)}&artist_name=${encodeURIComponent(top.artist)}`, 2600),
        fetchKuwoForCandidate(top, { title, resolvedTitle: top.track, resolvedArtist: top.artist, duration })
      ]);
      pool.push(...kwCanon);
      if (lrcCanon?.syncedLyrics) {
        const lines = parseLRC(lrcCanon.syncedLyrics);
        if (lines.length) {
          const sc = scoreCandidate({ trackName: lrcCanon.trackName || top.track, artistName: lrcCanon.artistName || top.artist, rawInputTitle: title, expectedTitle: top.track, expectedArtist: top.artist, refDuration: lrcCanon.duration || duration, targetDuration: duration, hasSynced: true, hasWordTimings: false, parsedLines: lines });
          pool.push({ lines, sourceName: 'LRCLIB', isEstimated: false, hasWordTimings: false, referenceDuration: lrcCanon.duration || duration, matchScore: sc });
        }
      }
      validSynced = pool.filter((p) => !p.isEstimated && p.matchScore >= 65);
    }
  }

  validSynced.sort((a, b) => b.matchScore - a.matchScore);
  if (!validSynced[0] && staleCommunityHit) {
    // Stale community cache (soft TTL elapsed) and the refresh yielded nothing
    // (API down / offline): keep serving the previous community lyrics (D-10).
    return prepareLyricsResult(staleCommunityHit);
  }
  let picked = validSynced[0] || { lines: [], sourceName: 'None', isEstimated: false, hasWordTimings: false, referenceDuration: duration };
  // Supplement: if picked lyrics contain JP/CJK but no romaji, attach NetEase romalrc when available.
  // Community documents carry their own romaji and keep the exact community label.
  if (picked.lines.length && qStr && picked.sourceName !== COMMUNITY_SOURCE_NAME) {
    const hasJP = picked.lines.some((l) => /[\u3040-\u30FF\u3400-\u9FFF]/.test(String(l.mainText || '')));
    const hasRoma = picked.lines.some((l) => String(l.romaText || '').trim());
    if (hasJP && !hasRoma) {
      try {
        const ne = await fetchJson(`https://music.163.com/api/search/get?s=${encodeURIComponent(qStr)}&type=1&limit=5&offset=0`, 2800, { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://music.163.com/' });
        const songs = ne?.result?.songs || [];
        outer: for (const song of songs.slice(0, 3)) {
          const payload = await fetchJson(`https://music.163.com/api/song/lyric?os=pc&id=${song.id}&lv=-1&yv=-1&tv=-1&rv=-1`, 2600, { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://music.163.com/' });
          const romaRaw = payload?.romalrc?.lyric || payload?.romanlrc?.lyric || payload?.roma?.lyric || '';
          const romaLines = romaRaw ? parseLRC(romaRaw) : [];
          if (!romaLines.length) continue;
          const byTime = new Map();
          for (const rl of romaLines) {
            const k = Math.round((Number(rl.time) || 0) * 10) / 10;
            const txt = String(rl.mainText || '').trim();
            if (txt) byTime.set(k, txt);
          }
          let matched = 0;
          const merged = picked.lines.map((l) => {
            const k = Math.round((Number(l.time) || 0) * 10) / 10;
            let roma = byTime.get(k) || '';
            if (!roma) {
              let best = null; let bestD = 0.8;
              for (const rl of romaLines) {
                const d = Math.abs((Number(rl.time) || 0) - (Number(l.time) || 0));
                if (d < bestD) { bestD = d; best = String(rl.mainText || '').trim(); }
              }
              roma = best || '';
            }
            if (roma) matched++;
            return roma ? { ...l, romaText: roma } : l;
          });
          if (matched > 0) {
            picked = { ...picked, lines: merged, sourceName: picked.sourceName + '+Roma' };
            break outer;
          }
        }
      } catch (_) {}
    }
  }

  // Synthesize missing line timings and keep track metadata in sync with actual words.
  picked = prepareLyricsResult(picked);

  if (picked.lines.length && diskCache) {
    diskCache.save(picked, cacheKey, fuzzyKey);
  }
  return picked;
}

module.exports = {
  fetchLyrics,
  prepareLyricsResult,
  prepareCacheHit
};
