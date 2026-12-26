'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getVouchers, type VoucherRecord } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import styles from '@/components/OrdersView/OrdersView.module.css';

export function VouchersView() {
  const [vouchers, setVouchers] = useState<VoucherRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    getVouchers()
      .then((res) => setVouchers(res.items))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load vouchers.'))
      .finally(() => setLoading(false));
  }, []);

  const handleCopy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      setCopiedCode(null);
    }
  };

  return (
    <div>
      <header className={styles.header}>
        <span className="eyebrow">OFFHOUR Rewards</span>
        <h1 className={`display-heading ${styles.title}`}>Reward Vouchers</h1>
        <p className={styles.subtitle}>
          Every order earns a 7% voucher valid for 90 days on your next purchase.
        </p>
      </header>

      {error && (
        <div className={styles.alertError} role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <div className={styles.empty} aria-busy="true">
          Loading vouchers…
        </div>
      ) : vouchers.length === 0 ? (
        <div className={styles.empty}>
          <p className={styles.subtitle}>
            No vouchers yet. Place an order to earn your first 7% reward voucher.
          </p>
          <br />
          <Link href="/collection" className={styles.secondaryBtn}>
            Explore Collection
          </Link>
        </div>
      ) : (
        <div className={styles.list}>
          {vouchers.map((v) => {
            const expired = new Date(v.expiresAt).getTime() <= Date.now();
            const statusLabel = v.isUsed ? 'Used' : expired ? 'Expired' : 'Active';
            return (
              <div key={v.id} className={styles.card}>
                <div>
                  <p className={`${styles.orderNum} tabular-nums`}>{v.code}</p>
                  <p className={styles.meta}>
                    Value: <strong>{formatMoney(v.amount, v.currency)}</strong> · Expires{' '}
                    {new Date(v.expiresAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
                  </p>
                </div>

                <div className={styles.right}>
                  <span
                    className={`${styles.badge} ${
                      v.isUsed || expired ? styles.badgeBad : styles.badgeGood
                    }`}
                  >
                    {statusLabel}
                  </span>
                  {!v.isUsed && !expired && (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => void handleCopy(v.code)}
                    >
                      {copiedCode === v.code ? 'Copied' : 'Copy Code'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
