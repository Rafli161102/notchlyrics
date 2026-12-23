import type { DocLine, DocWord, LyricsDocumentV1 } from './lyrics-document';
import {
  COMMUNITY_LICENSE,
  trackWebUrl,
  validateRecordDocument
} from './presentation';
import type {
  ContributorSummary,
  PublicLyricRecord,
  PublicProfileRecord
} from './public-repository';
import type { SearchItem } from './search';

export interface StatSummary {
  lyrics: number;
  languages: number;
  wordLevel: number;
  contributors: number;
}

export interface TrackLyricEntry {
  lyricId: string;
  revisionId: string;
  language: string;
  kind: string;
  baseLyricId: string | null;
  hasWordTimings: boolean;
  publishedAt: string | null;
  updatedAt: string | null;
  contributor: ContributorSummary | null;
  document: LyricsDocumentV1;
}

export interface TrackViewData {
  slug: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number | null;
  aliases: string[];
  license: string;
  webUrl: string;
  lyrics: TrackLyricEntry[];
  originalLanguage: string | null;
}

export interface ProfileViewData {
  profile: PublicProfileRecord;
  stats: StatSummary;
  lyrics: SearchItem[];
}

const VALIDATED_CACHE = new WeakMap<object, { hasWordTimings: boolean; document: LyricsDocumentV1 } | null>();

export function validatedRecord(record: PublicLyricRecord): {
  hasWordTimings: boolean;
  document: LyricsDocumentV1;
} | null {
  const key = record.revision;
  if (VALIDATED_CACHE.has(key)) return VALIDATED_CACHE.get(key) ?? null;
  const validated = validateRecordDocument(record);
  VALIDATED_CACHE.set(key, validated);
  return validated;
}

export function summarizeRecords(records: PublicLyricRecord[]): StatSummary {
  const languages = new Set<string>();
  const contributors = new Set<string>();
  let lyrics = 0;
  let wordLevel = 0;
  for (const record of records) {
    const validated = validatedRecord(record);
    if (!validated) continue;
    lyrics += 1;
    languages.add(record.lyric.language.toLowerCase());
    if (validated.hasWordTimings) wordLevel += 1;
    if (record.contributor) contributors.add(record.contributor.id);
  }
  return { lyrics, languages: languages.size, wordLevel, contributors: contributors.size };
}

export function publishedAtMs(record: PublicLyricRecord): number {
  if (!record.lyric.publishedAt) return 0;
  const parsed = Date.parse(record.lyric.publishedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sortRecordsByPublishedDesc(records: PublicLyricRecord[]): PublicLyricRecord[] {
  return [...records].sort((a, b) => {
    const diff = publishedAtMs(b) - publishedAtMs(a);
    if (diff !== 0) return diff;
    return a.lyric.id.localeCompare(b.lyric.id);
  });
}

export function buildRecentRecords(
  records: PublicLyricRecord[],
  limit = 6
): PublicLyricRecord[] {
  return sortRecordsByPublishedDesc(records.filter((record) => validatedRecord(record) !== null)).slice(
    0,
    Math.max(0, limit)
  );
}

export function toTrackLyricEntry(record: PublicLyricRecord): TrackLyricEntry | null {
  const validated = validatedRecord(record);
  if (!validated) return null;
  return {
    lyricId: record.lyric.id,
    revisionId: record.revision.id,
    language: record.lyric.language,
    kind: record.lyric.kind,
    baseLyricId: record.lyric.baseLyricId,
    hasWordTimings: validated.hasWordTimings,
    publishedAt: record.lyric.publishedAt,
    updatedAt: record.revision.reviewedAt ?? record.revision.createdAt,
    contributor: record.contributor,
    document: validated.document
  };
}

export function sortTrackLyrics(entries: TrackLyricEntry[]): TrackLyricEntry[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'original' ? -1 : 1;
    const language = a.language.localeCompare(b.language);
    if (language !== 0) return language;
    const aTime = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const bTime = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    if (aTime !== bTime) return bTime - aTime;
    return a.lyricId.localeCompare(b.lyricId);
  });
}

