'use strict';

// Japanese romanization (kuroshiro + kuromoji) with graceful fallback.
// Other languages stay on the dependency-free romanizer in lyrics-engine.

function createRomanizer({ logEvent, hasJapanese, formatRomajiSpacing, romanizeText }) {
  let kuroshiro = null;
  let kuroshiroReady = false;
  let kuroshiroLoading = null;
  const romajiCache = new Map();

  function initKuroshiro() {
    if (kuroshiroLoading) return kuroshiroLoading;
    kuroshiroLoading = (async () => {
      try {
        const Kuroshiro = require('kuroshiro');
        const Analyzer = require('kuroshiro-analyzer-kuromoji');
        const engine = new Kuroshiro();
        await engine.init(new Analyzer());
        kuroshiro = engine;
        kuroshiroReady = true;
        logEvent('kuroshiro:ready');
      } catch (err) {
        kuroshiroReady = false;
        logEvent('kuroshiro:failed', { message: String(err && err.message) });
      }
    })();
    return kuroshiroLoading;
  }

  function hasHangul(text) {
    return /[\uAC00-\uD7A3]/.test(String(text || ''));
  }

  function isKuroshiroReady() {
    return Boolean(kuroshiroReady && kuroshiro);
  }

  function convertWithKuroshiro(raw) {
    if (!kuroshiroReady || !kuroshiro) return Promise.reject(new Error('kuroshiro not ready'));
    return kuroshiro.convert(raw, { to: 'romaji', mode: 'spaced', romajiSystem: 'hepburn' });
  }

  async function romanizeJapaneseSmart(text) {
    const raw = String(text || '').trim();
    if (!raw) return raw;
    if (!hasJapanese(raw) && !hasHangul(raw)) return formatRomajiSpacing(raw);
    if (!hasJapanese(raw) && hasHangul(raw)) {
      return formatRomajiSpacing(romanizeText(raw));
    }
    const cached = romajiCache.get(raw);
    if (cached) return cached;
    if (!kuroshiroReady) await initKuroshiro();
    if (kuroshiroReady && kuroshiro) {
      try {
        const out = await kuroshiro.convert(raw, { to: 'romaji', mode: 'spaced', romajiSystem: 'hepburn' });
        const cleaned = formatRomajiSpacing(String(out || '').replace(/\s{2,}/g, ' ').trim());
        if (cleaned) {
          romajiCache.set(raw, cleaned);
          return cleaned;
        }
      } catch (_) {}
    }
    return formatRomajiSpacing(romanizeText(raw));
  }

  return { initKuroshiro, hasHangul, isKuroshiroReady, convertWithKuroshiro, romanizeJapaneseSmart };
}

module.exports = { createRomanizer };
