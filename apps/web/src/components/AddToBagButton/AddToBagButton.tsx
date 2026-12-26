'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShoppingBag, Zap } from 'lucide-react';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { useCart } from '@/components/CartProvider/CartProvider';
import styles from './AddToBagButton.module.css';

interface AddToBagButtonProps {
  variantId: string | null;
  disabled?: boolean;
  returnTo: string;
}

export function AddToBagButton({ variantId, disabled, returnTo }: AddToBagButtonProps) {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const { addItem } = useCart();

  const [busyMode, setBusyMode] = useState<'bag' | 'buy' | null>(null);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAction = async (mode: 'bag' | 'buy') => {
    if (!variantId || disabled || busyMode) return;
    if (!isAuthenticated) {
      const next = mode === 'buy' ? '/checkout' : returnTo;
      router.push(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    setBusyMode(mode);
    setAdded(false);
    setError(null);
    try {
      await addItem(variantId, 1);
      if (mode === 'buy') {
        router.push('/checkout');
        return;
      }
      setAdded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add piece to bag.');
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className={styles.wrap}>
      <div className={styles.btnRow}>
        <button
          type="button"
          className={styles.btn}
          disabled={disabled || !variantId || busyMode !== null}
          onClick={() => void handleAction('bag')}
        >
          <ShoppingBag size={14} strokeWidth={1.4} aria-hidden="true" />
          <span>
            {disabled ? 'Out of Stock' : busyMode === 'bag' ? 'Adding…' : 'Add to Bag'}
          </span>
        </button>

        <button
          type="button"
          className={styles.buyNowBtn}
          disabled={disabled || !variantId || busyMode !== null}
          onClick={() => void handleAction('buy')}
        >
          <Zap size={14} strokeWidth={1.4} aria-hidden="true" />
          <span>{busyMode === 'buy' ? 'Opening…' : 'Buy Now'}</span>
        </button>
      </div>

      {added && (
        <div className={styles.feedback} role="status" aria-live="polite">
          <span>Added to your shopping bag.</span>
          <Link href="/cart" className={styles.viewBag}>
            View Bag
          </Link>
        </div>
      )}

      {error && (
        <p className={styles.feedbackErr} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
