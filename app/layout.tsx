import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Terrain Authoring · Terrain Lab',
  description: 'Turn a LibreTerrain heightfield into a playable Scrapworks map.',
  icons: { icon: 'data:,' },
};

export const viewport: Viewport = { themeColor: '#182721' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
