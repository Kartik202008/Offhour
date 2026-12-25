import { WishlistView } from '@/components/WishlistView/WishlistView';
import styles from './page.module.css';

export const metadata = {
  title: 'Wishlist — OFFHOUR',
  description: 'Your saved OFFHOUR garments synced securely to your account.',
};

export default function WishlistPage() {
  return (
    <main className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <span className="eyebrow">Saved Archive</span>
          <h1 className={`display-heading ${styles.title}`}>Wishlist</h1>
          <p className={styles.subtitle}>
            Pieces curated to your OFFHOUR account, updated live against catalog availability.
          </p>
        </header>

        <WishlistView />
      </div>
    </main>
  );
}
