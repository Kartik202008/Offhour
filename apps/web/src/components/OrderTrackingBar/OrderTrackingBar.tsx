'use client';

import { Truck } from 'lucide-react';
import type { OrderRecord } from '@/lib/api';
import styles from './OrderTrackingBar.module.css';

interface OrderTrackingBarProps {
  order: OrderRecord;
}

const STAGES = [
  { key: 'placed', label: 'Ordered' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'packed', label: 'Packed' },
  { key: 'shipped', label: 'Shipped' },
  { key: 'delivered', label: 'Delivered' },
] as const;

function resolveStageIndex(order: OrderRecord): number {
  if (order.deliveredAt) return 4;
  if (order.status === 'FULFILLED' || order.shippedAt) return 3;
  if (order.status === 'PAYMENT_CONFIRMED') return 2;
  if (order.paymentMethod === 'COD' && order.status === 'PENDING') return 1;
  return 0;
}

function formatShortDate(iso?: string | null): string | null {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  } catch {
    return null;
  }
}

export function OrderTrackingBar({ order }: OrderTrackingBarProps) {
  const isCancelled = order.status === 'CANCELLED' || order.status === 'REFUNDED';
  const stageIdx = resolveStageIndex(order);
  const progressPct = (stageIdx / (STAGES.length - 1)) * 100;
  // Keep truck safely inside bar bounds at 0% and 100%
  const clampedTruckPct = Math.min(97, Math.max(3, progressPct));
  const isDelivered = stageIdx === 4;

  const headline = isCancelled
    ? order.status === 'REFUNDED'
      ? 'Order Refunded'
      : 'Order Cancelled'
    : isDelivered
    ? 'Delivered'
    : stageIdx === 3
    ? 'On the way — Shipped'
    : stageIdx === 2
    ? 'Confirmed & Preparing'
    : stageIdx === 1
    ? 'COD Order Confirmed'
    : 'Order Placed';

  return (
    <section className={styles.wrap} aria-label="Order tracking progress">
      <div className={styles.header}>
        <h2 className={styles.title}>Live Order Tracking</h2>
        <span className={`${styles.statusText} ${isCancelled ? styles.statusCancelled : ''}`}>
          {headline}
        </span>
      </div>

      {isCancelled ? (
        <div className={styles.cancelledBanner} role="status">
          This order is {order.status.toLowerCase()}. Reserved inventory has been released.
        </div>
      ) : (
        <>
          <div className={styles.trackContainer}>
            <div
              className={styles.rail}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressPct)}
              aria-label={`Order progress: ${headline}`}
            >
              <div className={styles.fill} style={{ width: `${progressPct}%` }} />
              <div className={styles.truckMarker} style={{ left: `${clampedTruckPct}%` }}>
                <span
                  className={`${styles.truckBubble} ${isDelivered ? styles.truckDelivered : ''}`}
                >
                  <Truck size={15} strokeWidth={1.6} aria-hidden="true" />
                </span>
                <span
                  className={`${styles.truckPointer} ${
                    isDelivered ? styles.truckPointerDelivered : ''
                  }`}
                />
              </div>
            </div>

            <div className={styles.steps}>
              {STAGES.map((stage, idx) => {
                const done = idx < stageIdx || (isDelivered && idx === stageIdx);
                const active = idx === stageIdx && !isDelivered;
                const dateLabel =
                  idx === 0
                    ? formatShortDate(order.createdAt)
                    : idx === 3
                    ? formatShortDate(order.shippedAt)
                    : idx === 4
                    ? formatShortDate(order.deliveredAt)
                    : null;

                return (
                  <div key={stage.key} className={styles.step}>
                    <span
                      className={`${styles.stepLabel} ${active ? styles.stepActive : ''} ${
                        done ? styles.stepDone : ''
                      }`}
                    >
                      {stage.label}
                    </span>
                    {dateLabel && <span className={styles.stepDate}>{dateLabel}</span>}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {(order.carrier || order.trackingNumber || order.trackingUrl) && (
        <div className={styles.metaBar}>
          <span>
            {order.carrier ? `Carrier: ${order.carrier}` : 'Carrier pending'}
            {order.trackingNumber ? ` · Tracking #${order.trackingNumber}` : ''}
          </span>
          {order.trackingUrl && (
            <a href={order.trackingUrl} target="_blank" rel="noopener noreferrer">
              Open Carrier Tracking →
            </a>
          )}
        </div>
      )}
    </section>
  );
}
