import type { Metadata, Viewport } from 'next';
import './globals.css';
import { MotionProvider } from '@/components/motion/motion-provider';
import { ThemeProvider } from '@/components/layout/theme-provider';
import { ShopProvider } from '@/lib/store/shop-store';
import { AppShell } from '@/components/layout/app-shell';

export const metadata: Metadata = {
  title: 'محل شفرة | لوحة إدارة المحل',
  description: 'نظام إدارة محل التجزئة المتكامل في مصر - المالك: كريم',
  manifest: '/manifest.json',
  icons: {
    icon: '/icon.svg',
    apple: '/icon-192.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

const THEME_INIT_SCRIPT = `(function(){try{var k='shafra_theme_mode';var s=localStorage.getItem(k)||localStorage.getItem('shafraaa_theme_mode');var d=s==='dark'||(s!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);var c=localStorage.getItem('shafra_sidebar_collapsed');document.documentElement.dataset.sidebar=c==='1'?'collapsed':'expanded';}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800;900&family=Tajawal:wght@400;500;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-canvas text-ink font-cairo antialiased flex flex-col lg:flex-row ltr:lg:flex-row-reverse transition-colors duration-200">
        <ThemeProvider>
          <MotionProvider>
            <ShopProvider>
              <AppShell>{children}</AppShell>
            </ShopProvider>
          </MotionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
