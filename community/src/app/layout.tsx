import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SiteHeader } from '../components/SiteHeader';
import { LanguageProvider } from '../components/LanguageProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'NotchLyrics Community',
  description: 'Community-synced lyrics for NotchLyrics clients.'
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <LanguageProvider>
          <SiteHeader />
          {children}
        </LanguageProvider>
      </body>
    </html>
  );
}
