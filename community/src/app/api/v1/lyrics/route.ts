import { randomUUID } from 'node:crypto';
import { authenticateWriteRequest } from '../../../../lib/api-auth';
import { checkRateLimit, clientIp, errorResponse, jsonResponse } from '../../../../lib/http';
import { validateLyricsDocument } from '../../../../lib/lyrics-document';
import { getServerSupabaseClient } from '../../../../lib/supabase-server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function slugPart(value: string): string {
  return value.toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'track';
}

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticateWriteRequest(request, 'lyrics:write');
  if (!auth.ok) return auth.response;

  const rate = checkRateLimit(`write-lyrics:${auth.identity.userId}:${clientIp(request)}`, {
    limit: 10,
    windowMs: 60_000
  });
  if (!rate.allowed) {
    return errorResponse(429, 'rate_limited', 'Too many submissions. Try again shortly.', undefined, {
      'Retry-After': String(rate.retryAfterSec)
    });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 600 * 1024) {
      return errorResponse(413, 'validation_failed', 'Submission exceeds the request size limit');
    }
    body = JSON.parse(raw);
  } catch {
    return errorResponse(400, 'validation_failed', 'Request body must be valid JSON');
  }
  if (!isRecord(body) || !isRecord(body.track) || !isRecord(body.document)) {
    return errorResponse(400, 'validation_failed', 'track and document are required');
  }

  const track = body.track;
  const title = typeof track.title === 'string' ? track.title.trim() : '';
  const artist = typeof track.artist === 'string' ? track.artist.trim() : '';
  const album = typeof track.album === 'string' ? track.album.trim().slice(0, 200) : '';
  const variant = typeof track.variant === 'string' ? track.variant.trim().slice(0, 80) : '';
  const durationMs = track.durationMs === undefined ? 0 : Number(track.durationMs);
  const language = typeof body.language === 'string' ? body.language.trim() : '';
  const kind = body.kind === 'translation' ? 'translation' : 'original';
  const changeSummary = typeof body.changeSummary === 'string'
    ? body.changeSummary.trim().slice(0, 500)
    : null;
  const validation = validateLyricsDocument(body.document, {
    trackDurationMs: Number.isSafeInteger(durationMs) ? durationMs : 0
  });

  if (!title || title.length > 200 || !artist || artist.length > 200 ||
      !Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > 24 * 60 * 60 * 1000 ||
      !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(language) ||
      !validation.ok || body.document.language !== language ||
      !Array.isArray(body.document.lines) || body.document.lines.length === 0) {
    return errorResponse(400, 'validation_failed', 'Track metadata or LyricsDocument v1 is invalid', {
      document: validation.ok ? undefined : validation.error
    });
  }

  const supabase = getServerSupabaseClient();
  if (!supabase) return errorResponse(503, 'internal', 'Community database is not configured');

  let trackId: string;
  const { data: existingTrack, error: trackLookupError } = await supabase
    .from('tracks')
    .select('id')
    .eq('title', title)
    .eq('artist', artist)
    .eq('variant', variant)
    .maybeSingle();
  if (trackLookupError) return errorResponse(500, 'internal', 'Could not resolve track');

  if (existingTrack) {
    trackId = String(existingTrack.id);
  } else {
    const slug = `${slugPart(artist)}-${slugPart(title)}-${randomUUID().slice(0, 8)}`;
    const { data: insertedTrack, error: insertTrackError } = await supabase
      .from('tracks')
      .insert({
        slug,
        title,
        artist,
        album: album || null,
        duration_ms: durationMs || null,
        variant,
        language_original: language,
        created_by: auth.identity.userId
      })
      .select('id')
      .single();
    if (insertTrackError || !insertedTrack) {
      console.error('[community-submit] track insert failed', insertTrackError?.code ?? 'unknown');
      return errorResponse(500, 'internal', 'Could not create track');
    }
    trackId = String(insertedTrack.id);
  }

  const { data: existingLyric, error: lyricLookupError } = await supabase
    .from('lyrics')
    .select('id')
    .eq('track_id', trackId)
    .eq('language', language)
    .eq('kind', kind)
    .maybeSingle();
  if (lyricLookupError) return errorResponse(500, 'internal', 'Could not check existing lyrics');
  if (existingLyric) {
    return errorResponse(409, 'conflict', 'A lyric entry already exists for this track and language. Use its revision workflow.');
  }

  // Only explicitly trusted contributors bypass pre-moderation. Staff roles
  // still use the review queue so self-approval cannot happen implicitly.
  const autoPublish = auth.identity.role === 'trusted';
  const initialStatus = autoPublish ? 'published' : 'pending';
  const { data: lyric, error: lyricError } = await supabase
    .from('lyrics')
    .insert({
      track_id: trackId,
      language,
      kind,
      status: initialStatus,
      created_by: auth.identity.userId,
      published_at: autoPublish ? new Date().toISOString() : null
    })
    .select('id')
    .single();
  if (lyricError || !lyric) {
    console.error('[community-submit] lyric insert failed', lyricError?.code ?? 'unknown');
    return errorResponse(500, 'internal', 'Could not create lyric submission');
  }

  const { data: revision, error: revisionError } = await supabase
    .from('lyric_revisions')
    .insert({
      lyric_id: lyric.id,
      revision_no: 1,
      document: body.document,
      change_summary: changeSummary,
      status: initialStatus,
      created_by: auth.identity.userId,
      reviewed_by: autoPublish ? auth.identity.userId : null,
      reviewed_at: autoPublish ? new Date().toISOString() : null,
      review_note: autoPublish ? 'Auto-published for trusted/staff contributor' : null
    })
    .select('id')
    .single();
  if (revisionError || !revision) {
    await supabase.from('lyrics').delete().eq('id', lyric.id);
    console.error('[community-submit] revision insert failed', revisionError?.code ?? 'unknown');
    return errorResponse(500, 'internal', 'Could not save lyric document');
  }

  const { error: updateError } = await supabase
    .from('lyrics')
    .update({
      current_revision_id: revision.id,
      current_published_revision_id: autoPublish ? revision.id : null
    })
    .eq('id', lyric.id);
  if (updateError) {
    await supabase.from('lyrics').delete().eq('id', lyric.id);
    return errorResponse(500, 'internal', 'Could not finalize lyric submission');
  }

  await supabase.from('audit_log').insert({
    actor_id: auth.identity.userId,
    action: autoPublish ? 'lyric.auto_published' : 'lyric.submitted',
    target_type: 'lyric',
    target_id: lyric.id,
    metadata: { revision_id: revision.id, language, kind, track_id: trackId }
  });

  return jsonResponse({
    lyricId: lyric.id,
    revisionId: revision.id,
    status: initialStatus,
    trackId
  }, { status: 201 });
}
