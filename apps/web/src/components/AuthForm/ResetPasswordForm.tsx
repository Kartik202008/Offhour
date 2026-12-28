'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
import { ApiError, resetPasswordWithToken } from '@/lib/api';
import { ATELIER_SPACE_IMAGE } from '@/lib/imagery';
import styles from './AuthForm.module.css';

export function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const urlError = searchParams.get('error');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(
    urlError === 'INVALID_TOKEN'
      ? 'This password reset link is invalid or has expired. Please request a new one.'
      : null
  );
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError('Missing password reset token. Please request a new reset link.');
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      setError('Password must be between 8 and 128 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await resetPasswordWithToken(newPassword, token);
      setSuccess(true);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 400 || err.status === 401 || err.status === 404) {
          setError(
            'This reset link is invalid or has expired. Please request a new password reset link.'
          );
        } else {
          setError(err.message);
        }
      } else {
        setError('Unable to reset password right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className={styles.page}>
      <aside className={styles.visualPane} aria-hidden="true">
        <img src={ATELIER_SPACE_IMAGE} alt="" className={styles.visualImg} />
        <div className={styles.visualOverlay}>
          <span className={styles.visualEyebrow}>Account Security</span>
          <p className={styles.visualQuote}>
            Choose a strong password to protect your OFFHOUR profile.
          </p>
        </div>
      </aside>

      <section className={styles.formPane} aria-labelledby="reset-heading">
        <div className={styles.card}>
          <div className={styles.headingGroup}>
            <span className="eyebrow">Account Security</span>
            <h1 id="reset-heading" className={`display-heading ${styles.title}`}>
              Reset Password
            </h1>
            <p className={styles.subtitle}>
              Enter a new password for your account. All previous sessions will be signed out.
            </p>
          </div>

          {success && (
            <div className={styles.alertSuccess} role="status">
              <p>Your password has been updated successfully.</p>
              <Link href="/login" className={styles.switchLink}>
                Sign In Now
              </Link>
            </div>
          )}

          {error && (
            <div className={styles.alertError} role="alert">
              {error}
            </div>
          )}

          {!success && (
            <form onSubmit={handleSubmit} className={styles.form} noValidate>
              <div className={styles.field}>
                <label htmlFor="reset-password" className={styles.label}>
                  New Password
                </label>
                <div className={styles.inputWrap}>
                  <input
                    id="reset-password"
                    name="newPassword"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className={styles.input}
                    disabled={submitting || !token}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className={styles.eyeBtn}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? (
                      <EyeOff size={15} strokeWidth={1.3} />
                    ) : (
                      <Eye size={15} strokeWidth={1.3} />
                    )}
                  </button>
                </div>
              </div>

              <div className={styles.field}>
                <label htmlFor="reset-confirm" className={styles.label}>
                  Confirm New Password
                </label>
                <div className={styles.inputWrap}>
                  <input
                    id="reset-confirm"
                    name="confirmPassword"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    className={styles.input}
                    disabled={submitting || !token}
                    required
                  />
                </div>
              </div>

              <button type="submit" className={styles.submitBtn} disabled={submitting || !token}>
                {submitting ? 'Updating Password…' : 'Update Password'}
              </button>
            </form>
          )}

          <div className={styles.switchRow}>
            <span>Need a new link?</span>
            <Link href="/forgot-password" className={styles.switchLink}>
              Request Reset
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
