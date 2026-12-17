'use strict';

// Disk cache for fetched lyrics.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { resolveExpectedTitleArtist } = require('./text');

class DiskLyricsCache {
  constructor(cacheDir) {
    this.cacheDir = cacheDir;
    fs.mkdirSync(this.cacheDir, { recursive: true });
  }

  _pathFor(key) {
    const hex = crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 32);
    return path.join(this.cacheDir, `${hex}.json`);
  }

  load(cacheKey, fuzzyKey, targetDuration = 0) {
    for (const key of [cacheKey, fuzzyKey]) {
      if (!key) continue;
      try {
        const p = this._pathFor(key);
        if (!fs.existsSync(p)) continue;
        const decoded = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (!decoded?.lines?.length) continue;
        if (key !== cacheKey && targetDuration > 20 && decoded.referenceDuration > 20 && Math.abs(decoded.referenceDuration - targetDuration) > 8) {
          continue;
        }
        return decoded;
      } catch (_) {}
    }
    return null;
  }

  save(result, cacheKey, fuzzyKey) {
    if (!result?.lines?.length || result.sourceName === 'None') return;
    try {
      const data = JSON.stringify(result);
      fs.writeFileSync(this._pathFor(cacheKey), data, 'utf8');
      if (fuzzyKey && fuzzyKey !== cacheKey) {
        fs.writeFileSync(this._pathFor(fuzzyKey), data, 'utf8');
      }
    } catch (_) {}
  }

  remove(cacheKey, fuzzyKey) {
    let removed = false;
    for (const key of [cacheKey, fuzzyKey]) {
      if (!key) continue;
      try {
        const p = this._pathFor(key);
        if (fs.existsSync(p)) {
          fs.unlinkSync(p);
          removed = true;
        }
      } catch (_) {}
    }
    return removed;
  }
}

function buildTrackCacheKeys(title, artist, duration = 0) {
  const cacheKey = `${String(title || '').toLowerCase()}|${String(artist || '').toLowerCase()}|${Math.round(Number(duration) || 0)}`;
  const resolved = resolveExpectedTitleArtist(title, artist);
  const fuzzyKey = `${resolved.title.toLowerCase()}|${resolved.artist.toLowerCase()}`;
  return { cacheKey, fuzzyKey, resolved };
}

function clearTrackCache({ title, artist = '', duration = 0, cacheDir }) {
  if (!cacheDir || !title) return false;
  const { cacheKey, fuzzyKey } = buildTrackCacheKeys(title, artist, duration);
  const diskCache = new DiskLyricsCache(cacheDir);
  return diskCache.remove(cacheKey, fuzzyKey);
}

module.exports = {
  DiskLyricsCache,
  buildTrackCacheKeys,
  clearTrackCache
};
