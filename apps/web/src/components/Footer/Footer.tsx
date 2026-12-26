import Link from 'next/link';
import { NewsletterForm } from './NewsletterForm';
import styles from './Footer.module.css';

export function Footer() {
  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        <div className={styles.brandCol}>
          <span className={styles.wordmark}>OFFHOUR</span>
          <p className={styles.statement}>
            Quiet architectural garments made for the unhurried hours between commitments. Cash on
            Delivery across India &amp; 7% reward voucher on every eligible order.
          </p>
          <NewsletterForm />
        </div>

        <div className={styles.col}>
          <h3 className={styles.colTitle}>Shop</h3>
          <ul className={styles.list}>
            <li>
              <Link href="/">Interactive Rail</Link>
            </li>
            <li>
              <Link href="/collection">Full Collection</Link>
            </li>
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
          <h3 className={styles.colTitle}>Client Care</h3>
          <ul className={styles.list}>
            <li>
              <Link href="/contact">Contact &amp; Concierge</Link>
            </li>
            <li>
              <Link href="/account/orders">Track Order</Link>
            </li>
            <li>
              <Link href="/shipping-policy">Shipping &amp; COD</Link>
            </li>
            <li>
              <Link href="/return-policy">Returns &amp; Refunds</Link>
            </li>
            <li>
              <Link href="/atelier">The Atelier</Link>
            </li>
          </ul>
        </div>

        <div className={styles.col}>
          <h3 className={styles.colTitle}>Policies</h3>
          <ul className={styles.list}>
            <li>
              <Link href="/privacy-policy">Privacy Policy</Link>
            </li>
            <li>
              <Link href="/terms">Terms &amp; Conditions</Link>
            </li>
            <li>
              <Link href="/account/vouchers">7% Reward Vouchers</Link>
            </li>
            <li>
              <Link href="/wishlist">Saved Wishlist</Link>
            </li>
          </ul>
        </div>
      </div>

      <div className={styles.bottom}>
        <span className={styles.legal}>© {new Date().getFullYear()} OFFHOUR Studio</span>
        <span className={styles.legal}>Currency: INR · COD &amp; Secure Checkout</span>
      </div>
    </footer>
  );
}
