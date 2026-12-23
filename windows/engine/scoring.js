'use strict';

// Candidate scoring and script-consistency heuristics.

function normalizedTokens(text) {
  const cleaned = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ');
  return new Set(cleaned.split(/\s+/).filter(Boolean));
}

function scriptConsistencyScore({ lines, trackName, artistName, rawInputTitle, expectedTitle, expectedArtist }) {
  const metaText = `${rawInputTitle} ${expectedTitle} ${expectedArtist} ${trackName} ${artistName}`;
  const expectsJP = /[\u3040-\u30FF]/.test(metaText);
  const expectsKO = /[\uAC00-\uD7A3]/.test(metaText);
  const expectsCJK = /[\u4E00-\u9FFF]/.test(metaText);
  const sample = (lines || []).slice(0, 16).map((l) => l.mainText || '').join(' ');
  if (!sample) return 0;

  const hasJP = /[\u3040-\u30FF]/.test(sample);
  const hasKO = /[\uAC00-\uD7A3]/.test(sample);
  const cjkCount = (sample.match(/[\u4E00-\u9FFF]/g) || []).length;
  const nonLatin = (sample.match(/[^\u0000-\u024F\s\p{P}\p{N}]/gu) || []).length;
  const alphaCount = Math.max(1, (sample.match(/\p{L}/gu) || []).length);
  const ratio = nonLatin / alphaCount;
  const lower = ` ${sample.toLowerCase()} `;
  const enMarkers = [' the ', ' and ', ' you ', ' my ', ' your ', ' into ', ' night ', ' love ', ' with ', ' that '];
  const enHits = enMarkers.filter((w) => lower.includes(w)).length;

  if (expectsJP) {
    if (hasJP) return 36;
    if (enHits >= 3 && !hasJP && cjkCount === 0) return -150;
    if (ratio < 0.05) return -65;
  } else if (expectsKO) {
    if (hasKO) return 36;
    if (enHits >= 3 && !hasKO) return -150;
    if (ratio < 0.05) return -65;
  } else if (expectsCJK) {
    if (cjkCount >= 8) return 30;
    if (enHits >= 3 && cjkCount === 0) return -140;
  } else if (ratio >= 0.45 && (hasJP || hasKO || cjkCount >= 8)) {
    // Metadata is Latin/ambiguous (common for romanized JP/KR tracks like "Aiobahn - letter").
    // Only penalize when lyrics look like an English translation; otherwise stay neutral.
    if (enHits >= 3) return -140;
    return 0;
  }
  return 0;
}

function scoreCandidate({ trackName, artistName, rawInputTitle, expectedTitle, expectedArtist, refDuration, targetDuration, hasSynced, hasWordTimings, parsedLines, isCommunity = false }) {
  let score = hasSynced ? 100 : 20;
  if (hasWordTimings) score += 26;

  if (targetDuration > 20 && refDuration > 20) {
    const diff = Math.abs(refDuration - targetDuration);
    if (diff <= 1.5) score += 34;
    else if (diff <= 3.5) score += 24 - (diff - 1.5) * 4.5;
    else if (diff <= 8.0) score += 8 - diff * 2.5;
    else score -= Math.min(95, diff * 3.8);
  }

  const normTrack = String(trackName || '').toLowerCase().trim();
  const normExpTitle = String(expectedTitle || '').toLowerCase().trim();
  const normRawAll = String(rawInputTitle || '').toLowerCase();
  const expTokCount = normalizedTokens(normExpTitle).size;

  if (normExpTitle) {
    const tTok = normalizedTokens(normTrack);
    const eTok = normalizedTokens(normExpTitle);
    const rTok = normalizedTokens(normRawAll);
    let overlapE = 0;
    tTok.forEach((t) => { if (eTok.has(t)) overlapE++; });
    let overlapR = 0;
    tTok.forEach((t) => { if (rTok.has(t)) overlapR++; });
    const overlap = Math.max(overlapE, overlapR);
    const union = new Set([...tTok, ...eTok]).size || 1;
    const jaccard = overlap / union;

    if (normTrack === normExpTitle) score += 34;
    else if (normTrack.includes(normExpTitle) || normExpTitle.includes(normTrack) || (normTrack && normRawAll.includes(normTrack))) score += 20;
    else if (jaccard >= 0.42) score += 18 * jaccard;
    else if (overlap >= 2 && overlap >= Math.min(tTok.size, eTok.size)) score += 12;
    else if (overlap === 0) score -= 125;
    else score -= 72;
  }

  const normArtist = String(artistName || '').toLowerCase().trim();
  const normExpArtist = String(expectedArtist || '').toLowerCase().trim();
  if (normArtist) {
    const aTok = normalizedTokens(normArtist);
    const eTok = normalizedTokens(normExpArtist);
    const rawTok = normalizedTokens(normRawAll);
    let aOverlap = false;
    aTok.forEach((t) => { if (eTok.has(t)) aOverlap = true; });
    const inRawTitle = aTok.size > 0 && [...aTok].every((t) => rawTok.has(t));

    if (normExpArtist && (normArtist === normExpArtist || normArtist.includes(normExpArtist) || normExpArtist.includes(normArtist) || aOverlap)) {
      score += 30;
    } else if (inRawTitle || normRawAll.includes(normArtist)) {
      score += 26;
    } else if (normExpArtist) {
      score -= (expTokCount <= 2) ? 105 : 78;
    }
  }

  // D-09 / CLIENT-02: community lyrics win ties. An exact-match community
  // word-level result outranks native NetEase YRC word timing (+26, plus up to
  // +8 romaji in the fetcher); an exact community line-level result stays below
  // native word-level sources but above other line-level sources.
  if (isCommunity) {
    const exactTitle = Boolean(normExpTitle) && normTrack === normExpTitle;
    const exactArtist = Boolean(normExpArtist) && normArtist === normExpArtist;
    if (exactTitle && exactArtist) score += hasWordTimings ? 14 : 6;
  }

  const variantTags = ['remix', 'live', 'cover', 'karaoke', 'instrumental', '(inst', 'inst)', 'off vocal', 'sped up', 'spedup', 'slowed', 'nightcore', 'acoustic', '8d', 'lofi', 'lo-fi', 'tribute', 'english ver', 'english version', 'eng ver', 'english cover', 'indonesian ver', 'tv size', 'short ver'];
  for (const tag of variantTags) {
    const inCand = normTrack.includes(tag);
    const requested = normRawAll.includes(tag) || normExpArtist.includes(tag);
    if (inCand && !requested) {
      score -= 68;
      break;
    }
  }

  if (parsedLines && hasSynced) {
    if (parsedLines.length < 4 && targetDuration > 35) score -= 85;
    else if (targetDuration > 40) {
      const lastTime = parsedLines[parsedLines.length - 1]?.time || 0;
      if (lastTime > targetDuration + 18) score -= 48;
      else if (lastTime < targetDuration * 0.25) score -= 42;
    }
    score += scriptConsistencyScore({ lines: parsedLines, trackName, artistName, rawInputTitle, expectedTitle, expectedArtist });
  }
  return score;
}

module.exports = {
  scoreCandidate
};
