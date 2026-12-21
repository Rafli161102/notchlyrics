'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { parseLRC } = require('../engine/parsers');
const { synthesizeWordTimings, buildWeightedWords, weightedUnits } = require('../engine/timing');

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
for (const [language, text] of [
  ['Japanese', '君がひとり'],
  ['Japanese', '夜空を見上げて'],
  ['Korean', '사랑해요'],
  ['Chinese', '月光照亮']
]) {
  const words = buildWeightedWords(text, 0, 3);
  check(words.length >= 3, `${language} text is split into CJK word units: ${text}`);
  check(words.map((word) => word.text).join('') === text, `${language} CJK tokenization preserves text: ${text}`);
  check(words.every((word, index) => index === 0 || word.time >= words[index - 1].time + words[index - 1].duration - 1e-9),
    `${language} CJK timings are monotonic: ${text}`);
}
check(buildWeightedWords('hello world', 0, 2).length === 2, 'Latin words are not split into characters');

const combinedBacking = synthesizeWordTimings([
  {
    time: 0,
    endTime: 2,
    backingTime: 2.2,
    backingEndTime: 3.2,
    mainText: 'Lead line',
    backingText: 'echo line',
    words: [
      { time: 0, duration: 0.4, text: 'Lead ' },
      { time: 0.5, duration: 0.4, text: 'line ' },
      { time: 2.2, duration: 0.4, text: '(echo ' },
      { time: 2.7, duration: 0.4, text: 'line)' }
    ]
  },
  { time: 4, mainText: 'Next line' }
])[0];
check(combinedBacking.mainWords.map((word) => word.text).join('').trim() === 'Lead line',
  'combined source words are partitioned into main words without mainWords');
check(combinedBacking.backingWords.map((word) => word.text).join('').trim() === 'echo line',
  'combined source words are partitioned into backing words');
check(combinedBacking.mainWords.every((word) => word.time >= 0 && word.time + word.duration <= combinedBacking.endTime + 1e-9),
  'partitioned main words remain within the main timing window');
check(combinedBacking.backingWords.every((word) => word.time >= combinedBacking.backingTime &&
  word.time + word.duration <= combinedBacking.backingEndTime + 1e-9),
  'partitioned backing words remain within the backing timing window');

const corpusPath = path.join(__dirname, '..', '..', 'tests', 'fixtures', 'lyrics-regression.json');
const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
check(corpus.schemaVersion === 1 && corpus.cases.length >= 5, 'shared lyric regression corpus is available');
for (const testCase of corpus.cases) {
  const parsed = parseLRC(testCase.lrc);
  const timed = synthesizeWordTimings(parsed);
  check(parsed.length === testCase.expectedLines.length, `${testCase.id} parser line count`);
  for (let index = 0; index < testCase.expectedLines.length; index++) {
    const expected = testCase.expectedLines[index];
    const actual = timed[index];
    check(actual && Math.round(actual.time * 1000) === expected.timeMs && actual.mainText === expected.text,
      `${testCase.id} preserves line text and millisecond start`);
    check(actual && actual.words.length >= expected.minimumWords,
      `${testCase.id} meets expected synthesized word count`);
    if (actual) {
      const nextLineTime = timed[index + 1] ? timed[index + 1].time : Infinity;
      let previousEnd = actual.time;
      for (const word of actual.words) {
        check(word.time >= previousEnd - 1e-9, `${testCase.id} word timing is monotonic`);
        check(word.time + word.duration <= actual.endTime + 1e-9,
          `${testCase.id} word stays within line end`);
        check(word.time + word.duration <= nextLineTime + 1e-9,
          `${testCase.id} word does not cross the next line`);
        previousEnd = word.time + word.duration;
      }
    }
  }
}

// 10) Running twice is stable: existing words are kept.
const twice = synthesizeWordTimings(plain);
check(twice[0].words.length === plain[0].words.length, 'second pass keeps generated words');

console.log(`Word timing synthesis tests passed (${checks} checks)`);
