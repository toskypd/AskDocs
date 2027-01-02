import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { OfflineNotice } from '@/components/offline-notice';
import './globals.css';

export const metadata: Metadata = {
  title: process.env.PRODUCT_NAME ?? 'AskDocs',
  description: 'Turn your documents into a chat assistant that answers with sources.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <OfflineNotice />
        {children}
      </body>
    </html>
  );
}
