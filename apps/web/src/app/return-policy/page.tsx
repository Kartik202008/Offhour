import type { Metadata } from 'next';
import styles from '@/components/PolicyPage/PolicyPage.module.css';

export const metadata: Metadata = {
  title: 'Return & Refund Policy — OFFHOUR',
  description: 'Easy returns, size exchanges, and refund timelines for OFFHOUR garments.',
};

export default function ReturnPolicyPage() {
  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <span className={`eyebrow ${styles.eyebrow}`}>Client Care &amp; Policies</span>
        <h1 className={`display-heading ${styles.title}`}>Returns &amp; Refunds</h1>
        <p className={styles.updated}>7-Day Return Window</p>

        <section className={styles.section}>
          <h2>Eligibility</h2>
          <ul>
            <li>Unworn, unwashed garments with original OFFHOUR tags and packaging intact are eligible within 7 days of delivery.</li>
            <li>Footwear must be tried on soft, clean indoor surfaces and returned in its original box.</li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2>Refund Processing</h2>
          <p>
            Approved refunds for prepaid orders are issued back to the original payment method via
            Razorpay within 5–7 business days after studio inspection. For Cash on Delivery orders,
            our concierge team will coordinate a bank/UPI refund after verification.
          </p>
        </section>

        <section className={styles.section}>
          <h2>How to Request a Return or Exchange</h2>
          <p>
            Share your Order Number via our Contact page and our atelier team will arrange pickup
            or size exchange assistance.
          </p>
        </section>
      </div>
    </main>
  );
}
