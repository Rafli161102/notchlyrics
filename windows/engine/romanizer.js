'use strict';

// Script romanizers (Korean Hangul RR, Japanese kana fallback). Kanji is
// handled by Kuroshiro in Electron; this is the dependency-free fallback.

function containsHangul(text) {
  return /[\uAC00-\uD7A3]/.test(String(text || ''));
}

function romanizeKoreanHangul(text) {
  const initials = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
  const medials = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
  const finals = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'b', 'l', 't', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];
  const liaisonCoda = ['', 'g', 'kk', 'ks', 'n', 'nj', 'n', 'd', 'r', 'lg', 'lm', 'lb', 'ls', 'lt', 'lp', 'r', 'm', 'b', 'bs', 's', 'ss', 'ng', 'j', 'ch', 'k', 't', 'p', ''];

  const chars = Array.from(String(text || ''));
  let out = '';
  let prevFinal = 0;

  for (let i = 0; i < chars.length; i++) {
    const code = chars[i].codePointAt(0);
    if (code >= 0xAC00 && code <= 0xD7A3) {
      const sIdx = code - 0xAC00;
      const lIdx = Math.floor(sIdx / 588);
      const vIdx = Math.floor((sIdx % 588) / 28);
      const fIdx = sIdx % 28;

      let onset = initials[lIdx];
      if (lIdx === 5 && prevFinal === 8) onset = 'l';

      let finalStr = finals[fIdx];
      if (fIdx > 0 && fIdx !== 21 && i + 1 < chars.length) {
        const nextCode = chars[i + 1].codePointAt(0);
        if (nextCode >= 0xAC00 && nextCode <= 0xD7A3) {
          const nextL = Math.floor((nextCode - 0xAC00) / 588);
          if (nextL === 11) {
            finalStr = (fIdx === 17 && (lIdx === 9 || lIdx === 10 || lIdx === 12)) ? 'p' : liaisonCoda[fIdx];
          } else if (nextL === 18 && (fIdx === 1 || fIdx === 7 || fIdx === 12 || fIdx === 17)) {
            finalStr = liaisonCoda[fIdx];
          }
        }
      }

      out += onset + medials[vIdx] + finalStr;
      prevFinal = fIdx;
    } else {
      prevFinal = 0;
      out += chars[i];
    }
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

function containsKana(s) {
  return /[\u3040-\u30FF\u31F0-\u31FF\uFF66-\uFF9D]/.test(String(s || ''));
}

function romanizeJapaneseKana(text) {
  const src = String(text || '');
  if (!src) return src;
  const base = {
    'あ':'a','い':'i','う':'u','え':'e','お':'o',
    'か':'ka','き':'ki','く':'ku','け':'ke','こ':'ko',
    'が':'ga','ぎ':'gi','ぐ':'gu','げ':'ge','ご':'go',
    'さ':'sa','し':'shi','す':'su','せ':'se','そ':'so',
    'ざ':'za','じ':'ji','ず':'zu','ぜ':'ze','ぞ':'zo',
    'た':'ta','ち':'chi','つ':'tsu','て':'te','と':'to',
    'だ':'da','ぢ':'ji','づ':'zu','で':'de','ど':'do',
    'な':'na','に':'ni','ぬ':'nu','ね':'ne','の':'no',
    'は':'ha','ひ':'hi','ふ':'fu','へ':'he','ほ':'ho',
    'ば':'ba','び':'bi','ぶ':'bu','べ':'be','ぼ':'bo',
    'ぱ':'pa','ぴ':'pi','ぷ':'pu','ぺ':'pe','ぽ':'po',
    'ま':'ma','み':'mi','む':'mu','め':'me','も':'mo',
    'や':'ya','ゆ':'yu','よ':'yo',
    'ら':'ra','り':'ri','る':'ru','れ':'re','ろ':'ro',
    'わ':'wa','ゐ':'wi','ゑ':'we','を':'o',
    'ん':'n',
    'ぁ':'a','ぃ':'i','ぅ':'u','ぇ':'e','ぉ':'o','ゃ':'ya','ゅ':'yu','ょ':'yo','ゎ':'wa','っ':'',
    'ゔ':'vu','ー':''
  };
  const digraphs = {
    'きゃ':'kya','きゅ':'kyu','きょ':'kyo',
    'ぎゃ':'gya','ぎゅ':'gyu','ぎょ':'gyo',
    'しゃ':'sha','しゅ':'shu','しょ':'sho',
    'じゃ':'ja','じゅ':'ju','じょ':'jo',
    'ちゃ':'cha','ちゅ':'chu','ちょ':'cho',
    'ぢゃ':'ja','ぢゅ':'ju','ぢょ':'jo',
    'にゃ':'nya','にゅ':'nyu','にょ':'nyo',
    'ひゃ':'hya','ひゅ':'hyu','ひょ':'hyo',
    'びゃ':'bya','びゅ':'byu','びょ':'byo',
    'ぴゃ':'pya','ぴゅ':'pyu','ぴょ':'pyo',
    'みゃ':'mya','みゅ':'myu','みょ':'myo',
    'りゃ':'rya','りゅ':'ryu','りょ':'ryo',
    'ゔぁ':'va','ゔぃ':'vi','ゔぇ':'ve','ゔぉ':'vo','ゔゅ':'vyu',
    'てぃ':'ti','でぃ':'di','とぅ':'tu','どぅ':'du','ふぁ':'fa','ふぃ':'fi','ふぇ':'fe','ふぉ':'fo'
  };
  const toHira = (ch) => {
    const code = ch.codePointAt(0);
    // Katakana -> Hiragana
    if (code >= 0x30A1 && code <= 0x30F6) return String.fromCodePoint(code - 0x60);
    if (code === 0x30FD) return 'ヽ';
    if (code === 0x30FE) return 'ヾ';
    if (code === 0x30FC) return 'ー';
    return ch;
  };
  const chars = Array.from(src);
  let out = '';
  let lastVowel = '';
  const vowelOf = (romaji) => {
    const m = String(romaji || '').match(/[aeiou](?!.*[aeiou])/i);
    return m ? m[0].toLowerCase() : '';
  };
  for (let i = 0; i < chars.length; i++) {
    const raw = chars[i];
    const ch = toHira(raw);
    const next = i + 1 < chars.length ? toHira(chars[i + 1]) : '';
    const next2 = i + 2 < chars.length ? toHira(chars[i + 2]) : '';

    // long vowel mark
    if (ch === 'ー') {
      if (lastVowel) out += lastVowel;
      continue;
    }

    // sokuon
    if (ch === 'っ') {
      const combo = digraphs[next + next2];
      const nxt = combo || base[next] || '';
      const first = nxt.match(/^[a-z]/i) ? nxt[0] : '';
      if (first && first !== 'n') out += first;
      continue;
    }

    // syllabic n
    if (ch === 'ん') {
      // before vowel or y, use n'
      const nxt = digraphs[next + next2] || base[next] || '';
      if (nxt && /^[aiueoy]/i.test(nxt)) out += "n'";
      else out += 'n';
      lastVowel = '';
      continue;
    }

    // digraph
    const dkey = ch + next;
    if (digraphs[dkey]) {
      const rom = digraphs[dkey];
      out += rom;
      lastVowel = vowelOf(rom);
      i += 1;
      continue;
    }

    if (base[ch] !== undefined) {
      const rom = base[ch];
      out += rom;
      const v = vowelOf(rom);
      if (v) lastVowel = v;
      continue;
    }

    // non-kana char (kanji, latin, punctuation, spaces)
    out += raw;
    // reset long-vowel carry on hard separators
    if (/\s/.test(raw)) lastVowel = '';
  }
  // tidy spaces
  return out.replace(/\s{2,}/g, ' ').trim();
}

function romanizeText(text) {
  const s = String(text || '').trim();
  if (!s) return s;
  if (containsHangul(s)) return romanizeKoreanHangul(s);
  if (containsKana(s)) return romanizeJapaneseKana(s);
  return s;
}

module.exports = {
  romanizeKoreanHangul,
  romanizeText
};
