'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { ApiError, updateUserProfile } from '@/lib/api';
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

  const [name, setName] = useState(user?.name ?? '');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submitInFlightRef = useRef(false);

  useEffect(() => {
    setName(user?.name ?? '');
  }, [user?.name]);

  if (!user) return null;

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

      <div className={styles.quickRow}>
        <Link href="/account/addresses" className={styles.quickCard}>
          <span className="eyebrow">Shipping Book</span>
          <span className={styles.quickRowTitle}>
            <span>Manage Saved Addresses</span>
            <ArrowUpRight size={15} strokeWidth={1.3} aria-hidden="true" />
          </span>
        </Link>

        <div className={styles.phaseNote}>
          <span className="eyebrow">Orders &amp; Checkout</span>
          <p className={styles.phaseCopy}>
            Order history, bag, and verified INR Razorpay checkout launch in Phase 3.
          </p>
        </div>
      </div>
    </div>
  );
}
