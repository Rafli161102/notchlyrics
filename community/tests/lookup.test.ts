import { describe, expect, it } from 'vitest';
import {
  handleLookupRequest,
  lookupLyrics,
  parseLookupParams,
  type LookupCandidate,
  type LookupRepository
} from '../src/lib/lookup';

function doc(wordLevel: boolean): Record<string, unknown> {
  return {
    schemaVersion: 1,
    language: 'ja',
    lines: [
      {
        timeMs: 10000,
        endTimeMs: 14000,
        text: '君がひとり',
        ...(wordLevel
          ? {
              words: [{ text: '君', timeMs: 10000, durationMs: 500 }],
              mainWords: [{ text: '君', timeMs: 10000, durationMs: 500 }]
            }
          : {})
      }
    ]
  };
}

function candidate(overrides: Partial<LookupCandidate> = {}): LookupCandidate {
  return {
    lyricId: 'lyr-1',
    revisionId: 'rev-1',
    language: 'ja',
    kind: 'original',
    document: doc(true),
    track: {
      id: 'track-1',
      slug: 'demo-track',
      title: '君がひとり',
      artist: 'NotchLyrics Demo',
      album: 'Seed',
      durationMs: 210000
    },
    matchTitles: ['Kimi ga Hitori'],
    publishedAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-23T00:00:00Z',
    ...overrides
  };
}

function repoOf(candidates: LookupCandidate[]): LookupRepository {
  return { findCandidates: async () => candidates };
}

describe('lookupLyrics', () => {
  it('returns a contract-shaped match with aliases, word timings and webUrl', async () => {
    const response = await lookupLyrics(
      { title: 'Kimi ga Hitori', artist: 'NotchLyrics Demo', album: '', durationMs: 210000, language: null },
      repoOf([candidate()]),
      { publicBaseUrl: 'https://community.example.test/' }
    );
    expect(response.match).not.toBeNull();
    expect(response.match).toMatchObject({
      lyricId: 'lyr-1',
      revisionId: 'rev-1',
      language: 'ja',
      kind: 'original',
      hasWordTimings: true,
      source: 'community',
      webUrl: 'https://community.example.test/tracks/demo-track',
      translations: []
    });
    expect(response.match?.document.lines).toHaveLength(1);
    expect(response.candidates).toEqual([]);
  });

  it('prefers word-level exact matches and lists remaining valid candidates', async () => {
    const lineLevel = candidate({
      lyricId: 'lyr-line',
      revisionId: 'rev-line',
      document: doc(false),
      updatedAt: '2026-12-24T00:00:00Z'
    });
    const wordLevel = candidate({ lyricId: 'lyr-word', revisionId: 'rev-word' });
    const response = await lookupLyrics(
      { title: '君がひとり', artist: 'NotchLyrics Demo', album: '', durationMs: null, language: null },
      repoOf([lineLevel, wordLevel])
    );
    expect(response.match?.revisionId).toBe('rev-word');
    expect(response.candidates.map((item) => item.revisionId)).toEqual(['rev-line']);
  });

  it('rejects matches outside the 3000 ms duration tolerance', async () => {
    const response = await lookupLyrics(
      { title: 'Kimi ga Hitori', artist: 'NotchLyrics Demo', album: '', durationMs: 214000, language: null },
      repoOf([candidate()])
    );
    expect(response).toEqual({ match: null, candidates: [] });
  });

  it('filters by requested language and ignores invalid documents', async () => {
    const invalid = candidate({ document: { schemaVersion: 1, language: 'ja', lines: [{ timeMs: -1, text: 'bad' }] } });
    const english = candidate({ lyricId: 'lyr-en', revisionId: 'rev-en', language: 'en' });
    const response = await lookupLyrics(
      { title: 'Kimi ga Hitori', artist: '', album: '', durationMs: null, language: 'ja' },
      repoOf([invalid, english, candidate()])
    );
    expect(response.match?.lyricId).toBe('lyr-1');
    expect(response.candidates).toEqual([]);
  });

  it('returns no match for empty lines or empty repository results', async () => {
    const empty = candidate({ document: { schemaVersion: 1, language: 'ja', lines: [] } });
    expect(await lookupLyrics(
      { title: 'Kimi ga Hitori', artist: '', album: '', durationMs: null, language: null },
      repoOf([empty])
    )).toEqual({ match: null, candidates: [] });
    expect(await lookupLyrics(
      { title: 'Missing', artist: '', album: '', durationMs: null, language: null },
      repoOf([])
    )).toEqual({ match: null, candidates: [] });
  });
});

describe('handleLookupRequest', () => {
  it('returns 400 validation_failed when title is missing or duration invalid', async () => {
    const missing = await handleLookupRequest(new URLSearchParams('artist=Someone'), repoOf([]));
    expect(missing.status).toBe(400);
    expect((missing.body as any).error.code).toBe('validation_failed');
    const badDuration = await handleLookupRequest(
      new URLSearchParams('title=Song&durationMs=12.5'),
      repoOf([])
    );
    expect(badDuration.status).toBe(400);
    const negative = await handleLookupRequest(
      new URLSearchParams('title=Song&durationMs=-1'),
      repoOf([])
    );
    expect(negative.status).toBe(400);
  });

  it('returns 200 with match null when no candidate matches', async () => {
    const result = await handleLookupRequest(new URLSearchParams('title=Nothing'), repoOf([]));
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ match: null, candidates: [] });
    expect(result.revisionId).toBeNull();
  });

  it('returns 500 internal without leaking repository errors', async () => {
    const failing: LookupRepository = {
      async findCandidates() {
        throw new Error('database password leaked in message');
      }
    };
    const result = await handleLookupRequest(new URLSearchParams('title=Song'), failing);
    expect(result.status).toBe(500);
    expect(result.body).toEqual({ error: { code: 'internal', message: 'Lookup failed' } });
  });

  it('parses optional album, language and duration', () => {
    const params = parseLookupParams(
      new URLSearchParams('title=Song&artist=Artist&album=LP&durationMs=210000&language=ja')
    );
    expect(params).toEqual({
      title: 'Song',
      artist: 'Artist',
      album: 'LP',
      durationMs: 210000,
      language: 'ja'
    });
  });
});
