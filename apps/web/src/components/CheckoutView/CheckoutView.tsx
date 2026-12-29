'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import type { Address } from '@offhour/shared';
import {
  checkoutOrder,
  getAddresses,
  getVouchers,
  initOrderPayment,
  validateVoucher,
  verifyOrderPayment,
  type VoucherRecord,
} from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { getForfeitedVoucherAmount } from '@/lib/checkout-voucher';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { useCart } from '@/components/CartProvider/CartProvider';
import styles from './CheckoutView.module.css';

interface RazorpayCheckoutInstance {
  open(): void;
}

interface RazorpayWindow extends Window {
  Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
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

export function CheckoutView() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { items, totalAmount, isLoading: cartLoading, refreshCart } = useCart();

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'COD' | 'ONLINE'>('COD');
  const [availableVouchers, setAvailableVouchers] = useState<VoucherRecord[]>([]);
  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<VoucherRecord | null>(null);
  const [voucherMessage, setVoucherMessage] = useState<string | null>(null);
  const [voucherBusy, setVoucherBusy] = useState(false);

  const [addrLoading, setAddrLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>('');
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!idempotencyKeyRef.current && typeof crypto !== 'undefined' && crypto.randomUUID) {
      idempotencyKeyRef.current = `chk-${crypto.randomUUID()}`;
    }
  }, []);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.replace('/login?next=%2Fcheckout');
    }
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!isAuthenticated) return;
    setAddrLoading(true);
    Promise.all([getAddresses(), getVouchers().catch(() => ({ items: [] as VoucherRecord[] }))])
      .then(([addrRes, voucherRes]) => {
        setAddresses(addrRes.items);
        const def = addrRes.items.find((a) => a.isDefault) ?? addrRes.items[0];
        if (def) setSelectedAddressId(def.id);
        const now = Date.now();
        setAvailableVouchers(
          voucherRes.items.filter((v) => !v.isUsed && new Date(v.expiresAt).getTime() > now)
        );
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load saved addresses.');
      })
      .finally(() => setAddrLoading(false));
  }, [isAuthenticated]);

  const handleApplyVoucher = async (codeOverride?: string) => {
    const code = (codeOverride ?? voucherInput).trim().toUpperCase();
    if (!code || voucherBusy) return;
    setVoucherBusy(true);
    setVoucherMessage(null);
    setError(null);
    try {
      const res = await validateVoucher(code);
      setAppliedVoucher(res.voucher);
      setVoucherInput(res.voucher.code);
      setVoucherMessage(`Applied ${res.voucher.code} (-${formatMoney(res.voucher.amount, 'INR')})`);
      // Reset idempotency key when checkout payload changes
      if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        idempotencyKeyRef.current = `chk-${crypto.randomUUID()}`;
      }
    } catch (err) {
      setAppliedVoucher(null);
      setVoucherMessage(null);
      setError(err instanceof Error ? err.message : 'Invalid voucher code.');
    } finally {
      setVoucherBusy(false);
    }
  };

  const handleRemoveVoucher = () => {
    setAppliedVoucher(null);
    setVoucherInput('');
    setVoucherMessage(null);
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      idempotencyKeyRef.current = `chk-${crypto.randomUUID()}`;
    }
  };

  const handlePlaceOrder = async () => {
    if (inFlightRef.current) return;
    if (!selectedAddressId) {
      setError('Please select a shipping address.');
      return;
    }
    inFlightRef.current = true;
    setSubmitting(true);
    setError(null);
    setStatusMessage('Reserving inventory and creating your order…');

    try {
      const key =
        idempotencyKeyRef.current || `chk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      idempotencyKeyRef.current = key;

      const created = await checkoutOrder({
        addressId: selectedAddressId,
        idempotencyKey: key,
        paymentMethod,
        ...(appliedVoucher ? { voucherCode: appliedVoucher.code } : {}),
      });
      const orderId = created.order.id;

      await refreshCart();

      // Cash on Delivery or zero-total voucher-paid orders — skip Razorpay checkout
      if (paymentMethod === 'COD' || created.order.status === 'PAYMENT_CONFIRMED') {
        router.push(`/account/orders/${orderId}`);
        return;
      }

      setStatusMessage('Order created. Initializing Razorpay TEST MODE payment…');
      let paymentInit;
      try {
        paymentInit = await initOrderPayment(orderId);
      } catch (payErr) {
        setStatusMessage(
          payErr instanceof Error
            ? `Order created (${created.order.orderNumber}). ${payErr.message}`
            : `Order created (${created.order.orderNumber}). Payment can be completed from order details.`
        );
        router.push(`/account/orders/${orderId}`);
        return;
      }

      const loaded = await loadRazorpayScript();
      const RazorpayCtor = (window as RazorpayWindow).Razorpay;
      if (!loaded || !RazorpayCtor) {
        router.push(`/account/orders/${orderId}`);
        return;
      }

      const rzp = new RazorpayCtor({
        key: paymentInit.keyId,
        amount: paymentInit.razorpayOrder.amount,
        currency: paymentInit.razorpayOrder.currency,
        name: 'OFFHOUR',
        description: `Order ${created.order.orderNumber} (TEST MODE)`,
        order_id: paymentInit.razorpayOrder.id,
        prefill: {
          name: user?.name ?? '',
          email: user?.email ?? '',
        },
        theme: { color: '#141210' },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            await verifyOrderPayment(orderId, {
              razorpayOrderId: resp.razorpay_order_id,
              razorpayPaymentId: resp.razorpay_payment_id,
              razorpaySignature: resp.razorpay_signature,
            });
          } finally {
            router.push(`/account/orders/${orderId}`);
          }
        },
        modal: {
          ondismiss: () => {
            router.push(`/account/orders/${orderId}`);
          },
        },
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete checkout.');
      setStatusMessage(null);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  if (authLoading || !isAuthenticated || (cartLoading && items.length === 0)) {
    return (
      <main className={styles.page}>
        <div className="container">
          <div className={styles.stateCard} aria-busy="true">
            <span className="eyebrow">Checkout</span>
            <p>Preparing checkout…</p>
          </div>
        </div>
      </main>
    );
  }

  if (items.length === 0 && !submitting) {
    return (
      <main className={styles.page}>
        <div className="container">
          <div className={styles.stateCard}>
            <span className="eyebrow">Checkout</span>
            <h1 className="display-heading">Your bag is empty</h1>
            <Link href="/collection" className={styles.secondaryBtn}>
              Explore Collection
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const discountPaise = appliedVoucher ? Math.min(appliedVoucher.amount, totalAmount) : 0;
  const finalPayable = Math.max(0, totalAmount - discountPaise);
  const forfeitedVoucherPaise = getForfeitedVoucherAmount(appliedVoucher?.amount, totalAmount);
  const nextOrderReward = Math.floor(totalAmount * 0.07);

  return (
    <main className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <div>
            <span className="eyebrow">OFFHOUR Atelier</span>
            <h1 className={`display-heading ${styles.title}`}>Checkout</h1>
          </div>
          <span className={styles.testBadge}>
            <ShieldCheck size={13} strokeWidth={1.5} aria-hidden="true" />
            <span>COD &amp; Razorpay TEST MODE</span>
          </span>
        </header>

        {error && (
          <div className={styles.alertError} role="alert">
            {error}
          </div>
        )}
        {statusMessage && (
          <div className={styles.alertInfo} role="status" aria-live="polite">
            {statusMessage}
          </div>
        )}

        <div className={styles.layout}>
          <div>
            <section className={styles.section} aria-labelledby="checkout-address-heading">
              <h2 id="checkout-address-heading" className={`display-heading ${styles.sectionTitle}`}>
                Shipping Address
              </h2>

              {addrLoading ? (
                <p>Loading saved addresses…</p>
              ) : addresses.length === 0 ? (
                <div>
                  <p className={styles.addressText}>
                    You have no saved addresses yet. Add one to continue checkout.
                  </p>
                  <br />
                  <Link href="/account/addresses" className={styles.secondaryBtn}>
                    Add Shipping Address
                  </Link>
                </div>
              ) : (
                <div className={styles.addressList} role="radiogroup" aria-label="Select address">
                  {addresses.map((addr) => {
                    const selected = addr.id === selectedAddressId;
                    return (
                      <label
                        key={addr.id}
                        className={`${styles.addressOption} ${selected ? styles.addressOptionSelected : ''}`}
                      >
                        <input
                          type="radio"
                          name="shippingAddress"
                          value={addr.id}
                          checked={selected}
                          onChange={() => setSelectedAddressId(addr.id)}
                        />
                        <div className={styles.addressText}>
                          <p className={styles.addressName}>
                            {addr.recipientName}
                            {addr.isDefault ? ' · Default' : ''}
                          </p>
                          <p>
                            {addr.line1}
                            {addr.line2 ? `, ${addr.line2}` : ''}
                          </p>
                          <p>
                            {addr.city}, {addr.state} {addr.postalCode}, {addr.country}
                          </p>
                          <p>{addr.phone}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </section>

            <section className={styles.section} aria-labelledby="checkout-payment-heading">
              <h2 id="checkout-payment-heading" className={`display-heading ${styles.sectionTitle}`}>
                Payment Method
              </h2>
              <div className={styles.addressList} role="radiogroup" aria-label="Payment method">
                <label
                  className={`${styles.addressOption} ${
                    paymentMethod === 'COD' ? styles.addressOptionSelected : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="COD"
                    checked={paymentMethod === 'COD'}
                    onChange={() => setPaymentMethod('COD')}
                  />
                  <div className={styles.addressText}>
                    <p className={styles.addressName}>Cash on Delivery (COD)</p>
                    <p>Pay when your order arrives at your doorstep.</p>
                  </div>
                </label>

                <label
                  className={`${styles.addressOption} ${
                    paymentMethod === 'ONLINE' ? styles.addressOptionSelected : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="ONLINE"
                    checked={paymentMethod === 'ONLINE'}
                    onChange={() => setPaymentMethod('ONLINE')}
                  />
                  <div className={styles.addressText}>
                    <p className={styles.addressName}>Online Payment (Razorpay TEST MODE)</p>
                    <p>UPI, cards, or net banking in sandbox mode.</p>
                  </div>
                </label>
              </div>
            </section>

            <section className={styles.section} aria-labelledby="checkout-voucher-heading">
              <h2 id="checkout-voucher-heading" className={`display-heading ${styles.sectionTitle}`}>
                Reward Voucher
              </h2>
              <div className={styles.voucherRow}>
                <input
                  type="text"
                  className={styles.voucherInput}
                  placeholder="Enter voucher code (e.g. OFF7-XXXXXX)"
                  value={voucherInput}
                  onChange={(e) => setVoucherInput(e.target.value)}
                />
                {appliedVoucher ? (
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={handleRemoveVoucher}
                  >
                    Remove
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={voucherBusy || !voucherInput.trim()}
                    onClick={() => void handleApplyVoucher()}
                  >
                    {voucherBusy ? 'Checking…' : 'Apply'}
                  </button>
                )}
              </div>

              {voucherMessage && <p className={styles.rewardNote}>{voucherMessage}</p>}

              {availableVouchers.length > 0 && (
                <div className={styles.chipRow}>
                  {availableVouchers.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      className={styles.chip}
                      onClick={() => void handleApplyVoucher(v.code)}
                    >
                      Use {v.code} ({formatMoney(v.amount, v.currency)})
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className={styles.section} aria-labelledby="checkout-items-heading">
              <h2 id="checkout-items-heading" className={`display-heading ${styles.sectionTitle}`}>
                Pieces
              </h2>
              {items.map((item) => {
                const unitPrice = Math.max(0, item.variant.product.price + item.variant.priceAdj);
                return (
                  <div key={item.id} className={styles.itemRow}>
                    <div>
                      <p>{item.variant.product.name}</p>
                      <p className={styles.itemSub}>
                        {item.variant.color} · {item.variant.size} × {item.quantity}
                      </p>
                    </div>
                    <span className="tabular-nums">
                      {formatMoney(unitPrice * item.quantity, item.variant.product.currency)}
                    </span>
                  </div>
                );
              })}
            </section>
          </div>

          <aside className={styles.summary}>
            <h2 className={`display-heading ${styles.sectionTitle}`}>Order Total</h2>
            <div className={styles.subtotalLine}>
              <span>Subtotal</span>
              <span className="tabular-nums">{formatMoney(totalAmount, 'INR')}</span>
            </div>
            {discountPaise > 0 && (
              <div className={styles.discountLine}>
                <span>Voucher ({appliedVoucher?.code})</span>
                <span className="tabular-nums">-{formatMoney(discountPaise, 'INR')}</span>
              </div>
            )}
            <div className={styles.totalRow}>
              <span>Total (INR)</span>
              <span className="tabular-nums">{formatMoney(finalPayable, 'INR')}</span>
            </div>

            {forfeitedVoucherPaise > 0 && (
              <div className={styles.alertInfo} role="note" style={{ marginTop: 12, marginBottom: 12 }}>
                This voucher exceeds your order total. The unused balance of{' '}
                <strong className="tabular-nums">{formatMoney(forfeitedVoucherPaise, 'INR')}</strong>{' '}
                will be forfeited when you place this order and cannot be carried forward.
              </div>
            )}

            <button
              type="button"
              className={styles.primaryBtn}
              disabled={submitting || !selectedAddressId || items.length === 0}
              onClick={() => void handlePlaceOrder()}
            >
              {submitting
                ? 'Processing…'
                : finalPayable === 0
                ? 'Complete Order with Voucher'
                : paymentMethod === 'COD'
                ? 'Place Order (Cash on Delivery)'
                : 'Place Order & Pay (TEST)'}
            </button>

            {nextOrderReward > 0 && finalPayable > 0 && (
              <div className={styles.rewardNote}>
                You will earn a <strong>7% reward voucher</strong> (
                <strong>{formatMoney(nextOrderReward, 'INR')}</strong>) after{' '}
                {paymentMethod === 'COD' ? 'your COD order is dispatched' : 'payment confirmation'}.
              </div>
            )}

            <p className={styles.note}>
              All totals, discounts, and inventory availability are verified authoritatively by the
              server. Online payments run strictly in Razorpay TEST MODE.
            </p>
          </aside>
        </div>
      </div>
    </main>
  );
}
