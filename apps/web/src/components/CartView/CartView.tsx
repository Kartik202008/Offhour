'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { formatMoney } from '@/lib/format';
import { buildBagInquiryMessage } from '@/lib/whatsapp';
import { WhatsAppActionLink } from '@/components/ConciergeButton/WhatsAppActionLink';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { useCart } from '@/components/CartProvider/CartProvider';
import styles from './CartView.module.css';

export function CartView() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { items, itemCount, totalAmount, isLoading, error, updateQuantity, removeItem, clearAll } =
    useCart();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleQty = async (itemId: string, nextQty: number) => {
    if (busyId) return;
    setBusyId(itemId);
    setActionError(null);
    try {
      await updateQuantity(itemId, nextQty);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update quantity.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (itemId: string) => {
    if (busyId) return;
    setBusyId(itemId);
    setActionError(null);
    try {
      await removeItem(itemId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to remove item.');
    } finally {
      setBusyId(null);
    }
  };

  const handleClear = async () => {
    if (busyId) return;
    setBusyId('__clear__');
    setActionError(null);
    try {
      await clearAll();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to clear bag.');
    } finally {
      setBusyId(null);
    }
  };

  if (authLoading || (isAuthenticated && isLoading && items.length === 0)) {
    return (
      <main className={styles.page}>
        <div className="container">
          <div className={styles.stateCard} aria-busy="true">
            <span className="eyebrow">Shopping Bag</span>
            <p>Loading your bag…</p>
          </div>
        </div>
      </main>
    );
  }

  if (!isAuthenticated) {
    return (
      <main className={styles.page}>
        <div className="container">
          <div className={styles.stateCard}>
            <ShoppingBag size={24} strokeWidth={1.2} aria-hidden="true" />
            <span className="eyebrow">Member Bag</span>
            <h1 className={`display-heading ${styles.title}`}>Sign in to view your bag</h1>
            <p className={styles.subtitle}>
              Your shopping bag is securely linked to your OFFHOUR account.
            </p>
            <Link href="/login?next=%2Fcart" className={styles.secondaryBtn}>
              Sign In
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <div>
            <span className="eyebrow">OFFHOUR Archive</span>
            <h1 className={`display-heading ${styles.title}`}>Shopping Bag</h1>
            <p className={styles.subtitle}>
              {itemCount} {itemCount === 1 ? 'piece' : 'pieces'} reserved in your bag
            </p>
          </div>
          <Link href="/collection" className={styles.secondaryBtn}>
            Continue Browsing
          </Link>
        </header>

        {(error || actionError) && (
          <div className={styles.alertError} role="alert">
            {actionError ?? error}
          </div>
        )}

        {items.length === 0 ? (
          <div className={styles.stateCard}>
            <ShoppingBag size={24} strokeWidth={1.2} aria-hidden="true" />
            <h2 className="display-heading">Your bag is empty</h2>
            <p className={styles.subtitle}>Explore the current edition to add garments.</p>
            <Link href="/collection" className={styles.secondaryBtn}>
              Explore Collection
            </Link>
          </div>
        ) : (
          <div className={styles.layout}>
            <div className={styles.list}>
              {items.map((item) => {
                const unitPrice = Math.max(0, item.variant.product.price + item.variant.priceAdj);
                const maxQty = Math.min(10, Math.max(1, item.variant.stock));
                const isBusy = busyId === item.id;
                return (
                  <article key={item.id} className={styles.itemCard}>
                    <div className={styles.itemMeta}>
                      <h2 className={styles.itemName}>{item.variant.product.name}</h2>
                      <p className={styles.itemDetails}>
                        {item.variant.color} · Size {item.variant.size} · SKU {item.variant.sku}
                      </p>
                      <p className={`${styles.itemPrice} tabular-nums`}>
                        {formatMoney(unitPrice, item.variant.product.currency)} each
                      </p>
                    </div>

                    <div className={styles.controls}>
                      <div className={styles.qtyGroup} aria-label="Quantity selector">
                        <button
                          type="button"
                          className={styles.qtyBtn}
                          aria-label={`Decrease quantity for ${item.variant.product.name}`}
                          disabled={isBusy || item.quantity <= 1}
                          onClick={() => void handleQty(item.id, item.quantity - 1)}
                        >
                          <Minus size={13} strokeWidth={1.4} />
                        </button>
                        <span className={`${styles.qtyValue} tabular-nums`}>{item.quantity}</span>
                        <button
                          type="button"
                          className={styles.qtyBtn}
                          aria-label={`Increase quantity for ${item.variant.product.name}`}
                          disabled={isBusy || item.quantity >= maxQty}
                          onClick={() => void handleQty(item.id, item.quantity + 1)}
                        >
                          <Plus size={13} strokeWidth={1.4} />
                        </button>
                      </div>

                      <p className={`${styles.itemPrice} tabular-nums`}>
                        {formatMoney(unitPrice * item.quantity, item.variant.product.currency)}
                      </p>

                      <button
                        type="button"
                        className={styles.removeBtn}
                        disabled={isBusy}
                        onClick={() => void handleRemove(item.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            <aside className={styles.summary} aria-label="Order summary">
              <h2 className={`display-heading ${styles.summaryTitle}`}>Summary</h2>
              <div className={styles.summaryRow}>
                <span>Pieces ({itemCount})</span>
                <span className="tabular-nums">{formatMoney(totalAmount, 'INR')}</span>
              </div>
              <div className={styles.summaryRow}>
                <span>Shipping</span>
                <span>Complimentary</span>
              </div>
              <div className={styles.summaryTotal}>
                <span>Total</span>
                <span className="tabular-nums">{formatMoney(totalAmount, 'INR')}</span>
              </div>

              <Link href="/checkout" className={styles.primaryBtn}>
                Proceed to Checkout
              </Link>

              <button
                type="button"
                className={`${styles.secondaryBtn} ${styles.clearBtn}`}
                disabled={busyId !== null}
                onClick={() => void handleClear()}
              >
                <Trash2 size={13} strokeWidth={1.35} aria-hidden="true" />
                <span>Clear Bag</span>
              </button>

              <p className={styles.note}>
                Prices and stock are verified authoritatively by the server at checkout. Inventory is
                reserved for 15 minutes once your order is created.
              </p>
              <div style={{ marginTop: 12 }}>
                <WhatsAppActionLink
                  label="Need help? Chat on WhatsApp"
                  message={buildBagInquiryMessage(items.reduce((sum, i) => sum + i.quantity, 0))}
                  className={styles.continueLink}
                />
              </div>
            </aside>
          </div>
        )}
      </div>
    </main>
  );
}
