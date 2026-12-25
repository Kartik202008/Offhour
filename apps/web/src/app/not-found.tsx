import Link from 'next/link';
import styles from './not-found.module.css';

export default function NotFound() {
  return (
    <main className={styles.page}>
      <span className="eyebrow">404 · Archive Notice</span>
      <h1 className={`display-heading ${styles.title}`}>Piece not found</h1>
      <p className={styles.copy}>
        The garment or archive page you requested is not available on the current rail.
      </p>
      <div className={styles.actions}>
        <Link href="/" className={styles.primary}>
          Return to Rail
        </Link>
        <Link href="/collection" className={styles.secondary}>
          Browse Collection
        </Link>
      </div>
    </main>
  );
}
