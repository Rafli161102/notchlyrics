import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SiteHeader } from '../components/SiteHeader';
import { LanguageProvider } from '../components/LanguageProvider';
import { getAuthUser } from '../lib/auth-server';
import './globals.css';

export const metadata: Metadata = {
  title: 'NotchLyrics Community',
  description: 'Community-synced lyrics for NotchLyrics clients.'
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const user = await getAuthUser();
  return (
    <html lang="en">
      <body>
        <LanguageProvider>
          <SiteHeader isAuthenticated={Boolean(user)} />
          {children}
        </LanguageProvider>
      </body>
    </html>
  );
}
