'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, Trash2 } from 'lucide-react';
import { formatMoney } from '@/lib/format';
import { getCuratedMedia, resolveProductEditorialImage } from '@/lib/imagery';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { useWishlist } from '@/components/WishlistProvider/WishlistProvider';
import styles from './WishlistView.module.css';

export function WishlistView() {
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const {
    items,
    pendingProductIds,
    isLoading: wishlistLoading,
    error,
    refreshWishlist,
    removeItem,
  } = useWishlist();

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.replace('/login?next=%2Fwishlist');
    }
  }, [authLoading, isAuthenticated, router]);

  if (authLoading || (!isAuthenticated && !error)) {
    return (
      <div className={styles.stateBox} aria-busy="true" aria-live="polite">
        <span className="eyebrow">Member Archive</span>
        <p className={styles.stateBody}>Checking your session…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.stateBox} role="alert">
        <span className="eyebrow">Wishlist Error</span>
        <h2 className={`display-heading ${styles.stateTitle}`}>Unable to load saved pieces</h2>
        <p className={styles.stateBody}>{error}</p>
        <button
          type="button"
          className={styles.primaryBtn}
          onClick={() => void refreshWishlist()}
        >
          Retry
        </button>
      </div>
    );
  }

  if (wishlistLoading && items.length === 0) {
    return (
      <div className={styles.grid} aria-busy="true" aria-label="Loading wishlist">
        {Array.from({ length: 3 }).map((_, idx) => (
          <div key={idx} className={styles.skeletonCard}>
            <div className={styles.skeletonMedia} />
            <div className={styles.skeletonLine} />
            <div className={styles.skeletonLineShort} />
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className={styles.stateBox} role="status">
        <span className="eyebrow">Saved Archive</span>
        <h2 className={`display-heading ${styles.stateTitle}`}>Your wishlist is quiet</h2>
        <p className={styles.stateBody}>
          Save pieces from the interactive garment rail or collection to keep them close for
          later consideration.
        </p>
        <div className={styles.emptyActions}>
          <Link href="/collection" className={styles.primaryBtn}>
            Explore Collection
          </Link>
          <Link href="/" className={styles.secondaryBtn}>
            Return to Rail
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.summaryBar}>
        <span className="eyebrow tabular-nums">
          {items.length} {items.length === 1 ? 'saved piece' : 'saved pieces'}
        </span>
      </div>

      <div className={styles.grid}>
        {items.map((item, idx) => {
          const { product } = item;
          const curated = getCuratedMedia(product.slug, idx);
          const image = resolveProductEditorialImage({
            slug: product.slug,
            images: product.primaryImage ? [product.primaryImage] : [],
          });
          const removing = pendingProductIds.has(product.id);

          return (
            <article key={item.id} className={styles.card}>
              <Link href={`/products/${product.slug}`} className={styles.mediaWrap}>
                <img
                  src={image.src}
                  alt={image.alt}
                  loading="lazy"
                  className={styles.mediaImg}
                />
                <span className={`${styles.editionTag} tabular-nums`}>
                  {curated.editionCode}
                </span>
              </Link>

              <div className={styles.cardBody}>
                <div className={styles.metaRow}>
                  <span className={product.inStock ? styles.stockIn : styles.stockOut}>
                    {product.inStock ? 'In stock' : 'Out of stock'}
                  </span>
                  <span className={`${styles.price} tabular-nums`}>
                    {formatMoney(product.price, product.currency)}
                  </span>
                </div>

                <Link href={`/products/${product.slug}`} className={styles.titleLink}>
                  <h2 className={styles.title}>{product.name}</h2>
                </Link>

                <div className={styles.actionsRow}>
                  <Link href={`/products/${product.slug}`} className={styles.viewLink}>
                    <span>View Piece</span>
                    <ArrowUpRight size={13} strokeWidth={1.3} />
                  </Link>

                  <button
                    type="button"
                    className={styles.removeBtn}
                    disabled={removing}
                    aria-label={`Remove ${product.name} from wishlist`}
                    onClick={() => void removeItem(product.id)}
                  >
                    <Trash2 size={13} strokeWidth={1.35} aria-hidden="true" />
                    <span>{removing ? 'Removing…' : 'Remove'}</span>
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
