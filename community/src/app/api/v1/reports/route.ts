import { authenticateWriteRequest } from '../../../../../lib/api-auth';
import { checkRateLimit, clientIp, errorResponse, jsonResponse } from '../../../../../lib/http';
import { getServerSupabaseClient } from '../../../../../lib/supabase-server';

export const dynamic = 'force-dynamic';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const ALLOWED_REASONS = new Set(['spam', 'wrong_timing', 'copyright', 'abuse', 'other']);

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticateWriteRequest(request, 'lyrics:write');
  if (!auth.ok) return auth.response;
  const rate = checkRateLimit(`write-reports:${auth.identity.userId}:${clientIp(request)}`, {
    limit: 10,
    windowMs: 60_000
  });
  if (!rate.allowed) return errorResponse(429, 'rate_limited', 'Too many reports');

  let body: unknown;
  try { body = await request.json(); } catch {
    return errorResponse(400, 'validation_failed', 'Request body must be valid JSON');
  }
  if (!isRecord(body) || !isRecord(body.track)) {
    return errorResponse(400, 'validation_failed', 'Track metadata is required');
  }
  const title = typeof body.track.title === 'string' ? body.track.title.trim() : '';
  const artist = typeof body.track.artist === 'string' ? body.track.artist.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason : '';
  const details = typeof body.details === 'string' ? body.details.trim().slice(0, 1000) : '';
  if (!title || !artist || !ALLOWED_REASONS.has(reason)) {
    return errorResponse(400, 'validation_failed', 'Track and valid report reason are required');
  }
  const supabase = getServerSupabaseClient();
  if (!supabase) return errorResponse(503, 'internal', 'Community database is not configured');
  const { data: track, error: trackError } = await supabase
    .from('tracks')
    .select('id')
    .eq('title', title)
    .eq('artist', artist)
    .maybeSingle();
  if (trackError) return errorResponse(500, 'internal', 'Could not resolve reported track');
  if (!track) return errorResponse(404, 'not_found', 'Track not found');
  const { data: report, error } = await supabase
    .from('reports')
    .insert({
      target_type: 'track',
      target_id: track.id,
      reason,
      details: details || null,
      reporter_id: auth.identity.userId
    })
    .select('id')
    .single();
  if (error || !report) return errorResponse(500, 'internal', 'Could not save report');
  return jsonResponse({ reportId: report.id, status: 'open' }, { status: 201 });
}
