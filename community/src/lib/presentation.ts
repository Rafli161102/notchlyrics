import {
  COMMUNITY_END_TIME_GRACE_MS,
  documentHasWordTimings,
  validateLyricsDocument,
  type LyricsDocumentV1
} from './lyrics-document';
import type { PublicLyricRecord, TrackSummary } from './public-repository';

export const DEFAULT_PUBLIC_BASE_URL = 'https://notchlyrics.mrr.my.id/community';
export const COMMUNITY_LICENSE =
  'CC-BY-SA-4.0 (annotations); lyrics © respective rights holders';
export const COMMUNITY_WEB_URL_ENV = 'COMMUNITY_PUBLIC_BASE_URL';

export function communityPublicBaseUrl(override?: string): string {
  return (override || process.env.COMMUNITY_PUBLIC_BASE_URL || DEFAULT_PUBLIC_BASE_URL).replace(/\/+$/, '');
}

export function trackWebUrl(slug: string, baseUrl?: string): string {
  return `${communityPublicBaseUrl(baseUrl)}/tracks/${encodeURIComponent(slug)}`;
}

export interface ValidatedDocument {
  document: LyricsDocumentV1;
  hasWordTimings: boolean;
}

export function validateRecordDocument(record: PublicLyricRecord): ValidatedDocument | null {
  const trackDurationMs = record.track.durationMs ?? 0;
  const validation = validateLyricsDocument(record.revision.document, { trackDurationMs });
  if (!validation.ok) return null;
  const document = record.revision.document as LyricsDocumentV1;
  if (!document.lines.length) return null;
  return { document, hasWordTimings: documentHasWordTimings(document) };
}

export function effectiveTrackDurationMs(track: TrackSummary): number {
  return track.durationMs !== null && track.durationMs > 0 ? track.durationMs : 0;
}

export { COMMUNITY_END_TIME_GRACE_MS };
