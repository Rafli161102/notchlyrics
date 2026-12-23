'use server';

import { redirect } from 'next/navigation';
import { createAuthServerClient } from '../../lib/auth-server';
import { promoteBootstrapAdmin } from '../../lib/admin-bootstrap';
import {
  isValidEmail,
  mapAuthError,
  sanitizeNextPath,
  validateSignUpInput,
  type AuthErrorCode
} from '../../lib/auth-validation';
import { communityPublicBaseUrl } from '../../lib/presentation';

export interface AuthFormState {
  error?: AuthErrorCode;
  emailSent?: boolean;
  unavailable?: boolean;
}

export async function authenticate(
  _previous: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const client = await createAuthServerClient();
  if (!client) return { unavailable: true };

  const mode = formData.get('mode') === 'signup' ? 'signup' : 'login';
  const nextPath = sanitizeNextPath(String(formData.get('next') ?? ''));
  const email = String(formData.get('email') ?? '');
  const password = String(formData.get('password') ?? '');

  if (mode === 'signup') {
    const parsed = validateSignUpInput({
      email,
      password,
      username: String(formData.get('username') ?? ''),
      displayName: String(formData.get('displayName') ?? '')
    });
    if (!parsed.ok) return { error: parsed.error };
    const { data, error } = await client.auth.signUp({
      email: parsed.value.email,
      password: parsed.value.password,
      options: {
        data: {
          username: parsed.value.username,
          full_name: parsed.value.displayName
        },
        emailRedirectTo: `${communityPublicBaseUrl()}/auth/callback?next=${encodeURIComponent(nextPath)}`
      }
    });
    if (error) return { error: mapAuthError(error.message, error.status) };
    if (data.session) {
      if (!data.user) throw new Error('Authenticated sign-up returned no user');
      await promoteBootstrapAdmin(data.user);
      redirect(nextPath);
    }
    return { emailSent: true };
  }

  if (!isValidEmail(email.trim()) || !password) return { error: 'invalid_input' };
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password
  });
  if (error) return { error: mapAuthError(error.message, error.status) };
  if (!data.user) throw new Error('Successful sign-in returned no user');
  await promoteBootstrapAdmin(data.user);
  redirect(nextPath);
}

export async function beginOAuth(formData: FormData): Promise<void> {
  const providerName = String(formData.get('provider') ?? '');
  if (providerName !== 'google' && providerName !== 'github') {
    redirect('/login?error=oauth_failed');
  }
  const client = await createAuthServerClient();
  if (!client) redirect('/login?error=oauth_failed');

  const nextPath = sanitizeNextPath(String(formData.get('next') ?? ''));
  const redirectTo = `${communityPublicBaseUrl()}/auth/callback?next=${encodeURIComponent(nextPath)}`;
  const { data, error } = await client.auth.signInWithOAuth({
    provider: providerName,
    options: { redirectTo }
  });
  if (error || !data.url) redirect('/login?error=oauth_failed');
  redirect(data.url);
}

export async function signOut(): Promise<void> {
  const client = await createAuthServerClient();
  if (client) {
    const { error } = await client.auth.signOut();
    if (error) throw new Error(`Could not sign out: ${error.message}`);
  }
  redirect('/login');
}
