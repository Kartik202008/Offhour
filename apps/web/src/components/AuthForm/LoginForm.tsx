'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
import { ApiError } from '@/lib/api';
import {
  sanitizeRedirectPath,
  validateLoginForm,
  type FieldErrors,
  type LoginFields,
} from '@/lib/auth-validation';
import { ATELIER_SPACE_IMAGE } from '@/lib/imagery';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { GoogleAuthButton, useGoogleAuthEnabled } from './GoogleAuthButton';
import styles from './AuthForm.module.css';

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, isAuthenticated, isLoading: authLoading, signIn } = useAuth();

  const rawRedirect = searchParams.get('next') ?? searchParams.get('redirect');
  const redirectTarget = sanitizeRedirectPath(rawRedirect, '/');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<LoginFields>>({});
  const oauthErrorParam = searchParams.get('error');
  const [formError, setFormError] = useState<string | null>(
    oauthErrorParam === 'account_not_linked'
      ? 'An unverified account already exists for this email. Please sign in with your email and password first, then securely link Google from your Account page.'
      : oauthErrorParam === 'access_denied'
      ? 'Google sign-in was cancelled. You can try again or sign in with email and password.'
      : null
  );
  const [submitting, setSubmitting] = useState(false);
  const googleEnabled = useGoogleAuthEnabled();

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);

    const errors = validateLoginForm({ email, password });
    if (errors) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      await signIn({ email, password });
      router.push(redirectTarget);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setFormError('Invalid email or password. Please check your credentials and try again.');
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError(
          err instanceof Error ? err.message : 'Unable to sign in right now. Please try again.'
        );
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
          <span className={styles.visualEyebrow}>OFFHOUR Atelier · Edition 01</span>
          <p className={styles.visualQuote}>
            Quiet garments held in a private digital archive.
          </p>
        </div>
      </aside>

      <section className={styles.formPane} aria-labelledby="login-heading">
        <div className={styles.card}>
          <div className={styles.headingGroup}>
            <span className="eyebrow">Member Access</span>
            <h1 id="login-heading" className={`display-heading ${styles.title}`}>
              Sign In
            </h1>
            <p className={styles.subtitle}>
              Access your OFFHOUR profile using your email and password.
            </p>
          </div>

          {!authLoading && isAuthenticated && user && (
            <div className={styles.alertNotice} role="status">
              Signed in as <strong>{user.email}</strong>.{' '}
              <Link href={redirectTarget} className={styles.switchLink}>
                Continue
              </Link>
            </div>
          )}

          {formError && (
            <div className={styles.alertError} role="alert">
              {formError}
            </div>
          )}

          <form onSubmit={handleSubmit} className={styles.form} noValidate>
            <div className={styles.field}>
              <label htmlFor="login-email" className={styles.label}>
                Email
              </label>
              <div className={styles.inputWrap}>
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (fieldErrors.email) {
                      setFieldErrors((prev) => ({ ...prev, email: undefined }));
                    }
                  }}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
                  placeholder="name@example.com"
                  className={`${styles.input} ${fieldErrors.email ? styles.inputInvalid : ''}`}
                  disabled={submitting}
                />
              </div>
              {fieldErrors.email && (
                <p id="login-email-error" className={styles.fieldError} role="alert">
                  {fieldErrors.email}
                </p>
              )}
            </div>

            <div className={styles.field}>
              <label htmlFor="login-password" className={styles.label}>
                Password
              </label>
              <div className={styles.inputWrap}>
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) {
                      setFieldErrors((prev) => ({ ...prev, password: undefined }));
                    }
                  }}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                  placeholder="Enter your password"
                  className={`${styles.input} ${fieldErrors.password ? styles.inputInvalid : ''}`}
                  disabled={submitting}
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
              {fieldErrors.password && (
                <p id="login-password-error" className={styles.fieldError} role="alert">
                  {fieldErrors.password}
                </p>
              )}
            </div>

            <div className={styles.forgotRow}>
              <Link href="/forgot-password" className={styles.forgotLink}>
                Forgot password?
              </Link>
            </div>

            <button type="submit" className={styles.submitBtn} disabled={submitting}>
              {submitting ? 'Signing In…' : 'Sign In'}
            </button>
          </form>

          {googleEnabled && (
            <>
              <div className={styles.divider} role="presentation">
                <span>or</span>
              </div>

              <GoogleAuthButton
                callbackURL={redirectTarget}
                onError={(msg) => setFormError(msg)}
              />
            </>
          )}

          <p className={styles.securityNote}>
            Sessions are secured via HttpOnly cookies. No authentication tokens are stored in
            browser storage.
          </p>

          <div className={styles.switchRow}>
            <span>New to OFFHOUR?</span>
            <Link
              href={
                rawRedirect
                  ? `/register?next=${encodeURIComponent(redirectTarget)}`
                  : '/register'
              }
              className={styles.switchLink}
            >
              Create Account
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
