'use strict';

// Text cleaning, title/artist parsing and main/backing-vocal splitting.

function normalizeDashSeparators(text) {
  return String(text || '').replace(/\s+[\u2013\u2014\u2015~]\s+/g, ' - ');
}

function cleanTitle(raw) {
  let s = String(raw || '');
  const streamMetaAfterSep = '(?:Official|Lyrics?|Lirik|MV|M\\/V|Music\\s*Video|Audio|Video|Live|Topic|Visualizer|HD|4K|Sub(?:titles?)?|Karaoke|Full|Prod\\.?)';
  s = s.replace(new RegExp(`\\s*\\|\\s*(?=${streamMetaAfterSep}\\b).*$`, 'i'), '');
  s = s.replace(new RegExp(`\\s*\\/\\/\\s*(?=${streamMetaAfterSep}\\b).*$`, 'i'), '');
  s = s.replace(/\s*[(\[]\s*(Official\s*(Music\s*)?Video|Official\s*Audio|Official\s*MV|Official\s*Lyric\s*Video|Lyric\s*Video|Lyrics?\s*Video|Lyrics?|Lirik(\s*Terjemahan)?|Sub\s*(Indo|Eng|Indonesia|English)|Audio(\s*Only)?|Visualizer|M\/?V|HD|4K|Live(\s*Performance)?|Explicit|Clean(\s*Version)?|Single\s*Version|Radio\s*Edit|Album\s*Version|Remaster(ed)?(\s*\d+)?|Slowed(\s*\+\s*Reverb)?|Sped\s*Up|Speed\s*Up|Karaoke|Color\s*Coded|Prod\.?\s*by\s+[^)\]]+)\s*[)\]]/gi, '');
  s = s.replace(/^\s*\[(MV|M\/V|Lyrics?|Audio|Official)\]\s*/i, '');
  s = s.replace(/\s*[-\u2013\u2014]\s*(Official\s*(Music\s*)?Video|Official\s*Audio|Official\s*MV|Lyric\s*Video|Lyrics?|Lirik(\s*Terjemahan)?|Audio(\s*Only)?|Remaster(ed)?(\s*\d+)?|Single\s*Version|Radio\s*Edit|YouTube)\s*$/i, '');
  s = s.replace(/(?:\s+|(?<=[\u300D\u300F\)\]]))(Official\s*(Music\s*)?Video|Official\s*Audio|Official\s*MV|Music\s*Video)\s*$/i, '');

  // Unwrap 「...」 / 『...』 only when outside text is a short uploader/artist prefix (e.g. "YOASOBI「夜に駆ける」"),
  // never when a valid main title precedes or follows the quote.
  const jpQuote = s.match(/([\u300C\u300E])([^\u300D\u300F]+)[\u300D\u300F]/);
  if (jpQuote && jpQuote[2] && jpQuote[2].trim().length >= 2) {
    const idx = jpQuote.index;
    const prefix = s.slice(0, idx).trim();
    const suffix = s.slice(idx + jpQuote[0].length).trim();
    const prefixWords = prefix ? prefix.split(/\s+/).filter(Boolean) : [];
    const hasDashSep = /\s[-–—]\s/.test(prefix) || /\s[-–—]\s/.test(suffix);
    const quoteInner = jpQuote[2].trim();
    const quoteLooksLikeTag = /^(ver\.?|version|live|remix|cover|inst\.?|instrumental|acoustic|op|ed|ost|part\s*\d+|part\s*[ivx]+)$/i.test(quoteInner);
    if (!hasDashSep && suffix.length === 0 && prefixWords.length <= 2 && !quoteLooksLikeTag) {
      s = quoteInner;
    }
  }

  return normalizeDashSeparators(s).trim();
}

