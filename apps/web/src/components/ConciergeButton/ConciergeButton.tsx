import { buildGeneralInquiryMessage, buildWhatsAppUrl } from '@/lib/whatsapp';
import styles from './ConciergeButton.module.css';

export function ConciergeButton() {
  const href = buildWhatsAppUrl({ message: buildGeneralInquiryMessage() });
  if (!href) {
    return null;
  }

  return (
    <div className={styles.wrap}>
      <span className={styles.pulse} aria-hidden="true" />
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.fab}
        aria-label="Chat with OFFHOUR Concierge on WhatsApp (opens in a new tab)"
        title="Chat on WhatsApp"
      >
        <span className={styles.gloss} aria-hidden="true" />
        <svg
          className={styles.icon}
          viewBox="0 0 32 32"
          width="30"
          height="30"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M16.02 3C8.84 3 3 8.76 3 15.86c0 2.5.73 4.93 2.11 7.01L3 29l6.35-2.04a13.1 13.1 0 0 0 6.67 1.81h.01c7.17 0 13-5.76 13-12.86C29.03 8.76 23.2 3 16.02 3Z"
            fill="#FFFFFF"
            fillOpacity="0.16"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <path
            d="M12.37 9.93c-.29-.64-.59-.65-.86-.66h-.73c-.26 0-.67.1-1.02.48-.35.38-1.34 1.3-1.34 3.17 0 1.87 1.37 3.68 1.56 3.93.19.25 2.64 4.21 6.53 5.73 3.23 1.26 3.88 1.01 4.58.95.7-.06 2.26-.92 2.58-1.81.32-.89.32-1.65.22-1.81-.1-.16-.35-.25-.73-.44-.38-.19-2.26-1.11-2.61-1.24-.35-.13-.6-.19-.86.19-.25.38-.98 1.24-1.2 1.49-.22.25-.44.29-.82.1-.38-.19-1.61-.59-3.07-1.88-1.14-1-1.9-2.24-2.12-2.62-.22-.38-.02-.59.17-.78.17-.17.38-.44.57-.67.19-.22.25-.38.38-.63.13-.25.06-.48-.03-.67-.1-.19-.84-2.06-1.18-2.8Z"
            fill="#FFFFFF"
          />
        </svg>
      </a>
    </div>
  );
}
