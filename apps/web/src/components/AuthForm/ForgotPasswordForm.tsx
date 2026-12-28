'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ApiError, requestPasswordReset } from '@/lib/api';
import { ATELIER_SPACE_IMAGE } from '@/lib/imagery';
import styles from './AuthForm.module.css';

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError('Please enter a valid email address.');
      return;
    }

    setSubmitting(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      await requestPasswordReset(trimmed, `${origin}/reset-password`);
      setSubmitted(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to send password reset instructions right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className={styles.page}>
      <aside className={styles.visualPane} aria-hidden="true">
        <img src={ATELIER_SPACE_IMAGE} alt="" className={styles.visualImg} />
        <div className={styles.visualOverlay}>
          <span className={styles.visualEyebrow}>Account Recovery</span>
          <p className={styles.visualQuote}>
            Quiet garments held in a private digital archive.
          </p>
        </div>
      </aside>

      <section className={styles.formPane} aria-labelledby="forgot-heading">
        <div className={styles.card}>
          <div className={styles.headingGroup}>
            <span className="eyebrow">Account Recovery</span>
            <h1 id="forgot-heading" className={`display-heading ${styles.title}`}>
              Forgot Password
            </h1>
            <p className={styles.subtitle}>
              Enter the email linked to your OFFHOUR account and we will send a secure reset link.
            </p>
          </div>

          {submitted && (
            <div className={styles.alertSuccess} role="status">
              If an account exists for <strong>{email.trim()}</strong>, a password reset link has
              been sent. The link expires in 1 hour.
            </div>
          )}

          {error && (
            <div className={styles.alertError} role="alert">
              {error}
            </div>
          )}

          {!submitted && (
            <form onSubmit={handleSubmit} className={styles.form} noValidate>
              <div className={styles.field}>
                <label htmlFor="forgot-email" className={styles.label}>
                  Email
                </label>
                <div className={styles.inputWrap}>
                  <input
                    id="forgot-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className={styles.input}
                    disabled={submitting}
                    required
                  />
                </div>
              </div>

              <button type="submit" className={styles.submitBtn} disabled={submitting}>
                {submitting ? 'Sending Link…' : 'Send Reset Link'}
              </button>
            </form>
          )}

          <div className={styles.switchRow}>
            <span>Remembered your password?</span>
            <Link href="/login" className={styles.switchLink}>
              Back to Sign In
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
