'use client';

import Link from 'next/link';
import { useI18n } from './LanguageProvider';
import { LOCALES, LOCALE_LABELS, type Locale } from '../lib/i18n';

export function SiteHeader({ isAuthenticated }: { isAuthenticated: boolean }) {
  const { locale, setLocale, t } = useI18n();
  return (
    <header className="siteHeader">
      <div className="container headerInner">
        <Link href="/" className="brand">
          <span className="brandMark" aria-hidden="true" />
          <span>{t('siteName')}</span>
        </Link>
        <nav className="mainNav" aria-label="Primary">
          <Link href="/">{t('navHome')}</Link>
          {isAuthenticated ? (
            <>
              <Link href="/feed">{t('navFeed')}</Link>
              <Link href="/account">{t('navAccount')}</Link>
            </>
          ) : (
            <Link href="/login">{t('navLogin')}</Link>
          )}
        </nav>
        <label className="localePicker">
          <span className="srOnly">{t('languageLabel')}</span>
          <select
            value={locale}
            onChange={(event) => setLocale(event.target.value as Locale)}
            aria-label={t('languageLabel')}
          >
            {LOCALES.map((code) => (
              <option key={code} value={code}>
                {LOCALE_LABELS[code]}
              </option>
            ))}
          </select>
        </label>
      </div>
    </header>
  );
}
