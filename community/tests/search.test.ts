import { describe, expect, it } from 'vitest';
import {
  decodeSearchCursor,
  encodeSearchCursor,
  handleTracksSearchResult,
  parseSearchParams,
  searchPublishedRecords,
  type SearchParams
} from '../src/lib/search';
import {
  makeRecordA,
  makeRecordB,
  makeRecordC,
  makeRepository,
  UUID_A,
  UUID_B,
  UUID_C
} from './support';

const records = [makeRecordA(), makeRecordB(), makeRecordC()];

function params(overrides: Partial<SearchParams> = {}): SearchParams {
  return {
    q: '',
    title: '',
    artist: '',
    durationMs: null,
    language: null,
    hasWordTimings: null,
    limit: 20,
    cursor: null,
    ...overrides
  };
}

function search(query: string) {
  return searchPublishedRecords(records, parseSearchParams(new URLSearchParams(query)));
}

describe('parseSearchParams', () => {
  it('parses all filters and rejects invalid values', () => {
    const parsed = parseSearchParams(
      new URLSearchParams(
        'q=kimi&title=song&artist=band&durationMs=210000&language=ja&hasWordTimings=true&limit=5'
      )
    );
    expect(parsed).toMatchObject({
      q: 'kimi',
      title: 'song',
      artist: 'band',
      durationMs: 210000,
      language: 'ja',
      hasWordTimings: true,
      limit: 5,
      cursor: null
    });
    const bad = [
      'durationMs=-1',
      'durationMs=12.5',
      'language=not_a_tag',
      'hasWordTimings=yes',
      'limit=0',
      'limit=51',
      'limit=abc',
      'cursor=!!!',
      `q=${'a'.repeat(201)}`
    ];
    for (const query of bad) {
      expect(() => parseSearchParams(new URLSearchParams(query))).toThrow();
    }
  });

  it('roundtrips cursor encoding and rejects malformed payloads', () => {
    const cursor = { t: 1797984000000, l: UUID_A };
    expect(decodeSearchCursor(encodeSearchCursor(cursor))).toEqual(cursor);
    const malformed = Buffer.from(JSON.stringify({ t: -1, l: 'x' })).toString('base64url');
    expect(() => decodeSearchCursor(malformed)).toThrow();
    expect(() => decodeSearchCursor(Buffer.from('not-json').toString('base64url'))).toThrow();
  });
});

describe('searchPublishedRecords', () => {
  it('matches q against aliases, lyrics, romaji and track metadata', () => {
    expect(search('q=Kimi ga Hitori').items.map((item) => item.lyricId)).toEqual([UUID_A]);
    expect(search('q=kimi%20ga%20hitori').items.map((item) => item.lyricId)).toEqual([UUID_A]);
    expect(search('q=ひとり').items.map((item) => item.lyricId)).toEqual([UUID_A]);
    expect(search('q=yoru%20no%20machi').items.map((item) => item.lyricId)).toEqual([UUID_A, UUID_C]);
    expect(search('q=neon').items.map((item) => item.lyricId)).toEqual([UUID_B]);
    expect(search('q=nothing-matches-this').items).toEqual([]);
    expect(search('').items).toHaveLength(3);
  });

  it('filters by title, artist, language, duration and hasWordTimings', () => {
    expect(search('artist=Synth').items.map((item) => item.lyricId)).toEqual([UUID_B]);
    expect(search('title=Night').items.map((item) => item.lyricId)).toEqual([UUID_B]);
    expect(search('language=ja').items.map((item) => item.lyricId)).toEqual([UUID_A, UUID_C]);
    expect(search('hasWordTimings=true').items.map((item) => item.lyricId)).toEqual([UUID_A]);
    expect(search('hasWordTimings=false').items.map((item) => item.lyricId)).toEqual([UUID_B, UUID_C]);
    expect(search('durationMs=210000').items.map((item) => item.lyricId)).toEqual([UUID_A]);
    expect(search('durationMs=213000').items.map((item) => item.lyricId)).toEqual([UUID_A]);
    expect(search('durationMs=214000').items).toEqual([]);
  });

  it('normalizes diacritics and case for search', () => {
    const record = makeRecordB();
    record.track.title = 'Café Électronique';
    record.track.artist = 'DJ Señor';
    const response = searchPublishedRecords(
      [record],
      params({ q: 'cafe electronique' })
    );
    expect(response.items.map((item) => item.lyricId)).toEqual([UUID_B]);
    const artistSearch = searchPublishedRecords([record], params({ artist: 'senor' }));
    expect(artistSearch.items.map((item) => item.lyricId)).toEqual([UUID_B]);
  });

  it('paginates stably with cursor and exposes nextCursor only when more rows exist', () => {
    const first = search('limit=1');
    expect(first.items.map((item) => item.lyricId)).toEqual([UUID_B]);
    expect(first.nextCursor).not.toBeNull();
    const second = search(`limit=1&cursor=${first.nextCursor}`);
    expect(second.items.map((item) => item.lyricId)).toEqual([UUID_A]);
    expect(second.nextCursor).not.toBeNull();
    const third = search(`limit=1&cursor=${second.nextCursor}`);
    expect(third.items.map((item) => item.lyricId)).toEqual([UUID_C]);
    expect(third.nextCursor).toBeNull();
  });

  it('skips invalid documents while searching', () => {
    const broken = makeRecordB();
    broken.revision.document = { schemaVersion: 1, language: 'en', lines: [{ timeMs: -1, text: 'bad' }] };
    const response = searchPublishedRecords([records[0], broken, records[2]], params());
    expect(response.items.map((item) => item.lyricId)).toEqual([UUID_A, UUID_C]);
  });

  it('builds API results and maps failures to uniform errors', async () => {
    const ok = await handleTracksSearchResult(
      new URLSearchParams('q=Kimi'),
      makeRepository(records),
      { publicBaseUrl: 'https://community.example.test/' }
    );
    expect(ok.status).toBe(200);
    const body = ok.body as { items: Array<{ webUrl: string; track: { title: string } }> };
    expect(body.items[0].track.title).toBe('君がひとり');
    expect(body.items[0].webUrl).toBe(
      'https://community.example.test/tracks/notchlyrics-demo-kimi-ga-hitori'
    );

    const invalid = await handleTracksSearchResult(
      new URLSearchParams('limit=999'),
      makeRepository(records)
    );
    expect(invalid.status).toBe(400);
    expect((invalid.body as { error: { code: string } }).error.code).toBe('validation_failed');

    const failingRepo = makeRepository(records);
    failingRepo.listPublishedLyrics = async () => {
      throw new Error('db down');
    };
    const failure = await handleTracksSearchResult(new URLSearchParams(), failingRepo);
    expect(failure.status).toBe(500);
    expect(failure.body).toEqual({ error: { code: 'internal', message: 'Search failed' } });
  });
});
