'use client';

import { useState, type FormEvent } from 'react';
import { ApiError, subscribeNewsletter } from '@/lib/api';
import styles from './Footer.module.css';

export function NewsletterForm() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;
    setSubmitting(true);
    setMessage(null);
    try {
      const res = await subscribeNewsletter(trimmed);
      setMessage({ type: 'ok', text: res.message });
      setEmail('');
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to subscribe right now.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className={styles.newsletterForm} onSubmit={handleSubmit}>
      <div className={styles.newsletterRow}>
        <label htmlFor="footer-newsletter-email" className="sr-only">
          Email address for newsletter
        </label>
        <input
          id="footer-newsletter-email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email address"
          className={styles.newsletterInput}
        />
        <button type="submit" className={styles.newsletterBtn} disabled={submitting}>
          {submitting ? '…' : 'Join'}
        </button>
      </div>
      {message && (
        <p
          className={message.type === 'ok' ? styles.newsletterOk : styles.newsletterErr}
          role={message.type === 'ok' ? 'status' : 'alert'}
        >
          {message.text}
        </p>
      )}
    </form>
  );
}
