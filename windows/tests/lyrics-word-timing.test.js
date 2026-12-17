'use strict';

const assert = require('assert');
const { synthesizeWordTimings, weightedUnits } = require('../engine/timing');

let checks = 0;
function check(cond, name) { checks++; assert(cond, name); }

// 1) Plain line-level LRC text gets per-word timings inside the line window.
const plain = synthesizeWordTimings([
  { time: 0, mainText: 'hello world' },
  { time: 4, mainText: 'second line here' },
  { time: 9, mainText: 'third line' }
]);
check(plain.every((l) => Array.isArray(l.words) && l.words.length > 0), 'every plain line gets words');
check(plain[0].words[0].time === 0, 'first word starts at the line time');
for (let li = 0; li < plain.length; li++) {
  const l = plain[li];
  let prevEnd = -Infinity;
  for (const w of l.words) {
    check(w.time >= prevEnd - 1e-9, `line ${li} words are monotonic and non-overlapping`);
    check(w.duration >= 0.08 - 1e-9, `line ${li} words have a minimum duration`);
    prevEnd = w.time + w.duration;
  }
  check(prevEnd <= l.endTime + 1e-9, `line ${li} words stay within endTime`);
  check(l.endTime <= (plain[li + 1] ? plain[li + 1].time : 13.5) + 1e-9, `line ${li} endTime does not pass the next line`);
}

// 2) Text is preserved word by word.
const joined = plain[1].words.map((w) => w.text).join('').replace(/\s+/g, ' ').trim();
check(joined === 'second line here', `word text preserved; got "${joined}"`);

// 3) Existing word timings from word-level sources are kept untouched.
const existing = [{ time: 1, duration: 0.5, text: 'keep ' }, { time: 2, duration: 0.7, text: 'me' }];
const kept = synthesizeWordTimings([{ time: 1, mainText: 'keep me', words: existing }]);
check(kept[0].words === existing, 'existing words are preserved by identity');

// 4) Long instrumental gap leaves a breath margin before the next line.
const breath = synthesizeWordTimings([
  { time: 0, mainText: 'short line' },
  { time: 12, mainText: 'after the solo' }
]);
const lastEnd = breath[0].words[breath[0].words.length - 1];
check(lastEnd.time + lastEnd.duration < 12 - 0.5, 'breath margin before a long gap');

// 5) Punctuation reserves a real pause between words.
const punctuated = synthesizeWordTimings([{ time: 0, mainText: 'hello, world again' }]);
const w0 = punctuated[0].words[0];
const w1 = punctuated[0].words[1];
check(w1.time - (w0.time + w0.duration) > 0.01, 'comma inserts a pause slot');

// 6) Backing vocals get an independent window: suffix echoes start later,
//    unison backing locks to the lead onset, and both finish before next line.
const backing = synthesizeWordTimings([
  { time: 0, mainText: 'lead line', backingText: 'echo', backingIsSuffix: true },
  { time: 6, mainText: 'lead line', backingText: 'unison' }
]);
check(backing[0].backingTime > 0, 'suffix backing starts after the lead onset');
check(backing[0].backingEndTime <= 6, 'suffix backing ends before the next line');
check(Array.isArray(backing[0].backingWords) && backing[0].backingWords.length > 0, 'suffix backing gets words');
check(backing[1].backingTime === 6 || backing[1].backingTime === 0, 'unison backing locks to the lead onset');

// 7) Explicit endTime (instrumental break) is respected.
const withBreak = synthesizeWordTimings([
  { time: 20, endTime: 22, mainText: 'line before break' },
  { time: 40, mainText: 'after break' }
]);
check(withBreak[0].endTime <= 22.0001, 'explicit endTime is not extended');

// 8) Empty input and single line are safe.
check(synthesizeWordTimings([]).length === 0, 'empty input');
const single = synthesizeWordTimings([{ time: 5, mainText: 'only line' }]);
check(single[0].words.length > 0 && single[0].words[0].time === 5, 'single line uses the default tail window');

// 9) CJK characters weigh more than latin ones (syllable-ish cost).
check(weightedUnits('ああ') > weightedUnits('aa'), 'CJK weighs more than latin');

// 10) Running twice is stable: existing words are kept.
const twice = synthesizeWordTimings(plain);
check(twice[0].words.length === plain[0].words.length, 'second pass keeps generated words');

console.log(`Word timing synthesis tests passed (${checks} checks)`);
