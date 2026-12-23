import { describe, expect, it } from 'vitest';
import {
  handleExportLyric,
  handleGetLyric,
  handleGetLyricRevisions,
  parseExportFormat
} from '../src/lib/lyrics-api';
import {
  makeRecordA,
  makeRepository,
  REV_A,
  UUID_A
} from './support';

describe('lyric read API handlers', () => {
  it('returns the published lyric document with metadata and revision ETag', async () => {
    const result = await handleGetLyric(UUID_A, makeRepository(), {
      publicBaseUrl: 'https://community.example.test'
    });
    expect(result.status).toBe(200);
    expect(result.revisionId).toBe(REV_A);
    const body = result.body as { lyric: Record<string, unknown> };
    expect(body.lyric).toMatchObject({
      id: UUID_A,
      language: 'ja',
      kind: 'original',
      status: 'published',
      hasWordTimings: true,
      webUrl: 'https://community.example.test/tracks/notchlyrics-demo-kimi-ga-hitori',
      license: expect.stringContaining('CC-BY-SA-4.0')
    });
  });

  it('returns 404 for malformed, unknown or unpublished lyrics', async () => {
    const malformed = await handleGetLyric('not-a-uuid', makeRepository());
    expect(malformed.status).toBe(404);
    expect((malformed.body as { error: { code: string } }).error.code).toBe('not_found');
    const unknown = await handleGetLyric('00000000-0000-4000-8000-000000000000', makeRepository());
    expect(unknown.status).toBe(404);
    const repo = makeRepository([]);
    const missing = await handleGetLyric(UUID_A, repo);
    expect(missing.status).toBe(404);
  });

  it('returns 500 when the stored document fails validation', async () => {
    const broken = makeRecordA();
    broken.revision.document = { schemaVersion: 2, language: 'ja', lines: [] };
    const result = await handleGetLyric(UUID_A, makeRepository([broken]));
    expect(result.status).toBe(500);
    expect((result.body as { error: { code: string } }).error.code).toBe('internal');
  });

  it('lists published and superseded revisions, skipping invalid documents', async () => {
    const record = makeRecordA();
    const superseded = {
      ...record.revision,
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      revisionNo: 0,
      status: 'superseded',
      document: { schemaVersion: 1, language: 'ja', lines: [{ timeMs: 1000, text: 'old' }] }
    };
    const invalid = {
      ...record.revision,
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      revisionNo: 2,
      document: { schemaVersion: 9 }
    };
    const repo = makeRepository([record], {
      [UUID_A]: {
        lyric: record.lyric,
        track: record.track,
        revisions: [record.revision, invalid, superseded]
      }
    });
    const result = await handleGetLyricRevisions(UUID_A, repo);
    expect(result.status).toBe(200);
    expect(result.revisionId).toBe(REV_A);
    const body = result.body as {
      lyric: { id: string; webUrl: string };
      revisions: Array<{ id: string; hasWordTimings: boolean }>;
    };
    expect(body.lyric.id).toBe(UUID_A);
    expect(body.lyric.webUrl).toContain('/tracks/');
    expect(body.revisions.map((revision) => revision.id)).toEqual([
      REV_A,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    ]);
    expect(body.revisions[0].hasWordTimings).toBe(true);
    const missing = await handleGetLyricRevisions('not-a-uuid', repo);
    expect(missing.status).toBe(404);
  });

  it('exports LRC, YRC and JSON with the canonical document', async () => {
    expect(parseExportFormat('LRC')).toBe('lrc');
    expect(parseExportFormat('pdf')).toBeNull();

    const json = await handleExportLyric(UUID_A, 'json', makeRepository());
    expect(json.ok).toBe(true);
    if (!json.ok) return;
    expect(json.contentType).toBe('application/json; charset=utf-8');
    expect(json.filename).toBe(`notchlyrics-${UUID_A}.json`);
    expect(JSON.parse(json.content).lines).toHaveLength(2);

    const lrc = await handleExportLyric(UUID_A, 'lrc', makeRepository());
    expect(lrc.ok).toBe(true);
    if (!lrc.ok) return;
    expect(lrc.content).toContain('[00:10.00]<00:10.00>君<00:10.50>が<00:11.00>ひとり');
    expect(lrc.content).toContain('[00:20.00]夜の街');

    const yrc = await handleExportLyric(UUID_A, 'yrc', makeRepository());
    expect(yrc.ok).toBe(true);
    if (!yrc.ok) return;
    expect(yrc.content).toContain('[10000,4000](10000,500,0)君(10500,300,0)が(11000,1200,0)ひとり');
  });

  it('rejects unsupported export formats and unknown lyrics', async () => {
    const badFormat = await handleExportLyric(UUID_A, 'pdf', makeRepository());
    expect(badFormat).toMatchObject({ ok: false, status: 400, code: 'validation_failed' });
    const missingFormat = await handleExportLyric(UUID_A, null, makeRepository());
    expect(missingFormat).toMatchObject({ ok: false, status: 400 });
    const notFound = await handleExportLyric('nope', 'json', makeRepository());
    expect(notFound).toMatchObject({ ok: false, status: 404, code: 'not_found' });
    const missing = await handleExportLyric(UUID_A, 'json', makeRepository([]));
    expect(missing).toMatchObject({ ok: false, status: 404 });
  });
});
