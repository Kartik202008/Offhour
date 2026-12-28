'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import {
  ApiError,
  getMyLinkedAccounts,
  linkGoogleAccount,
  sendEmailVerification,
  updateUserProfile,
} from '@/lib/api';
import { validateProfileName } from '@/lib/account-validation';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { useWishlist } from '@/components/WishlistProvider/WishlistProvider';
import styles from './AccountProfileView.module.css';

function formatMemberDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AccountProfileView() {
  const { user, refreshSession } = useAuth();
  const { items: wishlistItems } = useWishlist();
  const searchParams = useSearchParams();

  const [name, setName] = useState(user?.name ?? '');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submitInFlightRef = useRef(false);

  const [linkedProviders, setLinkedProviders] = useState<string[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [linkingGoogle, setLinkingGoogle] = useState(false);
  const [sendingVerify, setSendingVerify] = useState(false);
  const [securityFeedback, setSecurityFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(() => {
    const err = searchParams.get('error');
    if (err === 'account_already_linked_to_different_user') {
      return {
        type: 'err',
        text: 'This Google account is already linked to another OFFHOUR user.',
      };
    }
    if (err === 'access_denied') {
      return { type: 'err', text: 'Google account linking was cancelled.' };
    }
    if (err) {
      return {
        type: 'err',
        text: `Unable to link Google account (${err.replace(/_/g, ' ')}).`,
      };
    }
    if (searchParams.get('linked') === 'google') {
      return { type: 'ok', text: 'Google account linked successfully.' };
    }
    return null;
  });

  const loadLinkedAccounts = useCallback(async () => {
    try {
      const res = await getMyLinkedAccounts();
      setLinkedProviders(res.items.map((i) => i.providerId));
    } catch {
      // Non-fatal: keep UI responsive
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  useEffect(() => {
    setName(user?.name ?? '');
  }, [user?.name]);

  useEffect(() => {
    if (user) {
      void loadLinkedAccounts();
    }
  }, [user, loadLinkedAccounts]);

  if (!user) return null;

  const isGoogleLinked = linkedProviders.includes('google');

  const handleLinkGoogle = async () => {
    setSecurityFeedback(null);
    setLinkingGoogle(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const res = await linkGoogleAccount(`${origin}/account?linked=google`);
      if (res?.url) {
        window.location.assign(res.url);
        return;
      }
      setSecurityFeedback({
        type: 'err',
        text: 'Google linking is not configured on the server yet.',
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await refreshSession();
        return;
      }
      setSecurityFeedback({
        type: 'err',
        text:
          err instanceof ApiError
            ? err.message
            : 'Unable to start Google account linking right now.',
      });
    } finally {
      setLinkingGoogle(false);
    }
  };

  const handleResendVerification = async () => {
    setSecurityFeedback(null);
    setSendingVerify(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      await sendEmailVerification(user.email, `${origin}/account`);
      setSecurityFeedback({
        type: 'ok',
        text: 'If email delivery is configured, a verification link has been sent (valid for 24 hours).',
      });
    } catch (err) {
      setSecurityFeedback({
        type: 'err',
        text:
          err instanceof ApiError
            ? err.message
            : 'Unable to send verification email right now.',
      });
    } finally {
      setSendingVerify(false);
    }
  };

  const isDirty = name.trim() !== (user.name ?? '').trim();

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitInFlightRef.current) return;
    setFormError(null);
    setSuccessMsg(null);

    const validationError = validateProfileName(name);
    if (validationError) {
      setFieldError(validationError);
      return;
    }

    submitInFlightRef.current = true;
    setFieldError(null);
    setSaving(true);
    try {
      await updateUserProfile({ name: name.trim() });
      await refreshSession();
      setSuccessMsg('Your profile name has been updated.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await refreshSession();
        return;
      }
      setFormError(
        err instanceof Error
          ? err.message
          : 'Unable to update your profile right now. Please try again.'
      );
    } finally {
      submitInFlightRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className={styles.wrap}>
      <header className={styles.header}>
        <span className="eyebrow">Account Dashboard</span>
        <h1 className={`display-heading ${styles.title}`}>Profile</h1>
        <p className={styles.subtitle}>
          Manage your personal details and jump quickly to your saved addresses and wishlist.
        </p>
      </header>

      {/* Real account summary cards — no fake orders or purchase stats */}
      <div className={styles.summaryGrid}>
        <dl className={styles.summaryCard}>
          <dt className="eyebrow">Membership Role</dt>
          <dd className={styles.summaryValue}>
            {user.role === 'ADMIN' ? 'Administrator' : 'Customer'}
          </dd>
        </dl>

        <dl className={styles.summaryCard}>
          <dt className="eyebrow">Member Since</dt>
          <dd className={styles.summaryValue}>{formatMemberDate(user.createdAt)}</dd>
        </dl>

        <Link href="/wishlist" className={styles.summaryLinkCard}>
          <span className="eyebrow">Saved Wishlist</span>
          <span className={styles.summaryLinkRow}>
            <span className={`${styles.summaryValue} tabular-nums`}>
              {wishlistItems.length} {wishlistItems.length === 1 ? 'piece' : 'pieces'}
            </span>
            <ArrowUpRight size={15} strokeWidth={1.3} aria-hidden="true" />
          </span>
        </Link>
      </div>

      {/* Editable Profile Details */}
      <section className={styles.panel} aria-labelledby="profile-details-heading">
        <div className={styles.panelHeader}>
          <h2 id="profile-details-heading" className={`display-heading ${styles.panelTitle}`}>
            Personal Details
          </h2>
          <span className={styles.verifyBadge}>
            {user.emailVerified ? 'Email verified' : 'Email unverified'}
          </span>
        </div>

        {successMsg && (
          <div className={styles.alertSuccess} role="status">
            {successMsg}
          </div>
        )}

        {formError && (
          <div className={styles.alertError} role="alert">
            {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} className={styles.form} noValidate>
          <div className={styles.field}>
            <label htmlFor="profile-name" className={styles.label}>
              Full Name
            </label>
            <input
              id="profile-name"
              name="name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (fieldError) setFieldError(null);
                if (successMsg) setSuccessMsg(null);
              }}
              aria-invalid={Boolean(fieldError)}
              aria-describedby={fieldError ? 'profile-name-error' : undefined}
              className={`${styles.input} ${fieldError ? styles.inputInvalid : ''}`}
              disabled={saving}
            />
            {fieldError && (
              <p id="profile-name-error" className={styles.fieldError} role="alert">
                {fieldError}
              </p>
            )}
          </div>

          <div className={styles.field}>
            <label htmlFor="profile-email" className={styles.label}>
              Email Address (Read-Only)
            </label>
            <input
              id="profile-email"
              name="email"
              type="email"
              value={user.email}
              readOnly
              aria-readonly="true"
              className={`${styles.input} ${styles.inputReadonly}`}
            />
            <p className={styles.fieldHint}>
              Email updates are not enabled on the current API.
            </p>
          </div>

          <div className={styles.actions}>
            <button
              type="submit"
              className={styles.saveBtn}
              disabled={saving || !isDirty}
            >
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      </section>

      <section className={styles.panel} aria-labelledby="security-connections-heading">
        <div className={styles.panelHeader}>
          <h2 id="security-connections-heading" className={`display-heading ${styles.panelTitle}`}>
            Security &amp; Connected Accounts
          </h2>
          <span className={styles.verifyBadge}>
            {accountsLoading
              ? 'Checking…'
              : isGoogleLinked
              ? 'Google connected'
              : 'Google not linked'}
          </span>
        </div>

        {securityFeedback && (
          <div
            className={
              securityFeedback.type === 'ok' ? styles.alertSuccess : styles.alertError
            }
            role={securityFeedback.type === 'ok' ? 'status' : 'alert'}
          >
            {securityFeedback.text}
          </div>
        )}

        <div className={styles.form}>
          {!user.emailVerified && (
            <div className={styles.field}>
              <span className={styles.label}>Email Verification</span>
              <p className={styles.fieldHint}>
                Verify your email address to enable full account security and trusted Google
                sign-in linking.
              </p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.saveBtn}
                  onClick={() => void handleResendVerification()}
                  disabled={sendingVerify}
                >
                  {sendingVerify ? 'Sending…' : 'Resend Verification Email'}
                </button>
              </div>
            </div>
          )}

          <div className={styles.field}>
            <span className={styles.label}>Google Account</span>
            <p className={styles.fieldHint}>
              {isGoogleLinked
                ? 'Your Google account is securely linked to this OFFHOUR profile.'
                : 'Link your Google account while signed in so you can use Continue with Google securely.'}
            </p>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.saveBtn}
                onClick={() => void handleLinkGoogle()}
                disabled={accountsLoading || isGoogleLinked || linkingGoogle}
              >
                {isGoogleLinked
                  ? 'Google Account Linked'
                  : linkingGoogle
                  ? 'Connecting to Google…'
                  : 'Link Google Account'}
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className={styles.quickRow}>
        <Link href="/account/addresses" className={styles.quickCard}>
          <span className="eyebrow">Shipping Book</span>
          <span className={styles.quickRowTitle}>
            <span>Manage Saved Addresses</span>
            <ArrowUpRight size={15} strokeWidth={1.3} aria-hidden="true" />
          </span>
        </Link>

        <Link href="/account/orders" className={styles.quickCard}>
          <span className="eyebrow">Orders &amp; Vouchers</span>
          <span className={styles.quickRowTitle}>
            <span>Track Orders &amp; Rewards</span>
            <ArrowUpRight size={15} strokeWidth={1.3} aria-hidden="true" />
          </span>
        </Link>
      </div>
    </div>
  );
}
