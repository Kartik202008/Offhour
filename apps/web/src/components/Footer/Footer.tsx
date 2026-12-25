import Link from 'next/link';
import styles from './Footer.module.css';

export function Footer() {
  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        <div className={styles.brandCol}>
          <span className={styles.wordmark}>OFFHOUR</span>
          <p className={styles.statement}>
            Quiet architectural garments made for the unhurried hours between commitments.
            Presented as a live catalog preview.
          </p>
        </div>

        <div className={styles.col}>
          <h3 className={styles.colTitle}>Archive</h3>
          <ul className={styles.list}>
            <li>
              <Link href="/">Interactive Rail</Link>
            </li>
            <li>
              <Link href="/collection">Full Collection</Link>
            </li>
            <li>
              <Link href="/atelier">The Atelier</Link>
            </li>
          </ul>
        </div>

        <div className={styles.col}>
          <h3 className={styles.colTitle}>Categories</h3>
          <ul className={styles.list}>
            <li>
              <Link href="/collection?category=mens">Menswear</Link>
            </li>
            <li>
              <Link href="/collection?category=womens">Womenswear</Link>
            </li>
            <li>
              <Link href="/collection?category=shoes">Footwear</Link>
            </li>
            <li>
              <Link href="/collection?category=accessories">Objects &amp; Silk</Link>
            </li>
          </ul>
        </div>

        <div className={styles.col}>
          <h3 className={styles.colTitle}>Release Status</h3>
          <p className={styles.note}>
            Phase 1 Archive Preview — live catalog &amp; variant availability via local API.
            Cart, accounts, and INR Razorpay checkout open in subsequent phases.
          </p>
        </div>
      </div>

      <div className={styles.bottom}>
        <span className={styles.legal}>© {new Date().getFullYear()} OFFHOUR Studio</span>
        <span className={styles.legal}>Currency: INR · Localhost Preview</span>
      </div>
    </footer>
  );
}
