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
  const loginHref = `/login?next=${encodeURIComponent(nextPath)}`;
  const signupHref = `/login?mode=signup&next=${encodeURIComponent(nextPath)}`;

  return (
    <div className="authLayout">
      <aside className="authWelcome" aria-labelledby="auth-welcome-title">
        <div className="authWelcomeContent">
          <span className="authBrandMark" aria-hidden="true" />
          <p className="eyebrow">{t('siteName')}</p>
          <h1 id="auth-welcome-title">{t('loginTitle')}</h1>
          <p className="authWelcomeLede">{t('loginLede')}</p>
        </div>
        <div className="authArtwork" aria-hidden="true">
          <span className="authArtworkDisc" />
          <div className="authWaveform">
            {Array.from({ length: 19 }, (_, index) => <span key={index} />)}
          </div>
        </div>
      </aside>

      <section className="authCard" aria-labelledby="auth-form-title">
        <nav className="authModeSwitch" aria-label={t('loginTitle')}>
          <Link href={loginHref} aria-current={!signup ? 'page' : undefined}>
            {t('loginTabLogin')}
          </Link>
          <Link href={signupHref} aria-current={signup ? 'page' : undefined}>
            {t('loginTabRegister')}
          </Link>
        </nav>
        <h2 className="authFormTitle" id="auth-form-title">
          {signup ? t('loginTabRegister') : t('loginTabLogin')}
        </h2>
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
              <button className="primaryButton" type="submit" disabled={pending}>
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
                    {provider === 'google' ? (
                      <svg aria-hidden="true" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M21.6 12.23c0-.72-.06-1.42-.18-2.09H12v3.95h5.38a4.6 4.6 0 0 1-2 3.02v2.55h3.25c1.9-1.75 2.97-4.33 2.97-7.43Z" />
                        <path fill="#34A853" d="M12 22c2.7 0 4.97-.9 6.63-2.44l-3.25-2.55c-.9.6-2.04.95-3.38.95-2.6 0-4.8-1.76-5.59-4.13H3.05v2.63A10 10 0 0 0 12 22Z" />
                        <path fill="#FBBC05" d="M6.41 13.83a6 6 0 0 1 0-3.66V7.54H3.05a10 10 0 0 0 0 8.92l3.36-2.63Z" />
                        <path fill="#EA4335" d="M12 6.04c1.47 0 2.79.5 3.83 1.52l2.87-2.87C16.96 3.03 14.7 2 12 2a10 10 0 0 0-8.95 5.54l3.36 2.63C7.2 7.8 9.4 6.04 12 6.04Z" />
                      </svg>
                    ) : (
                      <svg aria-hidden="true" viewBox="0 0 24 24">
                        <path fill="currentColor" d="M12 .75a11.25 11.25 0 0 0-3.56 21.92c.56.1.77-.24.77-.54v-2.1c-3.14.68-3.8-1.33-3.8-1.33-.5-1.3-1.22-1.65-1.22-1.65-1-.68.08-.67.08-.67 1.1.08 1.68 1.13 1.68 1.13.98 1.67 2.57 1.19 3.2.9.1-.7.39-1.19.7-1.46-2.5-.28-5.13-1.25-5.13-5.56 0-1.23.44-2.24 1.16-3.03-.12-.28-.5-1.43.11-2.99 0 0 .95-.3 3.1 1.16a10.8 10.8 0 0 1 5.64 0c2.15-1.46 3.1-1.16 3.1-1.16.61 1.56.23 2.71.11 2.99.72.79 1.16 1.8 1.16 3.03 0 4.32-2.63 5.27-5.14 5.55.4.35.75 1.03.75 2.08v3.1c0 .3.2.65.78.54A11.25 11.25 0 0 0 12 .75Z" />
                      </svg>
                    )}
                    {provider === 'google' ? t('loginGoogle') : t('loginGitHub')}
                  </button>
                </form>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
