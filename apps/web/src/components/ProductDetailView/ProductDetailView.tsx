'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import type { Category, ProductDetail } from '@offhour/shared';
import { formatMoney, getStockStatus, humanizeCategory } from '@/lib/format';
import {
  getCuratedMedia,
  resolveColorSwatch,
  resolveProductEditorialImage,
} from '@/lib/imagery';
import { ProductCard } from '@/components/ProductCard/ProductCard';
import styles from './ProductDetailView.module.css';

interface ProductDetailViewProps {
  product: ProductDetail;
  category?: Category;
  relatedProducts: ProductDetail[];
  categories: Category[];
}

export function ProductDetailView({
  product,
  category,
  relatedProducts,
  categories,
}: ProductDetailViewProps) {
  const curated = useMemo(() => getCuratedMedia(product.slug), [product.slug]);
  const editorial = useMemo(() => resolveProductEditorialImage(product), [product]);

  const firstInStock = product.variants.find((v) => v.stock > 0) ?? product.variants[0];
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    firstInStock?.id ?? null
  );
  const [activeImage, setActiveImage] = useState<'editorial' | 'silhouette'>('editorial');
  const [openSection, setOpenSection] = useState<'material' | 'care' | 'origin' | null>('material');

  const activeVariant = useMemo(() => {
    return product.variants.find((v) => v.id === selectedVariantId) ?? product.variants[0] ?? null;
  }, [product.variants, selectedVariantId]);

  const categoryById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const colors = useMemo(
    () => Array.from(new Set(product.variants.map((v) => v.color))),
    [product.variants]
  );

  const unitPrice = product.price + (activeVariant?.priceAdj ?? 0);
  const stockInfo = getStockStatus(activeVariant?.stock ?? 0);
  const categoryLabel = category ? humanizeCategory(category.slug, category.name) : 'Archive';

  return (
    <div className={styles.page}>
      <div className="container">
        <div className={styles.breadcrumbBar}>
          <Link href="/collection" className={styles.backLink}>
            <ArrowLeft size={14} strokeWidth={1.3} />
            <span>Back to Collection</span>
          </Link>
          <span className="eyebrow">
            {curated.editionCode} · {categoryLabel}
          </span>
        </div>

        <div className={styles.split}>
          {/* Left: Curated Studio Gallery */}
          <div className={styles.gallery}>
            <div className={styles.mainFrame}>
              {activeImage === 'editorial' ? (
                <img
                  src={editorial.src}
                  alt={editorial.alt}
                  className={styles.mainEditorialImg}
                />
              ) : (
                <div className={styles.mainCutoutWrap}>
                  <img
                    src={curated.cutoutSrc}
                    alt={curated.alt}
                    className={styles.mainCutoutImg}
                  />
                </div>
              )}
            </div>

            <div className={styles.thumbs}>
              <button
                type="button"
                className={`${styles.thumbBtn} ${activeImage === 'editorial' ? styles.thumbActive : ''}`}
                onClick={() => setActiveImage('editorial')}
                aria-label="Show editorial photograph"
              >
                <img src={editorial.src} alt="" className={styles.thumbImg} />
                <span className={styles.thumbCaption}>Editorial</span>
              </button>

              <button
                type="button"
                className={`${styles.thumbBtn} ${activeImage === 'silhouette' ? styles.thumbActive : ''}`}
                onClick={() => setActiveImage('silhouette')}
                aria-label="Show garment on hanger"
              >
                <div className={styles.thumbCutoutWrap}>
                  <img src={curated.cutoutSrc} alt="" className={styles.thumbCutoutImg} />
                </div>
                <span className={styles.thumbCaption}>On Hanger</span>
              </button>
            </div>
          </div>

          {/* Right: Specification & Live Variant Availability */}
          <div className={styles.info}>
            <div className={styles.stickyPanel}>
              <div className={styles.headingBlock}>
                <span className="eyebrow">{categoryLabel}</span>
                <h1 className={`display-heading ${styles.title}`}>{product.name}</h1>
                <p className={`${styles.price} tabular-nums`}>
                  {formatMoney(unitPrice, product.currency)}
                </p>
              </div>

              {product.description && (
                <p className={styles.description}>{product.description}</p>
              )}

              {colors.length > 0 && (
                <div className={styles.block}>
                  <span className={styles.label}>Colorway</span>
                  <div className={styles.swatchRow}>
                    {colors.map((color) => (
                      <span key={color} className={styles.swatchItem}>
                        <span
                          className={styles.swatch}
                          style={{ backgroundColor: resolveColorSwatch(color, product.slug) }}
                          aria-hidden="true"
                        />
                        {color}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {product.variants.length > 0 && (
                <div className={styles.block}>
                  <div className={styles.labelRow}>
                    <span className={styles.label}>Size</span>
                    {activeVariant && (
                      <span className={`${styles.sku} tabular-nums`}>
                        SKU {activeVariant.sku}
                      </span>
                    )}
                  </div>

                  <div className={styles.sizeRow} role="radiogroup" aria-label="Choose size">
                    {product.variants.map((variant) => {
                      const selected = variant.id === activeVariant?.id;
                      const out = variant.stock <= 0;
                      return (
                        <button
                          key={variant.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={out}
                          onClick={() => setSelectedVariantId(variant.id)}
                          className={`${styles.sizeBtn} ${selected ? styles.sizeSelected : ''} ${
                            out ? styles.sizeDisabled : ''
                          }`}
                        >
                          {variant.size}
                        </button>
                      );
                    })}
                  </div>

                  <p className={`${styles.stock} ${styles[`stock_${stockInfo.status}`]}`}>
                    <span className={styles.stockDot} aria-hidden="true" />
                    {stockInfo.label}
                  </p>
                </div>
              )}

              <div className={styles.archiveNotice}>
                <span className={styles.archiveNoticeTitle}>
                  Ordering Opens in Phase 3
                </span>
                <p className={styles.archiveNoticeCopy}>
                  This page reads live product records, SKUs, and stock directly from the local
                  OFFHOUR API. Cart, accounts, and verified INR Razorpay checkout will launch
                  in a subsequent release.
                </p>
                <Link href="/" className={styles.railReturnLink}>
                  Return to Interactive Garment Rail
                </Link>
              </div>

              <div className={styles.accordion}>
                {(
                  [
                    { id: 'material', title: 'Material & Construction', body: curated.materialNote },
                    { id: 'origin', title: 'Finishing & Provenance', body: curated.originNote },
                    { id: 'care', title: 'Garment Care', body: curated.careNote },
                  ] as const
                ).map((item) => {
                  const isOpen = openSection === item.id;
                  return (
                    <div key={item.id} className={styles.accordionItem}>
                      <button
                        type="button"
                        className={styles.accordionTrigger}
                        aria-expanded={isOpen}
                        onClick={() => setOpenSection(isOpen ? null : item.id)}
                      >
                        <span>{item.title}</span>
                        <ChevronDown
                          size={15}
                          strokeWidth={1.3}
                          className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ''}`}
                        />
                      </button>
                      {isOpen && <p className={styles.accordionBody}>{item.body}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {relatedProducts.length > 0 && (
          <section className={styles.related} aria-labelledby="related-heading">
            <div className={styles.relatedHeader}>
              <span className="eyebrow">Further on the Rail</span>
              <h2 id="related-heading" className={`display-heading ${styles.relatedTitle}`}>
                Companion Pieces
              </h2>
            </div>

            <div className={styles.relatedGrid}>
              {relatedProducts.map((item, idx) => (
                <ProductCard
                  key={item.id}
                  product={item}
                  category={categoryById.get(item.categoryId)}
                  index={idx}
                  aspect="portrait"
                />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
