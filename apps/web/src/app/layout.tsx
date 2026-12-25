import type { Metadata } from 'next';
import { Cormorant_Garamond, Inter } from 'next/font/google';
import { AuthProvider } from '@/components/AuthProvider/AuthProvider';
import { WishlistProvider } from '@/components/WishlistProvider/WishlistProvider';
import { Header } from '@/components/Header/Header';
import { Footer } from '@/components/Footer/Footer';
import './globals.css';

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-cormorant',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  variable: '--font-inter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'OFFHOUR — Quiet Luxury Garment Archive',
  description:
    'Contemporary architectural apparel, footwear, and silk essentials presented on an interactive digital garment rail.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${cormorant.variable} ${inter.variable}`}>
      <body>
        <AuthProvider>
          <WishlistProvider>
            <a href="#main-content" className="sr-only">
              Skip to main content
            </a>
            <Header />
            <div id="main-content">{children}</div>
            <Footer />
          </WishlistProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
