'use strict';

const assert = require('assert');
const {
  SCHEMA_VERSION,
  MAX_DOCUMENT_BYTES,
  MAX_LINES,
  toMs,
  toSeconds,
  validateLyricPayload,
  linesToDocument,
  documentToLines,
  linesToLrc,
  linesToEnhancedLrc
} = require('../engine/validator');

function run() {
  // Explicit unit conversions
  assert.strictEqual(toMs(1.2345), 1235);
  assert.strictEqual(toSeconds(1234), 1.234);
  assert.strictEqual(toMs(NaN), null);
  assert.strictEqual(toSeconds(Infinity), null);

  // Roundtrip seconds -> LyricsDocument (ms) -> seconds
  const sampleLines = [
    {
      time: 1.0,
      endTime: 3.5,
      mainText: 'Hello world',
      words: [
        { text: 'Hello', start: 1.0, duration: 0.5 },
        { text: 'world', start: 1.6, duration: 0.7 }
      ]
    },
    {
      time: 4.0,
      mainText: 'Second line'
    }
  ];

  const doc = linesToDocument(sampleLines, { language: 'en-US' });
  assert.strictEqual(doc.schemaVersion, SCHEMA_VERSION);
  assert.strictEqual(doc.language, 'en-US');
  assert.strictEqual(doc.lines[0].startMs, 1000);
  assert.strictEqual(doc.lines[0].endMs, 3500);
  assert.strictEqual(doc.lines[0].words[1].startMs, 1600);
  assert.strictEqual(doc.lines[0].words[1].endMs, 2300);

  const valid = validateLyricPayload(doc);
  assert.strictEqual(valid.ok, true);

  const roundtripped = documentToLines(doc);
  assert.strictEqual(roundtripped.length, 2);
  assert.strictEqual(roundtripped[0].time, 1.0);
  assert.strictEqual(roundtripped[0].endTime, 3.5);
  assert.strictEqual(roundtripped[0].words[0].text, 'Hello');
  assert.strictEqual(roundtripped[0].words[0].duration, 0.5);
  assert.strictEqual(roundtripped[1].mainText, 'Second line');

  // LRC / Enhanced LRC conversion
  const lrc = linesToLrc(sampleLines, { title: 'Test', artist: 'Artist' });
  assert.ok(lrc.includes('[ti:Test]'));
  assert.ok(lrc.includes('[ar:Artist]'));
  assert.ok(lrc.includes('[00:01.00]Hello world'));

  const elrc = linesToEnhancedLrc(sampleLines);
  assert.ok(elrc.includes('[00:01.00]<00:01.00>Hello <00:01.60>world'));
  assert.ok(elrc.includes('[00:04.00]Second line'));

  // Invalid inputs
  assert.strictEqual(validateLyricPayload(null).ok, false);
  assert.strictEqual(validateLyricPayload({ schemaVersion: 2, language: 'en', lines: [] }).ok, false);
  assert.strictEqual(validateLyricPayload({ schemaVersion: 1, language: '1234', lines: [] }).ok, false);

  // Non-monotonic lines rejected
  const nonMono = validateLyricPayload({
    schemaVersion: 1,
    language: 'en',
    lines: [
      { startMs: 2000, text: 'Later' },
      { startMs: 1000, text: 'Earlier' }
    ]
  });
  assert.strictEqual(nonMono.ok, false);
  assert.ok(nonMono.errors.some((e) => e.code === 'NON_MONOTONIC_LINE_START'));

  // Overlapping words rejected
  const overlap = validateLyricPayload({
    schemaVersion: 1,
    language: 'en',
    lines: [
      {
        startMs: 1000,
        text: 'a b',
        words: [
          { text: 'a', startMs: 1000, endMs: 1500 },
          { text: 'b', startMs: 1400, endMs: 1800 }
        ]
      }
    ]
  });
  assert.strictEqual(overlap.ok, false);
  assert.ok(overlap.errors.some((e) => e.code === 'OVERLAPPING_WORDS'));

  // Payload bounds (> 512 KB and > MAX_LINES)
  const hugeLines = [];
  for (let i = 0; i < MAX_LINES + 1; i += 1) {
    hugeLines.push({ startMs: i * 100, text: 'x' });
  }
  const tooMany = validateLyricPayload({ schemaVersion: 1, language: 'en', lines: hugeLines });
  assert.strictEqual(tooMany.ok, false);
  assert.ok(tooMany.errors.some((e) => e.code === 'TOO_MANY_LINES'));

  const bigDoc = validateLyricPayload({
    schemaVersion: 1,
    language: 'en',
    lines: [{ startMs: 0, text: 'a'.repeat(MAX_DOCUMENT_BYTES + 10) }]
  });
  assert.strictEqual(bigDoc.ok, false);
  assert.ok(bigDoc.errors.some((e) => e.code === 'PAYLOAD_TOO_LARGE'));

  console.log('validator.test.js: all assertions passed');
}

run();
