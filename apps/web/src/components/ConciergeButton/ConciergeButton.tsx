import Link from 'next/link';
import { MessageCircle } from 'lucide-react';
import styles from './ConciergeButton.module.css';

export function ConciergeButton() {
  const waRaw = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? '';
  const waDigits = waRaw.replace(/\D/g, '');
  const href = waDigits
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent('Hi OFFHOUR, I need help with sizing or an order.')}`
    : '/contact';
  const isExternal = Boolean(waDigits);

  if (isExternal) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.fab}
        aria-label="Chat with OFFHOUR Concierge on WhatsApp"
      >
        <MessageCircle size={18} strokeWidth={1.6} />
        <span className={styles.label}>Concierge</span>
      </a>
    );
  }

  return (
    <Link href={href} className={styles.fab} aria-label="Contact OFFHOUR Concierge">
      <MessageCircle size={18} strokeWidth={1.6} />
      <span className={styles.label}>Concierge</span>
    </Link>
  );
}
