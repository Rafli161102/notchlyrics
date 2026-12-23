import type { MessageKey } from './i18n';

export const USERNAME_RE = /^[a-z0-9_]{3,30}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export type AuthErrorCode =
  | 'invalid_input'
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'username_taken'
  | 'email_taken'
  | 'rate_limited'
  | 'weak_password'
  | 'oauth_failed'
  | 'callback_failed'
  | 'unknown';

export const AUTH_ERROR_KEYS: Record<AuthErrorCode, MessageKey> = {
  invalid_input: 'loginErrInvalidInput',
  invalid_credentials: 'loginErrInvalidCredentials',
  email_not_confirmed: 'loginErrEmailNotConfirmed',
  username_taken: 'loginErrUsernameTaken',
  email_taken: 'loginErrEmailTaken',
  rate_limited: 'loginErrRateLimited',
  weak_password: 'loginErrWeakPassword',
  oauth_failed: 'loginErrOAuth',
  callback_failed: 'loginErrCallback',
  unknown: 'loginErrUnknown'
};

export function authErrorMessageKey(code: AuthErrorCode): MessageKey {
  return AUTH_ERROR_KEYS[code] ?? 'loginErrUnknown';
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length >= 3 && email.length <= 254 && EMAIL_RE.test(email);
}

export function isValidUsername(username: string): boolean {
  return USERNAME_RE.test(username);
}

export function isValidPassword(password: string): boolean {
  return (
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH
  );
}

/**
 * Only same-origin, app-relative paths are accepted as post-login targets.
 * Rejects protocol-relative URLs, backslashes, control characters and loops
 * back into the auth pages.
 */
export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return '/account';
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//')) return '/account';
  if (value.includes('\\') || /[\u0000-\u001f\u007f]/.test(value)) return '/account';
  if (value.length > 300) return '/account';
  if (value === '/login' || value.startsWith('/login?') || value.startsWith('/auth')) {
    return '/account';
  }
  return value;
}

export function mapAuthError(
  message: string | null | undefined,
  status?: number
): AuthErrorCode {
  const text = (message ?? '').toLowerCase();
  if (text.includes('invalid login credentials')) return 'invalid_credentials';
  if (text.includes('email not confirmed')) return 'email_not_confirmed';
  if (
    text.includes('already registered') ||
    text.includes('already been registered') ||
    text.includes('user already exists')
  ) {
    return 'email_taken';
  }
  if (
    text.includes('password should be at least') ||
    text.includes('password is too short') ||
    text.includes('weak password')
  ) {
    return 'weak_password';
  }
  if (
    text.includes('rate limit') ||
    text.includes('too many requests') ||
    text.includes('for security purposes') ||
    status === 429
  ) {
    return 'rate_limited';
  }
  if (text.includes('unable to validate email') || text.includes('invalid email')) {
    return 'invalid_input';
  }
  return 'unknown';
}

export interface SignUpInput {
  email: string;
  password: string;
  username: string;
  displayName: string | null;
}

export function validateSignUpInput(input: {
  email: string;
  password: string;
  username: string;
  displayName?: string;
}): { ok: true; value: SignUpInput } | { ok: false; error: AuthErrorCode } {
  const email = normalizeEmail(input.email);
  const username = normalizeUsername(input.username);
  const displayName = (input.displayName ?? '').trim().slice(0, 60) || null;
  if (!isValidEmail(email) || !isValidUsername(username)) {
    return { ok: false, error: 'invalid_input' };
  }
  if (!isValidPassword(input.password)) {
    return { ok: false, error: 'weak_password' };
  }
  return {
    ok: true,
    value: { email, password: input.password, username, displayName }
  };
}
