import {
  exportDocumentToJson,
  exportDocumentToLrc,
  exportDocumentToYrc
} from './format-conversion';
import type { ErrorCode, JsonApiResult } from './http';
import {
  COMMUNITY_LICENSE,
  trackWebUrl,
  validateRecordDocument
} from './presentation';
import type {
  PublicLyricRecord,
  PublicLyricsRepository
} from './public-repository';

export const PUBLIC_PAGE_CACHE_CONTROL =
  'public, max-age=0, s-maxage=60, stale-while-revalidate=300';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isLyricUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export interface LyricApiOptions {
  publicBaseUrl?: string;
}

function errorResult(status: number, code: ErrorCode, message: string): JsonApiResult {
  return { status, body: { error: { code, message } }, revisionId: null };
}

export function formatLyricPayload(
  record: PublicLyricRecord,
  options: LyricApiOptions = {}
): Record<string, unknown> {
  return {
    id: record.lyric.id,
    language: record.lyric.language,
    kind: record.lyric.kind,
    baseLyricId: record.lyric.baseLyricId,
    status: record.lyric.status,
    createdAt: record.lyric.createdAt,
    publishedAt: record.lyric.publishedAt,
    track: record.track,
    revision: {
      id: record.revision.id,
      revisionNo: record.revision.revisionNo,
      status: record.revision.status,
      document: record.revision.document,
      changeSummary: record.revision.changeSummary,
      createdAt: record.revision.createdAt,
      reviewedAt: record.revision.reviewedAt
    },
    hasWordTimings: validateRecordDocument(record)?.hasWordTimings ?? false,
    license: COMMUNITY_LICENSE,
    webUrl: trackWebUrl(record.track.slug, options.publicBaseUrl),
    aliasTitles: record.aliasTitles
  };
}

export async function handleGetLyric(
  id: string,
  repository: PublicLyricsRepository,
  options: LyricApiOptions = {}
): Promise<JsonApiResult> {
  if (!isLyricUuid(id)) return errorResult(404, 'not_found', 'Lyric not found');
  const record = await repository.getPublishedLyric(id);
  if (!record) return errorResult(404, 'not_found', 'Lyric not found');
  if (!validateRecordDocument(record)) {
    return errorResult(500, 'internal', 'Lyric document is invalid');
  }
  return {
    status: 200,
    body: { lyric: formatLyricPayload(record, options) },
    revisionId: record.revision.id
  };
}

export async function handleGetLyricRevisions(
  id: string,
  repository: PublicLyricsRepository,
  options: LyricApiOptions = {}
): Promise<JsonApiResult> {
  if (!isLyricUuid(id)) return errorResult(404, 'not_found', 'Lyric not found');
  const result = await repository.listPublishedLyricRevisions(id);
  if (!result) return errorResult(404, 'not_found', 'Lyric not found');

  const revisions: Array<Record<string, unknown>> = [];
  for (const revision of result.revisions) {
    const pseudoRecord: PublicLyricRecord = {
      lyric: result.lyric,
      track: result.track,
      revision,
      contributor: null,
      aliasTitles: [],
      aliasArtists: []
    };
    const validated = validateRecordDocument(pseudoRecord);
    if (!validated) continue;
    revisions.push({
      id: revision.id,
      revisionNo: revision.revisionNo,
      status: revision.status,
      document: revision.document,
      changeSummary: revision.changeSummary,
      createdAt: revision.createdAt,
      reviewedAt: revision.reviewedAt,
      hasWordTimings: validated.hasWordTimings
    });
  }
  if (!revisions.length) return errorResult(500, 'internal', 'No published revision available');

  return {
    status: 200,
    body: {
      lyric: {
        id: result.lyric.id,
        language: result.lyric.language,
        kind: result.lyric.kind,
        baseLyricId: result.lyric.baseLyricId,
        status: result.lyric.status,
        publishedAt: result.lyric.publishedAt,
        track: result.track,
        license: COMMUNITY_LICENSE,
        webUrl: trackWebUrl(result.track.slug, options.publicBaseUrl)
      },
      revisions
    },
    revisionId: result.lyric.currentPublishedRevisionId ?? revisions[0].id as string
  };
}

export type ExportFormat = 'lrc' | 'yrc' | 'json';

export interface ExportSuccess {
  ok: true;
  content: string;
  contentType: string;
  filename: string;
  revisionId: string;
}

export interface ExportFailure {
  ok: false;
  status: number;
  code: ErrorCode;
  message: string;
}

export type ExportResult = ExportSuccess | ExportFailure;

export function parseExportFormat(raw: string | null): ExportFormat | null {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'lrc' || value === 'yrc' || value === 'json') return value;
  return null;
}

export async function handleExportLyric(
  id: string,
  rawFormat: string | null,
  repository: PublicLyricsRepository
): Promise<ExportResult> {
  const format = parseExportFormat(rawFormat);
  if (!format) {
    return {
      ok: false,
      status: 400,
      code: 'validation_failed',
      message: 'format must be one of: lrc, yrc, json'
    };
  }
  if (!isLyricUuid(id)) {
    return { ok: false, status: 404, code: 'not_found', message: 'Lyric not found' };
  }
  const record = await repository.getPublishedLyric(id);
  if (!record) {
    return { ok: false, status: 404, code: 'not_found', message: 'Lyric not found' };
  }
  const validated = validateRecordDocument(record);
  if (!validated) {
    return { ok: false, status: 500, code: 'internal', message: 'Lyric document is invalid' };
  }
  const { document } = validated;
  let content: string;
  let contentType: string;
  if (format === 'json') {
    content = exportDocumentToJson(document);
    contentType = 'application/json; charset=utf-8';
  } else if (format === 'lrc') {
    content = exportDocumentToLrc(document);
    contentType = 'text/plain; charset=utf-8';
  } else {
    content = exportDocumentToYrc(document);
    contentType = 'text/plain; charset=utf-8';
  }
  return {
    ok: true,
    content,
    contentType,
    filename: `notchlyrics-${record.lyric.id}.${format}`,
    revisionId: record.revision.id
  };
}
