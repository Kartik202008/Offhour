'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fulfillAdminOrder,
  getAdminOrderById,
  getAdminOrders,
  issueAdminRefund,
  restockAdminRefund,
  type AdminOrderDetailResponse,
  type AdminOrderListItem,
} from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { OrderTrackingBar } from '@/components/OrderTrackingBar/OrderTrackingBar';
import styles from './AdminConsole.module.css';

export function AdminOrdersPanel() {
  const [orders, setOrders] = useState<AdminOrderListItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [selected, setSelected] = useState<AdminOrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const detailRef = useRef<HTMLElement>(null);
  const actionInFlightRef = useRef(false);

  const [carrier, setCarrier] = useState('BlueDart');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminOrders({ status: statusFilter || undefined, pageSize: 50 });
      setOrders(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load orders.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openDetail = async (orderId: string) => {
    setError(null);
    setOk(null);
    try {
      const detail = await getAdminOrderById(orderId);
      setSelected(detail);
      setCarrier(detail.order.carrier ?? 'BlueDart');
      setTrackingNumber(detail.order.trackingNumber ?? '');
      setTrackingUrl(detail.order.trackingUrl ?? '');
      setRefundAmount(String(detail.order.totalAmount));
      setTimeout(() => {
        detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load order detail.');
    }
  };

  const handleFulfill = async (markDelivered = false) => {
    if (!selected || actionInFlightRef.current) return;
    if (!carrier.trim() || !trackingNumber.trim()) {
      setError('Carrier and Tracking Number are required.');
      return;
    }
    actionInFlightRef.current = true;
    setBusyAction(markDelivered ? 'deliver' : 'fulfill');
    setError(null);
    setOk(null);
    try {
      await fulfillAdminOrder(selected.order.id, {
        carrier: carrier.trim(),
        trackingNumber: trackingNumber.trim(),
        trackingUrl: trackingUrl.trim() || undefined,
        ...(markDelivered ? { deliveredAt: new Date().toISOString() } : {}),
      });
      setOk(markDelivered ? 'Order marked as Delivered.' : 'Order fulfillment and tracking updated.');
      await openDetail(selected.order.id);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fulfill order.');
    } finally {
      actionInFlightRef.current = false;
      setBusyAction(null);
    }
  };

  const handleRefund = async () => {
    if (!selected || actionInFlightRef.current) return;
    const amt = Number(refundAmount);
    if (!Number.isInteger(amt) || amt <= 0) {
      setError('Refund amount must be a positive integer in paise.');
      return;
    }
    actionInFlightRef.current = true;
    setBusyAction('refund');
    setError(null);
    setOk(null);
    try {
      await issueAdminRefund(selected.order.id, {
        idempotencyKey: `adm-ref-${selected.order.id}-${amt}-${Date.now()}`,
        amount: amt,
        reason: refundReason.trim() || undefined,
      });
      setOk('Refund request submitted (TEST MODE).');
      await openDetail(selected.order.id);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to issue refund.');
    } finally {
      actionInFlightRef.current = false;
      setBusyAction(null);
    }
  };

  const handleRestock = async (refundId: string) => {
    if (!selected || actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setBusyAction(`restock:${refundId}`);
    setError(null);
    setOk(null);
    try {
      const res = await restockAdminRefund(refundId, 'Restocked via Admin Console');
      setOk(res.replayed ? 'Refund was already restocked.' : 'Inventory restocked successfully.');
      await openDetail(selected.order.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restock refund.');
    } finally {
      actionInFlightRef.current = false;
      setBusyAction(null);
    }
  };

  return (
    <div className={styles.panelPage}>
      {(error || ok) && (
        <div
          className={`${styles.toast} ${error ? styles.toastError : styles.toastOk}`}
          role={error ? 'alert' : 'status'}
        >
          <span>{error ?? ok}</span>
          <button
            type="button"
            className={styles.toastClose}
            aria-label="Dismiss notification"
            onClick={() => {
              setError(null);
              setOk(null);
            }}
          >
            ✕
          </button>
        </div>
      )}
      <div className="container">
        {error && <div className={styles.alertError}>{error}</div>}
        {ok && <div className={styles.alertOk}>{ok}</div>}

        <section className={styles.section}>
          <div className={styles.row} style={{ justifyContent: 'space-between', marginBottom: 16 }}>
            <h2 className={`display-heading ${styles.sectionTitle}`} style={{ margin: 0 }}>
              Orders ({orders.length})
            </h2>
            <div className={styles.actionsInline}>
              <select
                className={styles.select}
                aria-label="Filter orders by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="PAYMENT_PENDING">PAYMENT_PENDING</option>
                <option value="PAYMENT_CONFIRMED">PAYMENT_CONFIRMED</option>
                <option value="FULFILLED">FULFILLED</option>
                <option value="CANCELLED">CANCELLED</option>
                <option value="REFUNDED">REFUNDED</option>
              </select>
              <button type="button" className={styles.btn} onClick={() => void loadList()}>
                Refresh
              </button>
            </div>
          </div>

          {loading ? (
            <p className={styles.muted}>Loading orders…</p>
          ) : orders.length === 0 ? (
            <p className={styles.muted}>No orders match the current filter.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Status</th>
                    <th>Payment</th>
                    <th>Total</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id}>
                      <td className="tabular-nums">{o.orderNumber}</td>
                      <td>{o.customer.email}</td>
                      <td>
                        <span className={styles.badge}>{o.status}</span>
                      </td>
                      <td>
                        <span className={styles.badge}>{o.paymentStatus}</span>
                      </td>
                      <td className="tabular-nums">{formatMoney(o.totalAmount, o.currency)}</td>
                      <td>
                        <button type="button" className={styles.btn} onClick={() => void openDetail(o.id)}>
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {selected && (
          <section ref={detailRef} className={styles.section}>
            <div className={styles.row} style={{ justifyContent: 'space-between' }}>
              <h2 className={`display-heading ${styles.sectionTitle}`}>
                Order {selected.order.orderNumber}
              </h2>
              <button type="button" className={styles.btn} onClick={() => setSelected(null)}>
                Close
              </button>
            </div>
            <p className={styles.muted} style={{ marginBottom: 14 }}>
              Customer: {selected.customer.name ?? '—'} ({selected.customer.email}) · Method:{' '}
              {selected.order.paymentMethod ?? 'ONLINE'} · Status: {selected.order.status} · Payment:{' '}
              {selected.order.paymentStatus}
            </p>

            <OrderTrackingBar order={selected.order} />

            {(selected.order.status === 'PAYMENT_CONFIRMED' ||
              selected.order.status === 'FULFILLED' ||
              (selected.order.paymentMethod === 'COD' && selected.order.status === 'PENDING')) && (
              <div style={{ marginTop: 16 }}>
                <p className={styles.label}>Fulfillment &amp; Shipment Tracking</p>
                <div className={styles.row} style={{ marginTop: 8 }}>
                  <div className={styles.field}>
                    <label className={styles.label}>Carrier</label>
                    <input
                      className={styles.input}
                      value={carrier}
                      onChange={(e) => setCarrier(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Tracking Number</label>
                    <input
                      className={styles.input}
                      value={trackingNumber}
                      onChange={(e) => setTrackingNumber(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Tracking URL (optional)</label>
                    <input
                      className={styles.input}
                      value={trackingUrl}
                      onChange={(e) => setTrackingUrl(e.target.value)}
                      placeholder="https://..."
                    />
                  </div>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    disabled={busyAction !== null}
                    onClick={() => void handleFulfill(false)}
                  >
                    {busyAction === 'fulfill'
                      ? 'Saving…'
                      : selected.order.status === 'FULFILLED'
                        ? 'Update Tracking'
                        : 'Mark Shipped'}
                  </button>
                  {selected.order.status === 'FULFILLED' && !selected.order.deliveredAt && (
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={busyAction !== null}
                      onClick={() => void handleFulfill(true)}
                    >
                      {busyAction === 'deliver' ? 'Saving…' : 'Mark Delivered'}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div style={{ marginTop: 20 }}>
              <p className={styles.label}>Refunds (TEST MODE)</p>
              <div className={styles.row} style={{ marginTop: 8 }}>
                <div className={styles.field}>
                  <label className={styles.label}>Amount (paise)</label>
                  <input
                    className={styles.input}
                    type="number"
                    value={refundAmount}
                    onChange={(e) => setRefundAmount(e.target.value)}
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Reason</label>
                  <input
                    className={styles.input}
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    placeholder="Customer return"
                  />
                </div>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={busyAction !== null}
                  onClick={() => void handleRefund()}
                >
                  {busyAction === 'refund' ? 'Submitting…' : 'Issue Refund'}
                </button>
              </div>
              {selected.payments.flatMap((p) => p.refunds).length > 0 && (
                <div className={styles.tableWrap} style={{ marginTop: 12 }}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Refund ID</th>
                        <th>Amount</th>
                        <th>Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selected.payments
                        .flatMap((p) => p.refunds)
                        .map((r) => (
                          <tr key={r.id}>
                            <td className="tabular-nums">{r.providerRefundId ?? r.id.slice(0, 8)}</td>
                            <td className="tabular-nums">{formatMoney(r.amount, selected.order.currency)}</td>
                            <td>
                              <span className={styles.badge}>{r.status}</span>
                            </td>
                            <td>
                              {r.status === 'SUCCESS' && (
                                <button
                                  type="button"
                                  className={styles.btn}
                                  disabled={busyAction !== null}
                                  onClick={() => void handleRestock(r.id)}
                                >
                                  {busyAction === `restock:${r.id}` ? 'Restocking…' : 'Restock'}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div style={{ marginTop: 20 }}>
              <p className={styles.label}>Audit Timeline (OrderEvent)</p>
              <div className={styles.tableWrap} style={{ marginTop: 8 }}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Event</th>
                      <th>Actor</th>
                      <th>Transition</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.events.map((ev) => (
                      <tr key={ev.id}>
                        <td className="tabular-nums">{new Date(ev.createdAt).toLocaleString('en-IN')}</td>
                        <td>{ev.eventType}</td>
                        <td>{ev.actorType}</td>
                        <td>
                          {ev.fromStatus ?? '—'} → {ev.toStatus}
                        </td>
                        <td>{ev.reason ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
