'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, X } from 'lucide-react';
import type { Category, ProductDetail } from '@offhour/shared';
import {
  formatMoney,
  getStockStatus,
  humanizeCategory,
} from '@/lib/format';
import {
  getCuratedMedia,
  resolveColorSwatch,
  resolveProductEditorialImage,
} from '@/lib/imagery';
import styles from './GarmentDetailDrawer.module.css';

interface GarmentDetailDrawerProps {
  product: ProductDetail | null;
  category?: Category;
  editionIndex: number;
  totalCount: number;
  onClose: () => void;
}

export function GarmentDetailDrawer({
  product,
  category,
  editionIndex,
  totalCount,
  onClose,
}: GarmentDetailDrawerProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [viewMode, setViewMode] = useState<'editorial' | 'silhouette'>('editorial');
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);

  useEffect(() => {
    if (product) {
      setViewMode('editorial');
      const firstInStock = product.variants.find((v) => v.stock > 0) ?? product.variants[0];
      setSelectedVariantId(firstInStock?.id ?? null);
      closeButtonRef.current?.focus();
    }
  }, [product]);

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [product, onClose]);

  const curated = useMemo(
    () => (product ? getCuratedMedia(product.slug, editionIndex) : null),
    [product, editionIndex]
  );

  const activeVariant = useMemo(() => {
    if (!product) return null;
    return product.variants.find((v) => v.id === selectedVariantId) ?? product.variants[0] ?? null;
  }, [product, selectedVariantId]);

  const colors = useMemo(() => {
    if (!product) return [];
    return Array.from(new Set(product.variants.map((v) => v.color)));
  }, [product]);

  if (!product || !curated) return null;

  const editorialImg = resolveProductEditorialImage(product);
  const displayPrice = product.price + (activeVariant?.priceAdj ?? 0);
  const stockInfo = getStockStatus(activeVariant?.stock ?? 0);
  const categoryLabel = category
    ? humanizeCategory(category.slug, category.name)
    : 'Archive';

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-product-title"
    >
      <div className={styles.backdrop} onClick={onClose} aria-hidden="true" />

      <aside className={styles.drawer}>
        <div className={styles.topBar}>
          <span className="eyebrow tabular-nums">
            {curated.editionCode} · {String(editionIndex + 1).padStart(2, '0')} /{' '}
            {String(totalCount).padStart(2, '0')}
          </span>
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Close garment detail panel"
          >
            <X size={18} strokeWidth={1.25} />
          </button>
        </div>

        <div className={styles.scrollBody}>
          <div className={styles.mediaFrame}>
            <div className={styles.mediaToggle} role="tablist" aria-label="Image view">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'editorial'}
                className={`${styles.toggleTab} ${viewMode === 'editorial' ? styles.toggleActive : ''}`}
                onClick={() => setViewMode('editorial')}
              >
                Editorial
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'silhouette'}
                className={`${styles.toggleTab} ${viewMode === 'silhouette' ? styles.toggleActive : ''}`}
                onClick={() => setViewMode('silhouette')}
              >
                On Hanger
              </button>
            </div>

            <div className={styles.imageWrap}>
              {viewMode === 'editorial' ? (
                <img
                  src={editorialImg.src}
                  alt={editorialImg.alt}
                  className={styles.editorialImg}
                />
              ) : (
                <img
                  src={curated.cutoutSrc}
                  alt={curated.alt}
                  className={styles.cutoutImg}
                />
              )}
            </div>
          </div>

          <div className={styles.details}>
            <div className={styles.headerBlock}>
              <span className="eyebrow">{categoryLabel}</span>
              <h2 id="drawer-product-title" className={`display-heading ${styles.title}`}>
                {product.name}
              </h2>
              <p className={`${styles.price} tabular-nums`}>
                {formatMoney(displayPrice, product.currency)}
              </p>
            </div>

            {product.description && (
              <p className={styles.description}>{product.description}</p>
            )}

            {colors.length > 0 && (
              <div className={styles.metaGroup}>
                <span className={styles.groupLabel}>Finish</span>
                <div className={styles.swatchRow}>
                  {colors.map((color) => (
                    <span key={color} className={styles.swatchItem}>
                      <span
                        className={styles.swatchDot}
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
              <div className={styles.metaGroup}>
                <div className={styles.groupLabelRow}>
                  <span className={styles.groupLabel}>Size &amp; Availability</span>
                  {activeVariant && (
                    <span className={`${styles.skuLabel} tabular-nums`}>
                      SKU {activeVariant.sku}
                    </span>
                  )}
                </div>

                <div className={styles.sizeGrid} role="radiogroup" aria-label="Select size">
                  {product.variants.map((variant) => {
                    const selected = variant.id === activeVariant?.id;
                    const soldOut = variant.stock <= 0;
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={soldOut}
                        onClick={() => setSelectedVariantId(variant.id)}
                        className={`${styles.sizeBtn} ${selected ? styles.sizeSelected : ''} ${
                          soldOut ? styles.sizeDisabled : ''
                        }`}
                      >
                        {variant.size}
                      </button>
                    );
                  })}
                </div>

                <p className={`${styles.stockLine} ${styles[`stock_${stockInfo.status}`]}`}>
                  <span className={styles.stockDot} aria-hidden="true" />
                  {stockInfo.label}
                </p>
              </div>
            )}

            <dl className={styles.specList}>
              <div className={styles.specRow}>
                <dt>Material</dt>
                <dd>{curated.materialNote}</dd>
              </div>
              <div className={styles.specRow}>
                <dt>Silhouette</dt>
                <dd>{curated.silhouetteNote}</dd>
              </div>
              <div className={styles.specRow}>
                <dt>Care</dt>
                <dd>{curated.careNote}</dd>
              </div>
            </dl>

            <div className={styles.previewNotice}>
              <p className={styles.previewTitle}>Phase 1 Archive Preview</p>
              <p className={styles.previewCopy}>
                Live catalog data &amp; stock are read directly from the API. Bag, ordering,
                and INR Razorpay checkout launch in Phase 3.
              </p>
            </div>
          </div>
        </div>

        <div className={styles.footerBar}>
          <Link
            href={`/products/${product.slug}`}
            className={styles.fullLink}
            onClick={onClose}
          >
            <span>Open Full Specification</span>
            <ArrowUpRight size={15} strokeWidth={1.3} />
          </Link>
        </div>
      </aside>
    </div>
  );
}
