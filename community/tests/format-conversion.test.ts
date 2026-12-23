import { describe, expect, it } from 'vitest';
import {
  exportDocumentToJson,
  exportDocumentToLrc,
  exportDocumentToYrc,
  parseLrcToDocument,
  parseYrcToDocument
} from '../src/lib/format-conversion';
import { validateLyricsDocument, type LyricsDocumentV1 } from '../src/lib/lyrics-document';

const LRC_SAMPLE = `[ar:NotchLyrics Demo]
[ti:君がひとり]
[offset:0]
[00:10.00]君がひとり
[00:14.50]夜の街
[00:20.00]
[00:24.50]また会おう
`;

const ENHANCED_LRC_SAMPLE = `[00:10.00]<00:10.00>君<00:10.50>が<00:11.00>ひとり
[00:14.50]夜の街
`;

const YRC_SAMPLE = `{ "t": 0, "v": 1 }
[10000,4000](10000,500,0)君(10500,300,0)が(11000,1200,0)ひとり
[14500,3000](14500,600,0)夜の(15100,500,0)街
`;

describe('LRC / Enhanced LRC conversion', () => {
  it('parses plain LRC with metadata, instrumental line and next-line end times', () => {
    const result = parseLrcToDocument(LRC_SAMPLE, { language: 'ja', trackDurationMs: 30000 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const doc = result.document;
    expect(validateLyricsDocument(doc, { trackDurationMs: 30000 })).toEqual({ ok: true });
    expect(doc.schemaVersion).toBe(1);
    expect(doc.language).toBe('ja');
    expect(doc.lines.map((line) => line.timeMs)).toEqual([10000, 14500, 20000, 24500]);
    expect(doc.lines[0]).toMatchObject({ text: '君がひとり', endTimeMs: 14500 });
    expect(doc.lines[2]).toMatchObject({ text: '', endTimeMs: 24500 });
    expect(doc.lines[3].endTimeMs).toBe(30000);
  });

  it('applies the LRC offset tag', () => {
    const result = parseLrcToDocument('[offset:500]\n[00:01.00]hello\n[00:02.00]world\n', {
      language: 'en',
      trackDurationMs: 5000
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.lines.map((line) => line.timeMs)).toEqual([1500, 2500]);
  });

  it('parses Enhanced LRC word timing and roundtrips through LRC export', () => {
    const parsed = parseLrcToDocument(ENHANCED_LRC_SAMPLE, {
      language: 'ja',
      trackDurationMs: 20000
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const first = parsed.document.lines[0];
    expect(first.text).toBe('君がひとり');
    expect(first.words).toEqual([
      { text: '君', timeMs: 10000, durationMs: 500 },
      { text: 'が', timeMs: 10500, durationMs: 500 },
      { text: 'ひとり', timeMs: 11000, durationMs: 3500 }
    ]);
    expect(first.mainWords).toEqual(first.words);

    const exported = exportDocumentToLrc(parsed.document);
    const reparsed = parseLrcToDocument(exported, { language: 'ja', trackDurationMs: 20000 });
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    expect(reparsed.document.lines.map((line) => line.text)).toEqual(['君がひとり', '夜の街']);
    expect(reparsed.document.lines[0].words?.[0]).toMatchObject({ text: '君', timeMs: 10000 });
    expect(reparsed.document.lines[1].text).toBe('夜の街');
  });

  it('deduplicates equal timestamps and skips credit lines', () => {
    const result = parseLrcToDocument(
      '[00:01.00]作词: Someone\n[00:05.00]first\n[00:05.00]duplicate\n[00:08.00]second\n',
      { language: 'en', trackDurationMs: 10000 }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.lines.map((line) => line.text)).toEqual(['first', 'second']);
  });

  it('roundtrips exported plain LRC and JSON', () => {
    const doc: LyricsDocumentV1 = {
      schemaVersion: 1,
      language: 'en',
      lines: [
        { timeMs: 1000, endTimeMs: 3000, text: 'hello world' },
        { timeMs: 3000, endTimeMs: 5000, text: '' },
        { timeMs: 5000, endTimeMs: 7000, text: 'goodbye' }
      ]
    };
    const reparsed = parseLrcToDocument(exportDocumentToLrc(doc), {
      language: 'en',
      trackDurationMs: 7000
    });
    expect(reparsed).toEqual({ ok: true, document: doc });
    expect(JSON.parse(exportDocumentToJson(doc))).toEqual(doc);
  });

  it('rejects empty input, control characters and lines beyond track duration', () => {
    expect(parseLrcToDocument('', { language: 'en' }).ok).toBe(false);
    expect(parseLrcToDocument('no timestamps here', { language: 'en' }).ok).toBe(false);
    const control = parseLrcToDocument('[00:01.00]bad\u0001text\n', { language: 'en' });
    expect(control.ok).toBe(false);
    const tooLate = parseLrcToDocument('[00:20.00]late\n', {
      language: 'en',
      trackDurationMs: 10000
    });
    expect(tooLate.ok).toBe(false);
  });
});

describe('YRC conversion', () => {
  it('parses YRC word timing and merges into main words', () => {
    const result = parseYrcToDocument(YRC_SAMPLE, { language: 'ja', trackDurationMs: 21000 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const doc = result.document;
    expect(validateLyricsDocument(doc, { trackDurationMs: 21000 })).toEqual({ ok: true });
    expect(doc.lines).toHaveLength(2);
    expect(doc.lines[0]).toMatchObject({
      timeMs: 10000,
      endTimeMs: 14000,
      text: '君がひとり'
    });
    expect(doc.lines[0].words).toEqual([
      { text: '君', timeMs: 10000, durationMs: 500 },
      { text: 'が', timeMs: 10500, durationMs: 300 },
      { text: 'ひとり', timeMs: 11000, durationMs: 1200 }
    ]);
    expect(doc.lines[0].mainWords).toEqual(doc.lines[0].words);
  });

  it('roundtrips YRC export for word-level documents', () => {
    const parsed = parseYrcToDocument(YRC_SAMPLE, { language: 'ja', trackDurationMs: 21000 });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const exported = exportDocumentToYrc(parsed.document);
    const reparsed = parseYrcToDocument(exported, { language: 'ja', trackDurationMs: 21000 });
    expect(reparsed).toEqual(parsed);
  });

  it('exports line-level documents as single-segment YRC lines', () => {
    const doc: LyricsDocumentV1 = {
      schemaVersion: 1,
      language: 'en',
      lines: [{ timeMs: 1000, endTimeMs: 2500, text: 'hello' }]
    };
    const exported = exportDocumentToYrc(doc);
    expect(exported).toBe('[1000,1500](1000,1500,0)hello\n');
    const reparsed = parseYrcToDocument(exported, { language: 'en', trackDurationMs: 5000 });
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    expect(reparsed.document.lines[0]).toMatchObject({
      timeMs: 1000,
      endTimeMs: 2500,
      text: 'hello'
    });
  });

  it('rejects empty, credit-only and control-character YRC input', () => {
    expect(parseYrcToDocument('', { language: 'ja' }).ok).toBe(false);
    expect(parseYrcToDocument('[1000,2000](1000,500,0)作词: me\n', { language: 'ja' }).ok).toBe(false);
    expect(parseYrcToDocument('[1000,2000](1000,500,0)bad\u0002\n', { language: 'ja' }).ok).toBe(false);
  });
});
