import type { Metadata } from 'next';
import { Cormorant_Garamond, Inter } from 'next/font/google';
import { AuthProvider } from '@/components/AuthProvider/AuthProvider';
import { WishlistProvider } from '@/components/WishlistProvider/WishlistProvider';
import { CartProvider } from '@/components/CartProvider/CartProvider';
import { Header } from '@/components/Header/Header';
import { Footer } from '@/components/Footer/Footer';
import { ConciergeButton } from '@/components/ConciergeButton/ConciergeButton';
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

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'OFFHOUR — Quiet Luxury Fashion & Garment Archive',
    template: '%s',
  },
  description:
    'Contemporary architectural apparel, footwear, and silk essentials from OFFHOUR. Shop menswear, womenswear, shoes, and accessories in India with COD and secure checkout.',
  keywords: [
    'OFFHOUR',
    'Indian luxury fashion',
    'quiet luxury clothing India',
    'minimalist menswear',
    'womenswear',
    'oxford shirt',
    'chino trousers',
    'silk scarf',
    'leather loafers',
  ],
  openGraph: {
    type: 'website',
    locale: 'en_IN',
    siteName: 'OFFHOUR',
    title: 'OFFHOUR — Quiet Luxury Fashion & Garment Archive',
    description:
      'Contemporary architectural apparel, footwear, and silk essentials presented on an interactive 3D garment rail.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'OFFHOUR — Quiet Luxury Fashion',
    description: 'Shop OFFHOUR menswear, womenswear, footwear, and silk essentials in India.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${cormorant.variable} ${inter.variable}`}>
      <body>
        <AuthProvider>
          <WishlistProvider>
            <CartProvider>
              <a href="#main-content" className="sr-only">
                Skip to main content
              </a>
              <Header />
              <div id="main-content">{children}</div>
              <Footer />
              <ConciergeButton />
            </CartProvider>
          </WishlistProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