function cleanArtist(raw) {
  let s = String(raw || '')
    .replace(/\s*[-\u2013\u2014]\s*Topic$/i, '')
    .replace(/\s*VEVO$/i, '')
    .replace(/\s*(Official|Channel)$/i, '')
    .trim();

  // Strip only collaboration suffixes (feat./ft./featuring), never "&" in band names
  s = s.replace(/\s*[(\[]?\s*\b(?:feat\.?|ft\.?|featuring)\b.*$/i, '').trim();

  // Split comma only when NOT a known single-entity comma pattern like "Earth, Wind & Fire", "Tyler, The Creator", ", Jr.", etc.
  if (s.includes(',')) {
    const isSingleCommaEntity =
      /^[^,]+,\s+[^,]+\s+&\s+[^,]+$/i.test(s) ||
      /^[^,]+,\s+(The|Jr\.?|Sr\.?|Inc\.?|Ltd\.?|LLC)\b/i.test(s);
    if (!isSingleCommaEntity) {
      s = s.split(',')[0].trim();
    }
  }
  return s.trim();
}

function stripFeaturing(text) {
  return String(text || '')
    .replace(/\s*[(\[]?\s*(feat\.?|ft\.?|featuring|with|prod\.?\s*by)\s+[^)\]]+[)\]]?/gi, '')
    .trim();
}

function isRTLScript(text) {
  return /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(String(text || ''));
}

function resolveExpectedTitleArtist(rawTitle, rawArtist) {
  const baseTitle = cleanTitle(rawTitle);
  const baseArtist = cleanArtist(rawArtist);
  if (baseTitle.includes(' - ')) {
    const parts = baseTitle.split(' - ');
    if (parts.length >= 2) {
      const left = cleanArtist(parts[0]);
      const right = cleanTitle(parts.slice(1).join(' - '));
      if (left && right) {
        const normArt = baseArtist.toLowerCase();
        if (normArt && (normArt === right.toLowerCase() || right.toLowerCase().includes(normArt))) {
          return { title: cleanTitle(parts[0]), artist: right };
        }
        return { title: right, artist: left };
      }
    }
  }
  return { title: baseTitle, artist: baseArtist };
}

function buildQueryCandidates(rawTitle, rawArtist) {
  const baseTitle = cleanTitle(rawTitle);
  const baseArtist = cleanArtist(rawArtist);
  const pairs = [];
  const addPair = (track, artist) => {
    const ct = (track || '').trim();
    const ca = (artist || '').trim();
    if (!ct) return;
    if (!pairs.some((p) => p.track.toLowerCase() === ct.toLowerCase() && p.artist.toLowerCase() === ca.toLowerCase())) {
      pairs.push({ track: ct, artist: ca });
    }
  };

  if (baseTitle.includes(' - ')) {
    const parts = baseTitle.split(' - ');
    const left = cleanArtist(parts[0]);
    const right = cleanTitle(parts.slice(1).join(' - '));
    addPair(right, left);
    addPair(stripFeaturing(right), left);
    if (baseArtist && baseArtist.toLowerCase() !== left.toLowerCase()) addPair(right, baseArtist);
    addPair(left, right);
    addPair(right, '');
  }

  addPair(baseTitle, baseArtist);
  addPair(stripFeaturing(baseTitle), baseArtist);
  if (baseArtist) {
    addPair(baseTitle, '');
    addPair(stripFeaturing(baseTitle), '');
  }
  return pairs;
}

function filterParentheticalBackingWords(words) {
  return partitionParentheticalBackingWords(words).main;
}

function cleanBackingWordText(txt, hasOpen, hasClose) {
  let out = String(txt || '');
  if (hasOpen) out = out.replace(/^\s*\(/, '');
  if (hasClose) out = out.replace(/\)\s*$/, '');
  return out;
}

