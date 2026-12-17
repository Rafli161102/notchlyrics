'use strict';

// Text/JSON fetch helpers with charset detection and timeout.

function decodeTextBuffer(buf, contentType = '') {
  const ct = String(contentType || '').toLowerCase();
  const hinted = ct.match(/charset=([^\s;]+)/i);
  if (hinted) {
    try { return new TextDecoder(hinted[1].trim().replace(/^["']|["']$/g, '')).decode(buf); } catch (_) {}
  }
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (!utf8.includes('\uFFFD')) return utf8;
  for (const enc of ['gb18030', 'shift_jis', 'euc-kr', 'big5']) {
    try {
      const decoded = new TextDecoder(enc).decode(buf);
      if (!decoded.includes('\uFFFD')) return decoded;
    } catch (_) {}
  }
  return utf8;
}

async function fetchText(url, timeoutMs = 2800, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return decodeTextBuffer(buf, res.headers.get('content-type') || '');
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, timeoutMs = 2800, headers = {}) {
  const txt = await fetchText(url, timeoutMs, headers);
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch (_) {
    return null;
  }
}

module.exports = {
  decodeTextBuffer,
  fetchText,
  fetchJson
};
