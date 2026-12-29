'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
import { ApiError } from '@/lib/api';
import {
  sanitizeRedirectPath,
  validateRegisterForm,
  type FieldErrors,
  type RegisterFields,
} from '@/lib/auth-validation';
import { ATELIER_SPACE_IMAGE } from '@/lib/imagery';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { GoogleAuthButton, useGoogleAuthEnabled } from './GoogleAuthButton';
import styles from './AuthForm.module.css';

export function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { signUp } = useAuth();

  const rawRedirect = searchParams.get('next') ?? searchParams.get('redirect');
  const redirectTarget = sanitizeRedirectPath(rawRedirect, '/');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<RegisterFields>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successEmail, setSuccessEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const googleEnabled = useGoogleAuthEnabled();

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);

    const errors = validateRegisterForm({ name, email, password });
    if (errors) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      // Never submit a role field; backend enforces CUSTOMER default role
      const created = await signUp({ name, email, password });
      setSuccessEmail(created.email);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409 || err.status === 422) {
          setFormError(
            err.message || 'An account with this email already exists. Try signing in.'
          );
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError(
          err instanceof Error
            ? err.message
            : 'Unable to create your account right now. Please try again.'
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
          <span className={styles.visualEyebrow}>OFFHOUR Membership</span>
          <p className={styles.visualQuote}>
            A quiet home for your garment archive and preferences.
          </p>
        </div>
      </aside>

      <section className={styles.formPane} aria-labelledby="register-heading">
        <div className={styles.card}>
          <div className={styles.headingGroup}>
            <span className="eyebrow">Create Account</span>
            <h1 id="register-heading" className={`display-heading ${styles.title}`}>
              Register
            </h1>
            <p className={styles.subtitle}>
              Join OFFHOUR as a customer member. Sessions are secured with HttpOnly cookies.
            </p>
          </div>

          {successEmail && (
            <div className={styles.alertSuccess} role="status">
              <p>
                Your account is ready and you are signed in as <strong>{successEmail}</strong>.
              </p>
              <Link href={redirectTarget} className={styles.switchLink}>
                Continue to OFFHOUR
              </Link>
            </div>
          )}

          {formError && (
            <div className={styles.alertError} role="alert">
              {formError}
            </div>
          )}

          {!successEmail && (
            <form onSubmit={handleSubmit} className={styles.form} noValidate>
              <div className={styles.field}>
                <label htmlFor="register-name" className={styles.label}>
                  Full Name
                </label>
                <div className={styles.inputWrap}>
                  <input
                    id="register-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (fieldErrors.name) {
                        setFieldErrors((prev) => ({ ...prev, name: undefined }));
                      }
                    }}
                    aria-invalid={Boolean(fieldErrors.name)}
                    aria-describedby={fieldErrors.name ? 'register-name-error' : undefined}
                    placeholder="Aria Mehta"
                    className={`${styles.input} ${fieldErrors.name ? styles.inputInvalid : ''}`}
                    disabled={submitting}
                  />
                </div>
                {fieldErrors.name && (
                  <p id="register-name-error" className={styles.fieldError} role="alert">
                    {fieldErrors.name}
                  </p>
                )}
              </div>

              <div className={styles.field}>
                <label htmlFor="register-email" className={styles.label}>
                  Email
                </label>
                <div className={styles.inputWrap}>
                  <input
                    id="register-email"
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
                    aria-describedby={fieldErrors.email ? 'register-email-error' : undefined}
                    placeholder="name@example.com"
                    className={`${styles.input} ${fieldErrors.email ? styles.inputInvalid : ''}`}
                    disabled={submitting}
                  />
                </div>
                {fieldErrors.email && (
                  <p id="register-email-error" className={styles.fieldError} role="alert">
                    {fieldErrors.email}
                  </p>
                )}
              </div>

              <div className={styles.field}>
                <label htmlFor="register-password" className={styles.label}>
                  Password
                </label>
                <div className={styles.inputWrap}>
                  <input
                    id="register-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (fieldErrors.password) {
                        setFieldErrors((prev) => ({ ...prev, password: undefined }));
                      }
                    }}
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={
                      fieldErrors.password ? 'register-password-error' : 'register-password-hint'
                    }
                    placeholder="Minimum 8 characters"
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
                {fieldErrors.password ? (
                  <p id="register-password-error" className={styles.fieldError} role="alert">
                    {fieldErrors.password}
                  </p>
                ) : (
                  <p id="register-password-hint" className={styles.fieldHint}>
                    Use 8 to 128 characters.
                  </p>
                )}
              </div>

              <button type="submit" className={styles.submitBtn} disabled={submitting}>
                {submitting ? 'Creating Account…' : 'Create Account'}
              </button>
            </form>
          )}

          {!successEmail && googleEnabled && (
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

          <div className={styles.switchRow}>
            <span>Already a member?</span>
            <Link
              href={
                rawRedirect
                  ? `/login?next=${encodeURIComponent(redirectTarget)}`
                  : '/login'
              }
              className={styles.switchLink}
            >
              Sign In
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
