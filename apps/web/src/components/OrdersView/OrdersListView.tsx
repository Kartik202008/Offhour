'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getOrders, type OrderRecord } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import styles from './OrdersView.module.css';

function badgeTone(status: string): string {
  if (status === 'PAYMENT_CONFIRMED' || status === 'FULFILLED') return styles.badgeGood;
  if (status === 'CANCELLED' || status === 'RAZORPAY_FAILED') return styles.badgeBad;
  if (status === 'PENDING' || status === 'PAYMENT_PENDING' || status === 'REFUNDED')
    return styles.badgeWarn;
  return '';
}

export function OrdersListView() {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getOrders(1, 50)
      .then((res) => setOrders(res.items))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load orders.'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <header className={styles.header}>
        <span className="eyebrow">Order Archive</span>
        <h1 className={`display-heading ${styles.title}`}>Orders</h1>
        <p className={styles.subtitle}>Track shipments, payment status, and order history.</p>
      </header>

      {error && (
        <div className={styles.alertError} role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <div className={styles.empty} aria-busy="true">
          Loading your orders…
        </div>
      ) : orders.length === 0 ? (
        <div className={styles.empty}>
          <p className={styles.subtitle}>You have not placed any orders yet.</p>
          <br />
          <Link href="/collection" className={styles.secondaryBtn}>
            Explore Collection
          </Link>
        </div>
      ) : (
        <div className={styles.list}>
          {orders.map((order) => (
            <Link key={order.id} href={`/account/orders/${order.id}`} className={styles.card}>
              <div>
                <p className={styles.orderNum}>{order.orderNumber}</p>
                <p className={styles.meta}>
                  Placed {new Date(order.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
                </p>
                {order.trackingNumber && (
                  <p className={styles.meta}>
                    {order.carrier ? `${order.carrier} · ` : ''}Tracking {order.trackingNumber}
                  </p>
                )}
              </div>

              <div className={styles.right}>
                <span className={`${styles.badge} ${badgeTone(order.status)}`}>
                  {order.status.replace(/_/g, ' ')}
                </span>
                <span className="tabular-nums">{formatMoney(order.totalAmount, order.currency)}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
