'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ExternalLink, Printer } from 'lucide-react';
import {
  cancelOrder,
  getOrderById,
  initOrderPayment,
  verifyOrderPayment,
  type OrderDetailResponse,
} from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { OrderTrackingBar } from '@/components/OrderTrackingBar/OrderTrackingBar';
import { WhatsAppActionLink } from '@/components/ConciergeButton/WhatsAppActionLink';
import { buildOrderInquiryMessage } from '@/lib/whatsapp';
import styles from './OrdersView.module.css';

interface RazorpayWindow extends Window {
  Razorpay?: new (options: Record<string, unknown>) => { open(): void };
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(false);
    if ((window as RazorpayWindow).Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function OrderDetailView({ orderId }: { orderId: string }) {
  const { user } = useAuth();
  const [data, setData] = useState<OrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedVoucher, setCopiedVoucher] = useState(false);

  const loadOrder = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getOrderById(orderId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load order.');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  const handleCancel = async () => {
    if (!data || busy) return;
    if (!window.confirm('Cancel this order and release reserved inventory?')) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await cancelOrder(orderId, reason.trim() || undefined);
      setFeedback('Order cancelled and reserved stock released.');
      await loadOrder();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel order.');
    } finally {
      setBusy(false);
    }
  };

  const handlePayNow = async () => {
    if (!data || busy) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const init = await initOrderPayment(orderId);
      const loaded = await loadRazorpayScript();
      const RazorpayCtor = (window as RazorpayWindow).Razorpay;
      if (!loaded || !RazorpayCtor) {
        setFeedback('Razorpay TEST checkout script could not load in this browser.');
        return;
      }
      const rzp = new RazorpayCtor({
        key: init.keyId,
        amount: init.razorpayOrder.amount,
        currency: init.razorpayOrder.currency,
        name: 'OFFHOUR',
        description: `Order ${data.order.orderNumber} (TEST MODE)`,
        order_id: init.razorpayOrder.id,
        prefill: { name: user?.name ?? '', email: user?.email ?? '' },
        theme: { color: '#141210' },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          await verifyOrderPayment(orderId, {
            razorpayOrderId: resp.razorpay_order_id,
            razorpayPaymentId: resp.razorpay_payment_id,
            razorpaySignature: resp.razorpay_signature,
          });
          setFeedback('Payment submitted for verification.');
          await loadOrder();
        },
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize payment.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className={styles.empty} aria-busy="true">
        Loading order details…
      </div>
    );
  }

  if (!data) {
    return (
      <div>
        <Link href="/account/orders" className={styles.backLink}>
          <ArrowLeft size={13} /> Back to Orders
        </Link>
        <div className={styles.alertError}>{error ?? 'Order not found.'}</div>
      </div>
    );
  }

  const { order, items, issuedVoucher } = data;
  const addr = order.addressSnapshot;
  const isCod = order.paymentMethod === 'COD';
  const canCancelOrPay =
    (order.status === 'PENDING' ||
      order.status === 'PAYMENT_PENDING' ||
      order.status === 'RAZORPAY_FAILED') &&
    order.paymentStatus !== 'SUCCESS' &&
    order.paymentStatus !== 'REFUNDED';

