import type { Metadata } from 'next';
import styles from '@/components/PolicyPage/PolicyPage.module.css';

export const metadata: Metadata = {
  title: 'Shipping & Delivery Policy — OFFHOUR',
  description: 'Pan-India dispatch timelines, Cash on Delivery, and order tracking details.',
};

export default function ShippingPolicyPage() {
  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <span className={`eyebrow ${styles.eyebrow}`}>Client Care &amp; Policies</span>
        <h1 className={`display-heading ${styles.title}`}>Shipping &amp; Delivery</h1>
        <p className={styles.updated}>Pan-India Studio Dispatch</p>

        <section className={styles.section}>
          <h2>Dispatch Timelines</h2>
          <ul>
            <li>Orders placed before 2:00 PM IST are typically dispatched within 1–2 business days.</li>
            <li>Metro cities: estimated delivery in 2–4 business days.</li>
            <li>Other serviceable Indian pincodes: estimated delivery in 4–7 business days.</li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2>Cash on Delivery (COD)</h2>
          <p>
            Cash on Delivery is available across serviceable Indian pincodes. Please keep the exact
            order total ready at the time of delivery.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Live Order Tracking</h2>
          <p>
            Once dispatched, your carrier, tracking number, and live milestone bar appear inside
            your Account &rarr; Orders detail view.
          </p>
        </section>
      </div>
    </main>
  );
}
