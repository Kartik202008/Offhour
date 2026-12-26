import Link from 'next/link';
import type { Category, Image, ProductListItem, Variant } from '@offhour/shared';
import { formatMoney, computeDiscountPercent, getTotalStock, humanizeCategory } from '@/lib/format';
import { getCuratedMedia, resolveProductEditorialImage } from '@/lib/imagery';
import { WishlistButton } from '@/components/WishlistButton/WishlistButton';
import styles from './ProductCard.module.css';

export type ProductCardItem = ProductListItem & {
  variants?: Variant[];
  images?: Image[];
  inStock?: boolean;
};

interface ProductCardProps {
  product: ProductCardItem;
  category?: Category;
  index?: number;
  aspect?: 'portrait' | 'tall' | 'square';
  returnTo?: string;
}

export function ProductCard({
  product,
  category,
  index = 0,
  aspect = 'portrait',
  returnTo,
}: ProductCardProps) {
  const editorial = resolveProductEditorialImage({
    slug: product.slug,
    images: product.images ?? [],
  });
  const curated = getCuratedMedia(product.slug, index);
  const categoryLabel = category
    ? humanizeCategory(category.slug, category.name)
    : 'Archive';

  let stockText: string | null = null;
  if (product.variants && product.variants.length > 0) {
    const total = getTotalStock(product.variants);
    stockText = total > 0 ? `${total} in stock` : 'Sold out';
  } else if (typeof product.inStock === 'boolean') {
    stockText = product.inStock ? 'In stock' : 'Sold out';
  }

  return (
    <article className={styles.card}>
      <div className={`${styles.media} ${styles[`aspect_${aspect}`]}`}>
        <Link href={`/products/${product.slug}`} className={styles.mediaLink}>
          <img
            src={editorial.src}
            alt={editorial.alt}
            loading="lazy"
            className={styles.primaryImg}
          />
          <div className={styles.cutoutOverlay} aria-hidden="true">
            <img
              src={curated.cutoutSrc}
              alt=""
              loading="lazy"
              className={styles.cutoutImg}
            />
          </div>
        </Link>

        <span className={`${styles.editionTag} tabular-nums`}>
          {curated.editionCode}
        </span>

        <div className={styles.wishlistSlot}>
          <WishlistButton
            productId={product.id}
            productName={product.name}
            variant="icon"
            returnTo={returnTo ?? `/products/${product.slug}`}
          />
        </div>
      </div>

      <Link href={`/products/${product.slug}`} className={styles.body}>
        <div className={styles.metaLine}>
          <span className="eyebrow">{categoryLabel}</span>
          {stockText && <span className={styles.stockNote}>{stockText}</span>}
        </div>

        <div className={styles.titleRow}>
          <h3 className={styles.title}>{product.name}</h3>
          <span className={`${styles.price} tabular-nums`}>
            {formatMoney(product.price, product.currency)}
            {computeDiscountPercent(product.price, product.mrpPrice) && product.mrpPrice && (
              <>
                {' '}
                <s style={{ color: 'var(--ink-muted)', fontSize: '0.82em', marginLeft: 4 }}>
                  {formatMoney(product.mrpPrice, product.currency)}
                </s>{' '}
                <span style={{ color: 'var(--status-in)', fontSize: '0.78em', fontWeight: 600 }}>
                  {computeDiscountPercent(product.price, product.mrpPrice)}% OFF
                </span>
              </>
            )}
          </span>
        </div>

        <p className={styles.material}>{curated.silhouetteNote}</p>
      </Link>
    </article>
  );
}
