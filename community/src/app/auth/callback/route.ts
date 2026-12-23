import { NextResponse, type NextRequest } from 'next/server';
import { createAuthServerClient } from '../../../lib/auth-server';
import { promoteBootstrapAdmin } from '../../../lib/admin-bootstrap';
import { sanitizeNextPath } from '../../../lib/auth-validation';
import { withBase } from '../../../lib/paths';

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const next = sanitizeNextPath(url.searchParams.get('next'));
  const client = await createAuthServerClient();
  if (!code || !client) {
    return NextResponse.redirect(new URL(withBase('/login?error=callback_failed'), request.url));
  }
  const { error } = await client.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(new URL(withBase('/login?error=callback_failed'), request.url));
  }
  const { data: userData, error: userError } = await client.auth.getUser();
  if (userError || !userData.user) {
    return NextResponse.redirect(new URL(withBase('/login?error=callback_failed'), request.url));
  }
  await promoteBootstrapAdmin(userData.user);
  return NextResponse.redirect(new URL(withBase(next), request.url));
}
