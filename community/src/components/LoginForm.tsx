'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { useI18n } from './LanguageProvider';
import { authErrorMessageKey, type AuthErrorCode } from '../lib/auth-validation';
import { authenticate, beginOAuth, type AuthFormState } from '../app/login/actions';

const INITIAL_STATE: AuthFormState = {};

export function LoginForm({
  mode,
  nextPath,
  initialError
}: {
  mode: 'login' | 'signup';
  nextPath: string;
  initialError?: AuthErrorCode;
}) {
  const { t } = useI18n();
  const [state, formAction, pending] = useActionState(authenticate, {
    ...INITIAL_STATE,
    error: initialError
  });
  const signup = mode === 'signup';
  const error = state.unavailable
    ? t('loginUnavailable')
    : state.error
      ? t(authErrorMessageKey(state.error))
      : null;

  return (
    <section className="authCard">
      <p className="eyebrow">{t('siteName')}</p>
      <h1>{t('loginTitle')}</h1>
      <p className="lede">{t('loginLede')}</p>
      {state.emailSent ? (
        <p className="notice" role="status">{t('loginCheckEmail')}</p>
      ) : (
        <>
          {error && <p className="formError" role="alert">{error}</p>}
          <form action={formAction} className="stackForm">
            <input type="hidden" name="mode" value={mode} />
            <input type="hidden" name="next" value={nextPath} />
            {signup && (
              <>
                <label>
                  {t('loginUsername')}
                  <input name="username" required minLength={3} maxLength={30} pattern="[a-zA-Z0-9_]+" autoComplete="username" />
                  <small>{t('loginUsernameHint')}</small>
                </label>
                <label>
                  {t('loginDisplayName')}
                  <input name="displayName" maxLength={60} autoComplete="name" />
                </label>
              </>
            )}
            <label>
              {t('loginEmail')}
              <input name="email" type="email" required maxLength={254} autoComplete="email" />
            </label>
            <label>
              {t('loginPassword')}
              <input name="password" type="password" required minLength={8} maxLength={128} autoComplete={signup ? 'new-password' : 'current-password'} />
            </label>
            <button type="submit" disabled={pending}>
              {pending ? '…' : signup ? t('loginRegisterSubmit') : t('loginSubmit')}
            </button>
          </form>
          <div className="authDivider"><span>{t('loginOr')}</span></div>
          <div className="oauthButtons">
            {(['google', 'github'] as const).map((provider) => (
              <form action={beginOAuth} key={provider}>
                <input type="hidden" name="provider" value={provider} />
                <input type="hidden" name="next" value={nextPath} />
                <button className="secondaryButton" type="submit">
                  {provider === 'google' ? t('loginGoogle') : t('loginGitHub')}
                </button>
              </form>
            ))}
          </div>
          <p className="authSwitch">
            {signup ? t('loginHaveAccount') : t('loginNeedAccount')}{' '}
            <Link href={signup ? `/login?next=${encodeURIComponent(nextPath)}` : `/login?mode=signup&next=${encodeURIComponent(nextPath)}`}>
              {signup ? t('loginTabLogin') : t('loginTabRegister')}
            </Link>
          </p>
        </>
      )}
    </section>
  );
}
