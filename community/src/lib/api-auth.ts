import { createHash } from 'node:crypto';
import { getAuthUser } from './auth-server';
import { errorResponse } from './http';
import { getServerSupabaseClient } from './supabase-server';

export type WriteRole = 'member' | 'trusted' | 'moderator' | 'admin';

export interface WriteIdentity {
  userId: string;
  role: WriteRole;
}

export type WriteAuthResult =
  | { ok: true; identity: WriteIdentity }
  | { ok: false; response: Response };

/**
 * Accepts a verified Supabase web session or a hashed nlc_ API token.
 * The token itself is never queried, logged, or persisted by the server.
 */
export async function authenticateWriteRequest(
  request: Request,
  requiredScope: string
): Promise<WriteAuthResult> {
  const supabase = getServerSupabaseClient();
  if (!supabase) {
    return { ok: false, response: errorResponse(503, 'internal', 'Community service is not configured') };
  }

  const authorization = request.headers.get('authorization') ?? '';
  const bearer = /^Bearer\s+(nlc_[A-Za-z0-9_-]{20,})$/i.exec(authorization)?.[1];
  let userId: string | null = null;

  if (bearer) {
    const tokenHash = createHash('sha256').update(bearer).digest('hex');
    const { data: token, error: tokenError } = await supabase
      .from('api_tokens')
      .select('id, user_id, scopes, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();
    if (tokenError || !token || token.revoked_at) {
      return { ok: false, response: errorResponse(401, 'unauthorized', 'Invalid or revoked API token') };
    }
    const scopes = Array.isArray(token.scopes) ? token.scopes : [];
    if (!scopes.includes(requiredScope)) {
      return { ok: false, response: errorResponse(403, 'forbidden', 'API token does not have the required scope') };
    }
    userId = String(token.user_id);
    await supabase.from('api_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', token.id);
  } else {
    const user = await getAuthUser();
    if (!user) {
      return { ok: false, response: errorResponse(401, 'unauthorized', 'Sign in or provide an API token') };
    }
    userId = user.id;
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role, banned_until, deleted_at')
    .eq('id', userId)
    .maybeSingle();
  if (profileError || !profile || profile.deleted_at ||
      (profile.banned_until && Date.parse(profile.banned_until) > Date.now())) {
    return { ok: false, response: errorResponse(403, 'forbidden', 'This account cannot submit contributions') };
  }

  const role = String(profile.role) as WriteRole;
  if (!['member', 'trusted', 'moderator', 'admin'].includes(role)) {
    return { ok: false, response: errorResponse(403, 'forbidden', 'Account role is not allowed') };
  }
  return { ok: true, identity: { userId, role } };
}
