import { MessageCircle } from 'lucide-react';
import { buildGeneralInquiryMessage, buildWhatsAppUrl } from '@/lib/whatsapp';
import styles from './ConciergeButton.module.css';

export function ConciergeButton() {
  const href = buildWhatsAppUrl({ message: buildGeneralInquiryMessage() });
  if (!href) {
    return null;
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={styles.fab}
      aria-label="Chat with OFFHOUR Concierge on WhatsApp (opens in a new tab)"
    >
      <MessageCircle size={18} strokeWidth={1.6} aria-hidden="true" />
      <span className={styles.label}>WhatsApp</span>
    </a>
  );
}