  return (
    <div>
      <Link href="/account/orders" className={styles.backLink}>
        <ArrowLeft size={13} /> Back to Orders
      </Link>

      <header className={styles.header}>
        <span className="eyebrow">Order Detail</span>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.75rem',
          }}
        >
          <h1 className={`display-heading ${styles.title}`}>{order.orderNumber}</h1>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => window.print()}
            aria-label="Print or download tax invoice PDF"
          >
            <Printer size={14} strokeWidth={1.5} style={{ marginRight: 6 }} />
            Print / Save Invoice PDF
          </button>
        </div>
        <p className={styles.subtitle}>
          Status: <strong>{order.status.replace(/_/g, ' ')}</strong> · Payment:{' '}
          <strong>{isCod ? 'Cash on Delivery (COD)' : order.paymentStatus}</strong>
        </p>
      </header>

      {issuedVoucher && (
        <section className={styles.panel}>
          <span className="eyebrow">7% Reward Voucher Earned</span>
          <h2 className={`display-heading ${styles.panelTitle}`} style={{ marginTop: 6 }}>
            {issuedVoucher.code} — {formatMoney(issuedVoucher.amount, issuedVoucher.currency)}
          </h2>
          <p className={styles.subtitle}>
            Use this code on your next order. Valid until{' '}
            {new Date(issuedVoucher.expiresAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}.
          </p>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(issuedVoucher.code);
                  setCopiedVoucher(true);
                  setTimeout(() => setCopiedVoucher(false), 2000);
                } catch {
                  setCopiedVoucher(false);
                }
              }}
            >
              {copiedVoucher ? 'Copied!' : 'Copy Voucher Code'}
            </button>
            <Link href="/account/vouchers" className={styles.secondaryBtn}>
              All Vouchers
            </Link>
          </div>
        </section>
      )}

      {error && (
        <div className={styles.alertError} role="alert">
          {error}
        </div>
      )}
      {feedback && (
        <div className={styles.alertOk} role="status">
          {feedback}
        </div>
      )}

      <OrderTrackingBar order={order} />

      {(order.carrier || order.trackingNumber) && (
        <section className={styles.panel}>
          <h2 className={`display-heading ${styles.panelTitle}`}>Shipment Tracking</h2>
          <p className={styles.subtitle}>
            Carrier: <strong>{order.carrier ?? '—'}</strong> · Tracking:{' '}
            <strong className="tabular-nums">{order.trackingNumber ?? '—'}</strong>
          </p>
          {order.shippedAt && (
            <p className={styles.meta}>
              Shipped {new Date(order.shippedAt).toLocaleString('en-IN')}
            </p>
          )}
          {order.deliveredAt && (
            <p className={styles.meta}>
              Delivered {new Date(order.deliveredAt).toLocaleString('en-IN')}
            </p>
          )}
          {order.trackingUrl && (
            <div className={styles.actions}>
              <a
                href={order.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.secondaryBtn}
              >
                Track Package <ExternalLink size={12} />
              </a>
            </div>
          )}
        </section>
      )}

      <section className={styles.panel}>
        <h2 className={`display-heading ${styles.panelTitle}`}>Pieces</h2>
        {items.map((item) => (
          <div key={item.id} className={styles.itemRow}>
            <div>
              <p>{item.name}</p>
              <p className={styles.meta}>
                SKU {item.sku} · Qty {item.quantity} × {formatMoney(item.unitPrice, order.currency)}
              </p>
            </div>
            <span className="tabular-nums">{formatMoney(item.totalPrice, order.currency)}</span>
          </div>
        ))}
        {(order.discountAmount ?? 0) > 0 && (
          <>
            <div className={styles.itemRow}>
              <span>Subtotal</span>
              <span className="tabular-nums">
                {formatMoney(order.subtotalAmount ?? order.totalAmount, order.currency)}
              </span>
            </div>
            <div className={styles.itemRow}>
              <span>Voucher Discount ({order.appliedVoucherCode})</span>
              <span className="tabular-nums">
                -{formatMoney(order.discountAmount ?? 0, order.currency)}
              </span>
            </div>
          </>
        )}
        <div className={styles.itemRow}>
          <strong>Total</strong>
          <strong className="tabular-nums">{formatMoney(order.totalAmount, order.currency)}</strong>
        </div>
      </section>

      <section className={styles.panel}>
        <h2 className={`display-heading ${styles.panelTitle}`}>Shipping Address</h2>
        <p className={styles.subtitle}>
          {String(addr.recipientName ?? '')}
          {addr.phone ? ` · ${String(addr.phone)}` : ''}
        </p>
        <p className={styles.meta}>
          {String(addr.line1 ?? '')}
          {addr.line2 ? `, ${String(addr.line2)}` : ''}, {String(addr.city ?? '')},{' '}
          {String(addr.state ?? '')} {String(addr.postalCode ?? '')}, {String(addr.country ?? '')}
        </p>
        <div className={styles.actions} style={{ marginTop: 12 }}>
          <WhatsAppActionLink
            label="Order Support on WhatsApp"
            message={buildOrderInquiryMessage(order.orderNumber)}
            className={styles.secondaryBtn}
          />
        </div>
      </section>

      {canCancelOrPay && (
        <section className={styles.panel}>
          <h2 className={`display-heading ${styles.panelTitle}`}>Manage Unpaid Order</h2>
          <label className={styles.meta} htmlFor="cancel-reason">
            Optional cancellation reason
          </label>
          <input
            id="cancel-reason"
            type="text"
            className={styles.input}
            placeholder="e.g. Changed size"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className={styles.actions}>
            {!isCod && (
              <button type="button" className={styles.primaryBtn} disabled={busy} onClick={() => void handlePayNow()}>
                {busy ? 'Please wait…' : 'Pay Now (TEST MODE)'}
              </button>
            )}
            <button type="button" className={styles.dangerBtn} disabled={busy} onClick={() => void handleCancel()}>
              Cancel Order
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
