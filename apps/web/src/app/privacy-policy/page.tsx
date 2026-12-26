import type { Metadata } from 'next';
import styles from '@/components/PolicyPage/PolicyPage.module.css';

export const metadata: Metadata = {
  title: 'Privacy Policy — OFFHOUR',
  description: 'How OFFHOUR collects, uses, and protects your personal information in India.',
};

export default function PrivacyPolicyPage() {
  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <span className={`eyebrow ${styles.eyebrow}`}>Client Care &amp; Policies</span>
        <h1 className={`display-heading ${styles.title}`}>Privacy Policy</h1>
        <p className={styles.updated}>Effective December 2026 · Currency: INR</p>

        <section className={styles.section}>
          <h2>Information We Collect</h2>
          <p>
            When you create an account, place an order, subscribe to our newsletter, or contact our
            atelier, we collect only the details necessary to fulfill your request: your name,
            email address, phone number, and delivery address.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Payments &amp; Security</h2>
          <ul>
            <li>Authentication uses encrypted, HttpOnly session cookies — never browser token storage.</li>
            <li>Online payments are processed securely through Razorpay; OFFHOUR never stores your card or UPI PIN details.</li>
            <li>Cash on Delivery (COD) orders are verified server-side along with all prices, discounts, and 7% reward vouchers.</li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2>Your Rights</h2>
          <p>
            You may update your profile details or saved addresses at any time from your account
            dashboard. To request data deletion or assistance, please reach out through our Contact
            page.
          </p>
        </section>
      </div>
    </main>
  );
}