export function buildTrackView(
  records: PublicLyricRecord[],
  slug: string,
  options: { publicBaseUrl?: string } = {}
): TrackViewData | null {
  const matching = records.filter((record) => record.track.slug === slug);
  if (!matching.length) return null;
  const entries: TrackLyricEntry[] = [];
  for (const record of matching) {
    const entry = toTrackLyricEntry(record);
    if (entry) entries.push(entry);
  }
  if (!entries.length) return null;
  const first = matching[0];
  const aliases = Array.from(
    new Set(matching.flatMap((record) => record.aliasTitles).filter(Boolean))
  );
  const originals = entries.filter((entry) => entry.kind === 'original');
  return {
    slug: first.track.slug,
    title: first.track.title,
    artist: first.track.artist,
    album: first.track.album,
    durationMs: first.track.durationMs,
    aliases,
    license: COMMUNITY_LICENSE,
    webUrl: trackWebUrl(first.track.slug, options.publicBaseUrl),
    lyrics: sortTrackLyrics(entries),
    originalLanguage: originals[0]?.language ?? null
  };
}

export function selectTrackLyric(
  track: TrackViewData,
  requestedLyricId: string | null | undefined
): TrackLyricEntry | null {
  if (!track.lyrics.length) return null;
  if (requestedLyricId) {
    const requested = track.lyrics.find((entry) => entry.lyricId === requestedLyricId);
    if (requested) return requested;
  }
  return track.lyrics.find((entry) => entry.kind === 'original') ?? track.lyrics[0];
}

export function recordToSearchItem(
  record: PublicLyricRecord,
  options: { publicBaseUrl?: string } = {}
): SearchItem | null {
  const validated = validatedRecord(record);
  if (!validated) return null;
  return {
    lyricId: record.lyric.id,
    revisionId: record.revision.id,
    track: record.track,
    language: record.lyric.language,
    kind: record.lyric.kind,
    hasWordTimings: validated.hasWordTimings,
    publishedAt: record.lyric.publishedAt,
    updatedAt: record.revision.reviewedAt ?? record.revision.createdAt,
    license: COMMUNITY_LICENSE,
    webUrl: trackWebUrl(record.track.slug, options.publicBaseUrl)
  };
}

export function buildProfileView(
  profile: PublicProfileRecord,
  records: PublicLyricRecord[],
  options: { publicBaseUrl?: string } = {}
): ProfileViewData {
  const own = records.filter(
    (record) => record.contributor?.id === profile.id && validatedRecord(record) !== null
  );
  const sorted = sortRecordsByPublishedDesc(own);
  const lyrics: SearchItem[] = [];
  for (const record of sorted) {
    const item = recordToSearchItem(record, options);
    if (item) lyrics.push(item);
  }
  return {
    profile,
    stats: summarizeRecords(sorted),
    lyrics
  };
}

export interface KaraokeLineView {
  index: number;
  startMs: number;
  endMs: number;
}

export function lineEndMs(
  line: DocLine,
  nextLineStartMs: number | null,
  fallbackMs: number
): number {
  const words: DocWord[] = [
    ...(line.words ?? []),
    ...(line.mainWords ?? []),
    ...(line.backingWords ?? [])
  ];
  let wordEnd = 0;
  for (const word of words) {
    wordEnd = Math.max(wordEnd, word.timeMs + word.durationMs);
  }
  if (typeof line.backingEndTimeMs === 'number') {
    wordEnd = Math.max(wordEnd, line.backingEndTimeMs);
  }
  let end = Math.max(line.endTimeMs ?? 0, wordEnd, line.timeMs + 1);
  if (line.endTimeMs === undefined && wordEnd === 0 && line.backingEndTimeMs === undefined) {
    end = line.timeMs + fallbackMs;
  }
  if (nextLineStartMs !== null && nextLineStartMs > line.timeMs) {
    end = Math.min(end, nextLineStartMs);
  }
  return Math.max(end, line.timeMs + 1);
}

export function karaokeDurationMs(
  document: LyricsDocumentV1,
  trackDurationMs: number | null
): number {
  const lines = document.lines;
  let lastEnd = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const next = index + 1 < lines.length ? lines[index + 1].timeMs : null;
    lastEnd = Math.max(lastEnd, lineEndMs(lines[index], next, 4000));
  }
  if (trackDurationMs !== null && trackDurationMs > 0) {
    return Math.max(trackDurationMs, lastEnd);
  }
  return Math.max(lastEnd, 1);
}

export function findActiveLineIndex(document: LyricsDocumentV1, timeMs: number): number {
  const lines = document.lines;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (timeMs < line.timeMs) continue;
    const next = index + 1 < lines.length ? lines[index + 1].timeMs : null;
    const end = lineEndMs(line, next, 4000);
    if (timeMs < end) return index;
    return -1;
  }
  return -1;
}

export function wordProgress(word: DocWord, timeMs: number): number {
  if (timeMs <= word.timeMs) return 0;
  const end = word.timeMs + word.durationMs;
  if (timeMs >= end) return 1;
  return (timeMs - word.timeMs) / word.durationMs;
}
