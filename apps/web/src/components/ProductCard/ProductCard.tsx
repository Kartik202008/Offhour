import Link from 'next/link';
import type { Category, ProductDetail } from '@offhour/shared';
import { formatMoney, getTotalStock, humanizeCategory } from '@/lib/format';
import { getCuratedMedia, resolveProductEditorialImage } from '@/lib/imagery';
import styles from './ProductCard.module.css';

interface ProductCardProps {
  product: ProductDetail;
  category?: Category;
  index?: number;
  aspect?: 'portrait' | 'tall' | 'square';
}

export function ProductCard({
  product,
  category,
  index = 0,
  aspect = 'portrait',
}: ProductCardProps) {
  const editorial = resolveProductEditorialImage(product);
  const curated = getCuratedMedia(product.slug, index);
  const totalStock = getTotalStock(product.variants);
  const categoryLabel = category
    ? humanizeCategory(category.slug, category.name)
    : 'Archive';

  return (
    <article className={styles.card}>
      <Link href={`/products/${product.slug}`} className={styles.link}>
        <div className={`${styles.media} ${styles[`aspect_${aspect}`]}`}>
          <img
            src={editorial.src}
            alt={editorial.alt}
            className={styles.primaryImg}
          />
          <div className={styles.cutoutOverlay} aria-hidden="true">
            <img
              src={curated.cutoutSrc}
              alt=""
              className={styles.cutoutImg}
            />
          </div>
          <span className={`${styles.editionTag} tabular-nums`}>
            {curated.editionCode}
          </span>
        </div>

        <div className={styles.body}>
          <div className={styles.metaLine}>
            <span className="eyebrow">{categoryLabel}</span>
            <span className={styles.stockNote}>
              {totalStock > 0 ? `${totalStock} in stock` : 'Sold out'}
            </span>
          </div>

          <div className={styles.titleRow}>
            <h3 className={styles.title}>{product.name}</h3>
            <span className={`${styles.price} tabular-nums`}>
              {formatMoney(product.price, product.currency)}
            </span>
          </div>

          <p className={styles.material}>{curated.silhouetteNote}</p>
        </div>
      </Link>
    </article>
  );
}