function partitionParentheticalBackingWords(words) {
  if (!Array.isArray(words) || !words.length) return { main: [], backing: [] };
  const main = [];
  const backing = [];
  let inBacking = false;
  for (const word of words) {
    const text = String((word && word.text) || '');
    const segments = [];
    let current = '';
    let segmentBacking = inBacking;
    let skipWhitespaceAfterBackingClose = false;
    for (const char of Array.from(text)) {
      if (char === '(' || char === ')') {
        if (current.trim()) {
          segments.push({
            text: segmentBacking ? current.trim() : current,
            backing: segmentBacking
          });
        }
        current = '';
        if (char === '(') {
          inBacking = true;
          segmentBacking = true;
          skipWhitespaceAfterBackingClose = false;
        } else {
          inBacking = false;
          segmentBacking = false;
          skipWhitespaceAfterBackingClose = true;
        }
      } else {
        if (skipWhitespaceAfterBackingClose && /\\s/u.test(char)) continue;
        skipWhitespaceAfterBackingClose = false;
        current += char;
      }
    }
    if (current.trim()) segments.push({ text: current, backing: segmentBacking });
    if (!segments.length) continue;

    // A provider may put main + parenthetical backing + trailing main text in
    // one timed token. Split its original interval proportionally by visible
    // characters so no main-lane words overlap after partitioning.
    const totalChars = segments.reduce((sum, segment) => sum + Array.from(segment.text.trim()).length, 0);
    const originalStart = Number(word.time) || 0;
    const originalDuration = Math.max(0, Number(word.duration) || 0);
    let cursor = originalStart;
    let remaining = originalDuration;
    let remainingChars = totalChars;
    for (let index = 0; index < segments.length; index++) {
      const segment = segments[index];
      const chars = Array.from(segment.text.trim()).length;
      const duration = index === segments.length - 1
        ? remaining
        : Math.max(0, Math.round(remaining * chars / Math.max(1, remainingChars)));
      // Keep source whitespace so concatenating adjacent lyric tokens does not
      // collapse word boundaries (e.g. "Lead " + "line ").
      const part = { ...word, time: cursor, duration, text: segment.text };
      (segment.backing ? backing : main).push(part);
      cursor += duration;
      remaining -= duration;
      remainingChars -= chars;
    }
  }
  return { main, backing };
}

function splitMainAndBacking(raw) {
  let working = String(raw || '').trim();
  const backingParts = [];
  let lastRatio = 0;
  const totalLen = Math.max(1, working.length);

  working = working.replace(/(?:\[bg:\s*([^\]]+)\]|<bg>([^<]+)<\/bg>)/gi, (match, g1, g2, offset) => {
    lastRatio = Math.max(lastRatio, offset / totalLen);
    const cleaned = (g1 || g2 || '').trim();
    if (cleaned) backingParts.push(cleaned);
    return '';
  });

  const ignoreTags = new Set(['x2', 'x3', 'x4', '2x', '3x', '4x', 'instrumental', 'intro', 'outro', 'verse', 'chorus', 'bridge', 'solo']);
  const adLibPattern = /^(?:oh+|ooh+|yeah+|yea+|ah+|uh+|uh-huh|m+m+|h+m+|hey+|la+|na+|da+|wh?oa+h*|ha+|ayy+|yo+)(?:[\s,!~-]+(?:oh+|ooh+|yeah+|yea+|ah+|uh+|uh-huh|m+m+|h+m+|hey+|la+|na+|da+|wh?oa+h*|ha+|ayy+|yo+))*$/i;

  const parenMatches = [...working.matchAll(/\(([^()]{1,60})\)/g)];
  let nextWorking = '';
  let cursor = 0;
  for (const m of parenMatches) {
    const idx = m.index;
    const matchStr = m[0];
    const t = m[1].trim();
    const low = t.toLowerCase();
    const before = working.slice(0, idx).trim();
    const after = working.slice(idx + matchStr.length).trim();

    const isMetadataTag = !t || ignoreTags.has(low) || low.startsWith('verse ') || low.startsWith('chorus ');
    const isStandaloneLine = before.length === 0 && after.length === 0;
    const isEndOfLineBacking = before.length > 0 && /^[\s.,!?~♪"]*$/.test(after);
    const isAdLib = adLibPattern.test(t);

    if (!isMetadataTag && (isStandaloneLine || isEndOfLineBacking || isAdLib)) {
      lastRatio = Math.max(lastRatio, idx / Math.max(1, working.length));
      backingParts.push(t);
      nextWorking += working.slice(cursor, idx);
    } else {
      nextWorking += working.slice(cursor, idx + matchStr.length);
    }
    cursor = idx + matchStr.length;
  }
  nextWorking += working.slice(cursor);
  working = nextWorking;

  const mainCleaned = working.replace(/\s{2,}/g, ' ').trim();
  const backingText = backingParts.length ? backingParts.join(' · ') : null;
  const backingIsSuffix = Boolean(mainCleaned) && lastRatio >= 0.42;
  return { main: mainCleaned, backing: backingText, backingIsSuffix };
}

module.exports = {
  normalizeDashSeparators,
  cleanTitle,
  cleanArtist,
  stripFeaturing,
  isRTLScript,
  resolveExpectedTitleArtist,
  buildQueryCandidates,
  partitionParentheticalBackingWords,
  splitMainAndBacking
};
