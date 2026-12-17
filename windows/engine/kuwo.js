'use strict';

// Kuwo search-response parsing, lrclist mapping and candidate fetch.

const { splitMainAndBacking } = require('./text');
const { scoreCandidate } = require('./scoring');
const { fetchText, fetchJson } = require('./http');

function parseKuwoSearchResponse(body) {
  const raw = String(body || '').trim();
  if (!raw) return [];

  // Attempt strict JSON parse first
  try {
    const parsed = JSON.parse(raw);
    const list = parsed?.abslist || parsed?.data?.abslist;
    if (Array.isArray(list)) {
      return list
        .filter((it) => it && String(it.MUSICRID || '').includes('MUSIC_'))
        .map((it) => ({
          rid: String(it.MUSICRID).replace(/^MUSIC_/i, ''),
          song: String(it.SONGNAME || it.NAME || ''),
          artist: String(it.ARTIST || '').replace(/&/g, ', '),
          refDur: Number(it.DURATION || 0)
        }));
    }
  } catch (_) {}

  // Fallback for JS-like single-quoted/unquoted abslist objects
  const items = [];
  const objMatches = raw.match(/\{[^{}]*(?:'MUSICRID'|"MUSICRID"|MUSICRID\s*:)[^{}]*\}/gi) || [];
  const readField = (objStr, key) => {
    const m = objStr.match(new RegExp(`(?:['"]?${key}['"]?)\\s*:\\s*(?:'([^']*)'|"([^"]*)"|([^,}\\s]+))`, 'i'));
    return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
  };
  for (const chunk of objMatches) {
    const ridRaw = readField(chunk, 'MUSICRID');
    const ridM = String(ridRaw).match(/MUSIC_(\d+)/i);
    if (!ridM) continue;
    items.push({
      rid: ridM[1],
      song: readField(chunk, 'SONGNAME') || readField(chunk, 'NAME'),
      artist: String(readField(chunk, 'ARTIST') || '').replace(/&/g, ', '),
      refDur: Number(readField(chunk, 'DURATION') || 0)
    });
  }
  return items;
}

function mapKuwoLrcList(lrclist) {
  if (!Array.isArray(lrclist) || !lrclist.length) return [];
  const entries = [];
  for (let i = 0; i < lrclist.length; i++) {
    const txt = String(lrclist[i]?.lineLyric || '').trim();
    const tVal = Number(lrclist[i]?.time);
    if (!Number.isFinite(tVal) || tVal < 0) continue;
    if (i === 0 && (txt.includes('词：') || txt.includes('曲：') || txt.includes(' - '))) continue;
    entries.push({ time: tVal, txt });
  }
  entries.sort((a, b) => a.time - b.time);

  const lines = [];
  for (const row of entries) {
    if (!row.txt) {
      if (lines.length > 0 && lines[lines.length - 1].endTime == null) {
        const prev = lines[lines.length - 1];
        prev.endTime = Math.max(prev.time + 0.35, row.time);
      }
      continue;
    }
    const split = splitMainAndBacking(row.txt);
    if (split.main || split.backing) {
      lines.push({
        time: row.time,
        endTime: undefined,
        mainText: split.main,
        backingText: split.backing,
        backingIsSuffix: split.backingIsSuffix,
        words: []
      });
    }
  }
  return lines;
}

async function fetchKuwoForCandidate(cand, { title, resolvedTitle, resolvedArtist, duration }) {
  const kw = cand.artist ? `${cand.track} ${cand.artist}` : cand.track;
  if (!kw) return [];
  const body = await fetchText(`https://search.kuwo.cn/r.s?all=${encodeURIComponent(kw)}&ft=music&pn=0&rn=4&rformat=json&encoding=utf8`, 2800, { 'User-Agent': 'Mozilla/5.0' });
  if (!body) return [];
  const rawItems = parseKuwoSearchResponse(body);
  const items = rawItems.map((it) => {
    const song = it.song || resolvedTitle;
    const artist = it.artist || resolvedArtist;
    const refDur = it.refDur || duration;
    const pre = scoreCandidate({ trackName: song, artistName: artist, rawInputTitle: title, expectedTitle: resolvedTitle, expectedArtist: resolvedArtist, refDuration: refDur, targetDuration: duration, hasSynced: true, hasWordTimings: false });
    return { rid: it.rid, song, artist, refDur, pre };
  });
  items.sort((a, b) => b.pre - a.pre);
  const out = [];
  for (const item of items.slice(0, 2)) {
    const payload = await fetchJson(`https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${item.rid}`, 2600, { 'User-Agent': 'Mozilla/5.0' });
    const lrclist = payload?.data?.lrclist || [];
    const parsed = mapKuwoLrcList(lrclist);
    if (!parsed.length) continue;
    const sc = scoreCandidate({ trackName: item.song, artistName: item.artist, rawInputTitle: title, expectedTitle: resolvedTitle, expectedArtist: resolvedArtist, refDuration: item.refDur, targetDuration: duration, hasSynced: true, hasWordTimings: false, parsedLines: parsed });
    out.push({ lines: parsed, sourceName: 'Kuwo LRC', isEstimated: false, hasWordTimings: false, referenceDuration: item.refDur, matchScore: sc });
  }
  return out;
}

module.exports = {
  parseKuwoSearchResponse,
  mapKuwoLrcList,
  fetchKuwoForCandidate
};
