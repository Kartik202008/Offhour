import type { Metadata } from 'next';
import Link from 'next/link';
import { ContactForm } from '@/components/PolicyPage/ContactForm';
import styles from '@/components/PolicyPage/PolicyPage.module.css';

export const metadata: Metadata = {
  title: 'Contact & Concierge — OFFHOUR',
  description: 'Reach the OFFHOUR atelier team for sizing advice, orders, returns, and support.',
};

export default function ContactPage() {
  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <span className={`eyebrow ${styles.eyebrow}`}>Client Concierge</span>
        <h1 className={`display-heading ${styles.title}`}>Contact Us</h1>
        <p className={styles.updated}>Mon–Sat · 10:00 AM – 7:00 PM IST</p>

        <div className={styles.grid}>
          <div className={styles.card}>
            <div className={styles.section} style={{ marginBottom: 0 }}>
              <h2>Atelier Assistance</h2>
              <p>
                Questions about sizing, Cash on Delivery, 7% reward vouchers, or an active order?
                Write to our concierge team and we will respond within one business day.
              </p>
            </div>
            <div className={styles.section} style={{ marginBottom: 0 }}>
              <h2>Quick Links</h2>
              <ul>
                <li>
                  <Link href="/account/orders">Track Your Order</Link>
                </li>
                <li>
                  <Link href="/shipping-policy">Shipping &amp; COD Policy</Link>
                </li>
                <li>
                  <Link href="/return-policy">Returns &amp; Refunds</Link>
                </li>
              </ul>
            </div>
          </div>

          <ContactForm />
        </div>
      </div>
    </main>
  );
}
