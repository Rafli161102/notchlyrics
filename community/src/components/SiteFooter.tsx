'use client';

import Link from 'next/link';
import { useI18n } from './LanguageProvider';

export function SiteFooter() {
  const { t } = useI18n();
  return (
    <footer className="siteFooter">
      <div className="container footerInner">
        <p className="footerNote">{t('footerNote')}</p>
        <nav className="footerNav" aria-label="Footer">
          <Link href="/guidelines">{t('footerGuidelines')}</Link>
          <Link href="/terms">{t('footerTerms')}</Link>
          <Link href="/privacy">{t('footerPrivacy')}</Link>
          <Link href="/dmca">{t('footerDmca')}</Link>
          <Link href="/docs/api">{t('footerApi')}</Link>
        </nav>
      </div>
    </footer>
  );
}
