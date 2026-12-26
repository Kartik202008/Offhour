import type { Metadata } from 'next';
import styles from '@/components/PolicyPage/PolicyPage.module.css';

export const metadata: Metadata = {
  title: 'Terms & Conditions — OFFHOUR',
  description: 'Terms governing orders, pricing, Cash on Delivery, and reward vouchers at OFFHOUR.',
};

export default function TermsPage() {
  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <span className={`eyebrow ${styles.eyebrow}`}>Client Care &amp; Policies</span>
        <h1 className={`display-heading ${styles.title}`}>Terms &amp; Conditions</h1>
        <p className={styles.updated}>Effective December 2026</p>

        <section className={styles.section}>
          <h2>Orders &amp; Pricing</h2>
          <p>
            All prices displayed on OFFHOUR are listed in Indian Rupees (INR). When an MRP and a
            selling price are shown, the percentage savings are calculated automatically from the
            server-verified catalog price.
          </p>
        </section>

        <section className={styles.section}>
          <h2>7% Reward Vouchers</h2>
          <ul>
            <li>Eligible completed orders automatically issue a single-use reward voucher equal to 7% of the order subtotal.</li>
            <li>Vouchers are valid for 90 days from issuance and can be applied on your next OFFHOUR order.</li>
            <li>Vouchers are non-transferable and tied to the customer account that earned them.</li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2>Inventory &amp; Cancellations</h2>
          <p>
            Items are reserved atomically at checkout. Orders may be cancelled prior to dispatch
            from your Order History page, releasing any reserved inventory automatically.
          </p>
        </section>
      </div>
    </main>
  );
}
