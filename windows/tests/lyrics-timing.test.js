'use strict';

const assert = require('assert');
const timing = require('../renderer/lyrics-timing');

let checks = 0;
function check(cond, name) { checks++; assert(cond, name); }

// 1) rendered-letter remapping: raw word lengths differ from rendered word lengths
const line = {
  time: 0,
  mainText: 'hello world',
  words: [
    { time: 0, duration: 1, text: 'a' },
    { time: 1, duration: 1, text: 'bbb' }
  ]
};
const p = timing.computeRenderedLineProgress(line, 1.5, 3, 1.0);
check(Math.abs(p - 0.75) < 1e-9, `rendered progress remaps per-word letter counts; got ${p}`);
const raw = timing.computeLineProgress(line, 1.5, 3, 1.0);
check(Math.abs(raw - 0.625) < 1e-9, `raw progress baseline differs; got ${raw}`);

// 2) romanized Japanese: rendered words + raw Japanese words, matching word count
const jp = {
  time: 10,
  mainText: 'kimi ga hitori',
  words: [
    { time: 10, duration: 1, text: '君' },
    { time: 11, duration: 1, text: 'が' },
    { time: 12, duration: 1, text: 'ひとり' }
  ]
};
const jpMid = timing.computeRenderedLineProgress(jp, 12.5, 14, 1.0);
check(jpMid > 0 && jpMid < 1, 'romanized JP rendered progress within bounds');
// rendered word letter lengths kimi=4 ga=2 hitori=6 total=12; at third word 50% => (4+2+3)/12
check(Math.abs(jpMid - (4 + 2 + 3) / 12) < 1e-9, `romanized JP per-word remap; got ${jpMid}`);

// 3) Korean + English don't throw; wordSpeedScale adjusts
const ko = { time: 0, mainText: '안녕 하세요', words: [{ time: 0, duration: 1, text: '안녕' }, { time: 1, duration: 1, text: '하세요' }] };
check(timing.computeRenderedLineProgress(ko, 0.5, 2, 1.0) < timing.computeRenderedLineProgress(ko, 0.5, 2, 2.0), 'Korean + wordSpeedScale');
const en = { time: 0, mainText: 'hello world', words: [{ time: 0, duration: 1, text: 'hello' }, { time: 1, duration: 1, text: 'world' }] };
check(timing.computeRenderedLineProgress(en, 0.5, 2, 1.0) > 0, 'English words');

// 4) findActiveLine + frame + timing offsets
const lines = [
  { time: 1, mainText: 'one', renderedLineProgress: undefined },
  { time: 3, mainText: 'two' }
];
check(timing.findActiveLineIndex(lines, 3.01) === 1, 'findActiveLineIndex');
check(timing.computeFrameState({ lines, duration: 5, isPlaying: true }, 2.9).mainText === 'two', 'playingLead moves into line at boundary - playingLead');
check(timing.computeFrameState({ lines, duration: 5, isPlaying: true, manualOffsetSeconds: 0.5 }, 2.39).mainText === 'two', 'manual offset baseline');
check(timing.computeFrameState({ lines, duration: 5, isPlaying: true, manualOffsetSeconds: 0.5 }, 2.5).mainText === 'two', 'manual offset advances');
check(timing.computeFrameState({ lines, duration: 5, isPlaying: true, manualOffsetSeconds: -0.5 }, 3.0).mainText === 'one', 'negative offset delays');

// 5) break + endTime
const breakLines = [
  { time: 1, endTime: 2, mainText: 'x' },
  { time: 5, mainText: 'y' }
];
check(timing.computeLineProgress(breakLines[0], 1.9, 5) === 1 || timing.computeLineProgress(breakLines[0], 1.9, 5) > 0.9, 'endTime sweep');
check(timing.computeLineProgress(breakLines[0], 4.5, 5) === 1, 'respects line.endTime across breaks');
check(timing.computeFrameState({ lines: [], duration: 1, idleText: 'idle' }, 0).renderedLineProgress === 1, 'idle rendered progress');

// Backing vocal `word`s in raw source must not slow progress for rendered main text.
const backingLine = {
  time: 0,
  mainText: 'hello world',
  backingText: 'say again',
  words: [
    { time: 0, duration: 1, text: 'hello ' },
    { time: 1, duration: 1, text: 'world ' },
    { time: 2, duration: 1, text: '(say ' },
    { time: 3, duration: 1, text: 'again)' }
  ],
  mainWords: [
    { time: 0, duration: 1, text: 'hello ' },
    { time: 1, duration: 1, text: 'world ' }
  ]
};
check(timing.computeFrameState({ lines: [backingLine], duration: 5, isPlaying: true }, 1.89).renderedLineProgress === 1 ||
      timing.computeFrameState({ lines: [backingLine], duration: 5, isPlaying: true }, 1.89).renderedLineProgress > 0.98,
      'backing words excluded from main rendered progress when mainWords supplied');

