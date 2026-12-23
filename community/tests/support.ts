import type {
  LyricRevisionsResult,
  PublicLyricRecord,
  PublicLyricsRepository
} from '../src/lib/public-repository';

export const UUID_A = '22222222-2222-4222-8222-222222222222';
export const UUID_B = '44444444-4444-4444-8444-444444444444';
export const UUID_C = '77777777-7777-4777-8777-777777777777';
export const REV_A = '33333333-3333-4333-8333-333333333333';
export const REV_B = '55555555-5555-4555-8555-555555555555';
export const REV_C = '88888888-8888-4888-8888-888888888888';

export function makeDocument(wordLevel: boolean): Record<string, unknown> {
  return {
    schemaVersion: 1,
    language: 'ja',
    lines: [
      {
        timeMs: 10000,
        endTimeMs: 14000,
        text: '君がひとり',
        romaji: 'kimi ga hitori',
        ...(wordLevel
          ? {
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
            }
          : {})
      },
      { timeMs: 20000, endTimeMs: 24000, text: '夜の街', romaji: 'yoru no machi' }
    ]
  };
}

export function makeRecordA(overrides: Partial<PublicLyricRecord> = {}): PublicLyricRecord {
  return {
    lyric: {
      id: UUID_A,
      trackId: '11111111-1111-4111-8111-111111111111',
      language: 'ja',
      kind: 'original',
      baseLyricId: null,
      status: 'published',
      createdBy: null,
      createdAt: '2026-12-23T00:00:00Z',
      publishedAt: '2026-12-23T00:00:00Z',
      currentRevisionId: REV_A,
      currentPublishedRevisionId: REV_A
    },
    track: {
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'notchlyrics-demo-kimi-ga-hitori',
      title: '君がひとり',
      artist: 'NotchLyrics Demo',
      album: 'Seed',
      durationMs: 210000
    },
    revision: {
      id: REV_A,
      lyricId: UUID_A,
      revisionNo: 1,
      status: 'published',
      createdBy: null,
      reviewedBy: null,
      document: makeDocument(true),
      changeSummary: 'Seed revision',
      createdAt: '2026-12-23T00:00:00Z',
      reviewedAt: '2026-12-23T00:00:00Z'
    },
    aliasTitles: ['Kimi ga Hitori'],
    aliasArtists: ['NotchLyrics Demo'],
    contributor: {
      id: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
      username: 'seed_curator',
      displayName: 'Seed Curator',
      avatarColor: '#f4d06f'
    },
    ...overrides
  };
}

export function makeRecordB(): PublicLyricRecord {
  return {
    lyric: {
      id: UUID_B,
      trackId: '66666666-6666-4666-8666-666666666666',
      language: 'en',
      kind: 'original',
      baseLyricId: null,
      status: 'published',
      createdBy: null,
      createdAt: '2026-12-24T00:00:00Z',
      publishedAt: '2026-12-24T00:00:00Z',
      currentRevisionId: REV_B,
      currentPublishedRevisionId: REV_B
    },
    track: {
      id: '66666666-6666-4666-8666-666666666666',
      slug: 'synth-rider-night-drive',
      title: 'Night Drive',
      artist: 'Synth Rider',
      album: 'Neon',
      durationMs: 180000
    },
    revision: {
      id: REV_B,
      lyricId: UUID_B,
      revisionNo: 1,
      status: 'published',
      createdBy: null,
      reviewedBy: null,
      document: {
        schemaVersion: 1,
        language: 'en',
        lines: [{ timeMs: 5000, endTimeMs: 9000, text: 'Driving through the neon night' }]
      },
      changeSummary: null,
      createdAt: '2026-12-24T00:00:00Z',
      reviewedAt: '2026-12-24T00:00:00Z'
    },
    aliasTitles: [],
    aliasArtists: [],
    contributor: null
  };
}

export function makeRecordC(): PublicLyricRecord {
  return {
    lyric: {
      id: UUID_C,
      trackId: '99999999-9999-4999-8999-999999999999',
      language: 'ja',
      kind: 'original',
      baseLyricId: null,
      status: 'published',
      createdBy: null,
      createdAt: '2026-12-22T00:00:00Z',
      publishedAt: '2026-12-22T00:00:00Z',
      currentRevisionId: REV_C,
      currentPublishedRevisionId: REV_C
    },
    track: {
      id: '99999999-9999-4999-8999-999999999999',
      slug: 'another-yoru-no-machi',
      title: '夜の街',
      artist: 'Another',
      album: null,
      durationMs: 95000
    },
    revision: {
      id: REV_C,
      lyricId: UUID_C,
      revisionNo: 2,
      status: 'published',
      createdBy: null,
      reviewedBy: null,
      document: {
        schemaVersion: 1,
        language: 'ja',
        lines: [
          { timeMs: 3000, endTimeMs: 6000, text: '夜の街', romaji: 'yoru no machi' },
          { timeMs: 7000, endTimeMs: 9000, text: 'また会おう' }
        ]
      },
      changeSummary: null,
      createdAt: '2026-12-22T00:00:00Z',
      reviewedAt: '2026-12-22T00:00:00Z'
    },
    aliasTitles: [],
    aliasArtists: [],
    contributor: null
  };
}

export function makeRepository(
  records: PublicLyricRecord[] = [makeRecordA(), makeRecordB(), makeRecordC()],
  revisionsById: Record<string, LyricRevisionsResult> = {}
): PublicLyricsRepository {
  return {
    async getPublishedLyric(id: string) {
      return records.find((record) => record.lyric.id === id) ?? null;
    },
    async listPublishedLyrics() {
      return records;
    },
    async listPublishedLyricRevisions(id: string) {
      if (revisionsById[id]) return revisionsById[id];
      const record = records.find((item) => item.lyric.id === id);
      if (!record) return null;
      return {
        lyric: record.lyric,
        track: record.track,
        revisions: [record.revision]
      };
    },
    async getPublicProfile(username: string) {
      for (const record of records) {
        if (record.contributor?.username === username) {
          return {
            ...record.contributor,
            createdAt: '2026-12-20T00:00:00Z'
          };
        }
      }
      return null;
    }
  };
}
