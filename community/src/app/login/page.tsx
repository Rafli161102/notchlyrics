import { redirect } from 'next/navigation';
import { LoginForm } from '../../components/LoginForm';
import { getAuthUser } from '../../lib/auth-server';
import { sanitizeNextPath, type AuthErrorCode } from '../../lib/auth-validation';

const AUTH_ERRORS: AuthErrorCode[] = [
  'invalid_input',
  'invalid_credentials',
  'email_not_confirmed',
  'username_taken',
  'email_taken',
  'rate_limited',
  'weak_password',
  'oauth_failed',
  'callback_failed',
  'unknown'
];

export default async function LoginPage({
  searchParams
}: {
  searchParams: Promise<{ mode?: string; next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const user = await getAuthUser();
  const nextPath = sanitizeNextPath(params.next ?? '/feed');
  if (user) redirect(nextPath);
  const mode = params.mode === 'signup' ? 'signup' : 'login';
  const initialError = AUTH_ERRORS.find((error) => error === params.error);
  return (
    <main className="pageShell authPageShell">
      <LoginForm mode={mode} nextPath={nextPath} initialError={initialError} />
    </main>
  );
}