// M4: independently timed backing vocal progress + shift.
const backingTimed = {
  time: 0,
  mainText: 'hello',
  backingText: 'say again',
  words: [{ time: 0, duration: 2, text: 'hello' }],
  mainWords: [{ time: 0, duration: 2, text: 'hello' }],
  backingWords: [
    { time: 1, duration: 0.5, text: 'say ' },
    { time: 1.5, duration: 0.5, text: 'again' }
  ]
};
const backingProbe = timing.computeBackingLineProgress(backingTimed, 1.01, 4, 1.0, 0);
check(backingProbe > 0 && backingProbe < 1, `independent backing progress inside backing phrase; got ${backingProbe}`);
const backingShift = timing.computeBackingLineProgress(backingTimed, 0.51, 4, 1.0, 0.5);
check(Math.abs(backingShift - backingProbe) < 0.05, `backingOffsetSeconds shifts backing vocal timing; ${backingShift} vs ${backingProbe}`);
check(timing.computeFrameState({ lines: [backingTimed], duration: 4, isPlaying: true }, 1.89).backingRenderedLineProgress === 1, 'backing vocal reaches completion');

// `renderedWords` emitted by main (when Kuroshiro can map raw per kana `w`s)
// takes priority over `mainWords`, `words`, and approximate `renderedParts` scaling.
const renderedWordSample = {
  time: 0,
  mainText: 'mottekita',
  words: [
    { time: 0, duration: .4, text: '持っ' },
    { time: .2, duration: .4, text: 'て' },
    { time: .4, duration: .4, text: 'き' },
    { time: .5, duration: .4, text: 'た' }
  ],
  renderedWords: [{ time: 0, duration: .5, text: 'mottekita' }]
};
check(timing.computeRenderedLineProgress(renderedWordSample, .25, 1, 1.0) > 0 &&
      timing.computeRenderedLineProgress(renderedWordSample, .25, 1, 1.0) < 1, 'renderedWords source used');
check(timing.computeFrameState({ lines: [renderedWordSample], duration: 1, isPlaying: true }, .39).renderedLineProgress === 1, 'renderedWords completion');


 
// Shared five-language regression corpus (SYNC-05), also consumed by Swift and Rust.
const fs = require('fs');
const path = require('path');
const { parseLRC } = require('../engine/parsers');
const { synthesizeWordTimings } = require('../engine/timing');
const corpusPath = path.join(__dirname, '..', '..', 'tests', 'fixtures', 'lyrics-regression.json');
const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
check(corpus.schemaVersion === 1 && corpus.cases.length >= 5, 'shared JP/KO/ZH/ID/EN regression corpus loads');
for (const testCase of corpus.cases) {
  const parsed = parseLRC(testCase.lrc);
  const timed = synthesizeWordTimings(parsed);
  check(parsed.length === testCase.expectedLines.length, `${testCase.id}: parser preserves fixture line count`);
  for (let index = 0; index < testCase.expectedLines.length; index++) {
    const expected = testCase.expectedLines[index];
    const line = timed[index];
    check(line && line.mainText === expected.text, `${testCase.id}: line text preserved`);
    check(line && Math.round(line.time * 1000) === expected.timeMs, `${testCase.id}: timestamp preserved in ms`);
    check(line && Array.isArray(line.words) && line.words.length >= expected.minimumWords,
      `${testCase.id}: expected word count`);
    let previousEnd = line.time;
    const nextStart = index + 1 < timed.length ? timed[index + 1].time : Infinity;
    let valid = true;
    for (const word of line.words) {
      const start = Number(word.time);
      const end = start + Number(word.duration);
      if (!Number.isFinite(start) || !Number.isFinite(end) ||
          start < line.time - 1e-6 || start < previousEnd - 1e-6 ||
          end <= start || end > line.endTime + 1e-6 || end > nextStart + 1e-6) valid = false;
      previousEnd = end;
    }
    check(valid, `${testCase.id}: synthesized words are monotonic, non-overlapping and inside line window`);
  }
}

// A single source word may contain lead text, a parenthetical backing phrase,
// and trailing lead text. The main lane must remain ordered after partitioning.
const { partitionParentheticalBackingWords } = require('../engine/text');
const combined = partitionParentheticalBackingWords([
  { time: 1, duration: 1.2, text: 'lead (echo) tail' }
]);
check(combined.main.map((word) => word.text).join('').trim() === 'lead tail',
  'combined source token preserves both main-text segments');
check(combined.backing.map((word) => word.text).join('').trim() === 'echo',
  'combined source token isolates backing text');
check(combined.main.length === 2 &&
  combined.main[0].time + combined.main[0].duration <= combined.main[1].time + 1e-9,
  'split main-word timings remain non-overlapping');
check(combined.backing.length === 1 &&
  combined.backing[0].time >= 1 &&
  combined.backing[0].time + combined.backing[0].duration <= 2.2 + 1e-9,
  'split backing-word timing stays inside the original word window');

console.log(`All P1 sync timing tests passed (${checks} checks)`);
