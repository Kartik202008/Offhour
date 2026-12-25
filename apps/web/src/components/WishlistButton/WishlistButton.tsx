'use client';

import { Heart } from 'lucide-react';
import { useWishlist } from '@/components/WishlistProvider/WishlistProvider';
import styles from './WishlistButton.module.css';

interface WishlistButtonProps {
  productId: string;
  productName: string;
  variant?: 'icon' | 'labeled';
  returnTo?: string;
  className?: string;
}

export function WishlistButton({
  productId,
  productName,
  variant = 'icon',
  returnTo,
  className = '',
}: WishlistButtonProps) {
  const { savedProductIds, pendingProductIds, toggleWishlist } = useWishlist();
  const isSaved = savedProductIds.has(productId);
  const isPending = pendingProductIds.has(productId);

  const label = isSaved
    ? `Remove ${productName} from wishlist`
    : `Save ${productName} to wishlist`;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void toggleWishlist(productId, returnTo);
      }}
      disabled={isPending}
      aria-pressed={isSaved}
      aria-label={label}
      className={`${variant === 'icon' ? styles.iconBtn : styles.labeledBtn} ${
        isSaved ? styles.saved : ''
      } ${className}`}
    >
      <Heart
        size={variant === 'icon' ? 15 : 14}
        strokeWidth={1.4}
        fill={isSaved ? 'currentColor' : 'none'}
        aria-hidden="true"
      />
      {variant === 'labeled' && (
        <span>
          {isPending ? 'Updating…' : isSaved ? 'Saved in Wishlist' : 'Save to Wishlist'}
        </span>
      )}
    </button>
  );
}
