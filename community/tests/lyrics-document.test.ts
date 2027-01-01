import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  documentHasWordTimings,
  validateLyricsDocument,
  type LyricsDocumentV1
} from '../src/lib/lyrics-document';

type RegressionCorpus = {
  schemaVersion: number;
  cases: Array<{
    id: string;
    language: string;
    expectedLines: Array<{ timeMs: number; text: string; minimumWords: number }>;
  }>;
};

function validDoc(): LyricsDocumentV1 {
  return {
    schemaVersion: 1,
    language: 'ja',
    lines: [
      {
        timeMs: 10000,
        endTimeMs: 14000,
        text: '君がひとり',
        romaji: 'kimi ga hitori',
        words: [
          { text: '君', timeMs: 10000, durationMs: 500 },
          { text: 'が', timeMs: 10500, durationMs: 300 },
          { text: 'ひとり', timeMs: 11000, durationMs: 1200 }
        ],
        mainWords: [
          { text: '君', timeMs: 10000, durationMs: 500 },
          { text: 'が', timeMs: 10500, durationMs: 300 },
          { text: 'ひとり', timeMs: 11000, durationMs: 1200 }
        ]
      },
      {
        timeMs: 20000,
        endTimeMs: 24000,
        text: '夜の街',
        romaji: 'yoru no machi',
        backingText: 'echo',
        backingTimeMs: 21000,
        backingEndTimeMs: 23000,
        backingIsSuffix: true,
        backingWords: [{ text: 'echo', timeMs: 21000, durationMs: 1000 }]
      }
    ]
  };
}

describe('validateLyricsDocument', () => {
  it('accepts a valid canonical document', () => {
    expect(validateLyricsDocument(validDoc(), { trackDurationMs: 210000 })).toEqual({ ok: true });
    expect(documentHasWordTimings(validDoc())).toBe(true);
  });

  it('detects line-level-only documents', () => {
    const doc = validDoc();
    delete doc.lines[0].words;
    delete doc.lines[0].mainWords;
    delete doc.lines[1].backingWords;
    expect(documentHasWordTimings(doc)).toBe(false);
    expect(validateLyricsDocument(doc, { trackDurationMs: 210000 })).toEqual({ ok: true });
  });

  it('accepts the shared multilingual fixture through the TypeScript validator', () => {
    const fixtureUrl = new URL('../../tests/fixtures/lyrics-regression.json', import.meta.url);
    const corpus = JSON.parse(readFileSync(fixtureUrl, 'utf8')) as RegressionCorpus;

    expect(corpus.schemaVersion).toBe(1);
    expect(corpus.cases).toHaveLength(5);

    for (const testCase of corpus.cases) {
      const doc: LyricsDocumentV1 = {
        schemaVersion: 1,
        language: testCase.language,
        lines: testCase.expectedLines.map(({ timeMs, text }) => ({ timeMs, text }))
      };

      expect(validateLyricsDocument(doc)).toEqual({ ok: true });
      expect(doc.lines.map((line) => line.timeMs)).toEqual(
        testCase.expectedLines.map((line) => line.timeMs)
      );
      expect(doc.lines.map((line) => line.text)).toEqual(
        testCase.expectedLines.map((line) => line.text)
      );

      const fractionalTimestamp: LyricsDocumentV1 = {
        ...doc,
        lines: doc.lines.map((line, index) =>
          index === 0 ? { ...line, timeMs: line.timeMs + 0.5 } : line
        )
      };
      expect(validateLyricsDocument(fractionalTimestamp).ok).toBe(false);
    }
  });

  const invalidCases: Array<[string, (doc: any) => void]> = [
    ['unknown top-level field', (doc) => { doc.extra = true; }],
    ['wrong schemaVersion', (doc) => { doc.schemaVersion = 2; }],
    ['invalid language tag', (doc) => { doc.language = 'id_ID'; }],
    ['equal line times', (doc) => { doc.lines[1].timeMs = 10000; }],
    ['decreasing line times', (doc) => { doc.lines[1].timeMs = 9000; }],
    ['unknown line field', (doc) => { doc.lines[0].extra = 1; }],
    ['unknown word field', (doc) => { doc.lines[0].words[0].confidence = 0.9; }],
    ['missing required timeMs', (doc) => { delete doc.lines[1].timeMs; }],
    ['non-integer timeMs', (doc) => { doc.lines[0].timeMs = 10000.5; }],
    ['line text with newline', (doc) => { doc.lines[0].text = 'two\nlines'; }],
    ['line text with control character', (doc) => { doc.lines[0].text = 'bad\u0001'; }],
    ['endTimeMs equal to timeMs', (doc) => { doc.lines[0].endTimeMs = 10000; }],
    ['endTimeMs beyond track duration + 5000', (doc) => { doc.lines[1].endTimeMs = 215001; }],
    ['word duration below 50 ms', (doc) => { doc.lines[0].words[0].durationMs = 49; }],
    ['overlapping words', (doc) => { doc.lines[0].words[1].timeMs = 10400; }],
    ['word before line start', (doc) => { doc.lines[0].words[0].timeMs = 9999; }],
    ['word beyond line end + 5000', (doc) => { doc.lines[0].words[2].durationMs = 9000; }],
    ['empty word text', (doc) => { doc.lines[0].words[0].text = ' '; }],
    ['backingText newline', (doc) => { doc.lines[1].backingText = 'a\nb'; }],
    ['backingTimeMs before line start', (doc) => { doc.lines[1].backingTimeMs = 19999; }],
    ['backingTimeMs after next line', (doc) => { doc.lines[0].backingTimeMs = 20001; }],
    ['backingEndTimeMs before backingTimeMs', (doc) => { doc.lines[1].backingEndTimeMs = 20500; }],
    ['non-boolean backingIsSuffix', (doc) => { doc.lines[1].backingIsSuffix = 'yes'; }],
    ['words not an array', (doc) => { doc.lines[0].words = {}; }]
  ];

  for (const [name, mutate] of invalidCases) {
    it(`rejects ${name}`, () => {
      const doc = validDoc() as any;
      mutate(doc);
      const result = validateLyricsDocument(doc, { trackDurationMs: 210000 });
      expect(result.ok).toBe(false);
    });
  }

  it('accepts boundary values and empty lines', () => {
    const atLimit = validDoc();
    atLimit.lines[1].endTimeMs = 215000;
    expect(validateLyricsDocument(atLimit, { trackDurationMs: 210000 }).ok).toBe(true);
    const touching = validDoc();
    touching.lines[0].words![1].timeMs = 10500;
    expect(validateLyricsDocument(touching, { trackDurationMs: 210000 }).ok).toBe(true);
    const noDuration = validDoc();
    noDuration.lines[1].endTimeMs = 500000;
    expect(validateLyricsDocument(noDuration, { trackDurationMs: 0 }).ok).toBe(true);
    expect(validateLyricsDocument({ ...validDoc(), lines: [] }, { trackDurationMs: 210000 }).ok).toBe(true);
  });

  it('rejects documents over 1000 lines or 512 KB', () => {
    const tooMany = {
      schemaVersion: 1,
      language: 'en',
      lines: Array.from({ length: 1001 }, (_, index) => ({ timeMs: index * 1000, text: '' }))
    };
    expect(validateLyricsDocument(tooMany).ok).toBe(false);
    const huge = {
      schemaVersion: 1,
      language: 'en',
      lines: [{ timeMs: 0, text: 'a'.repeat(600 * 1024) }]
    };
    expect(validateLyricsDocument(huge).ok).toBe(false);
  });
});
