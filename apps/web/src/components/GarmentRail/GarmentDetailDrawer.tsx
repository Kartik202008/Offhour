'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, X } from 'lucide-react';
import type { Category, ProductDetail } from '@offhour/shared';
import {
  computeDiscountPercent,
  formatMoney,
  getStockStatus,
  humanizeCategory,
} from '@/lib/format';
import {
  getCuratedMedia,
  resolveColorSwatch,
  resolveProductEditorialImage,
} from '@/lib/imagery';
import {
  colorHasStock,
  getUniqueColors,
  getVariantsForColor,
  pickDefaultVariantForColor,
} from '@/lib/variant-selection';
import { WishlistButton } from '@/components/WishlistButton/WishlistButton';
import { AddToBagButton } from '@/components/AddToBagButton/AddToBagButton';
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
  const drawerRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [viewMode, setViewMode] = useState<'editorial' | 'silhouette'>('editorial');
  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);

  useEffect(() => {
    if (!product) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    setViewMode('editorial');
    const availableColors = getUniqueColors(product.variants);
    const initial = pickDefaultVariantForColor(
      product.variants,
      availableColors[0] ?? null
    );
    setSelectedColor(initial?.color ?? availableColors[0] ?? null);
    setSelectedVariantId(initial?.id ?? null);
    closeButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = prevOverflow;
      previousFocusRef.current?.focus();
    };
  }, [product]);

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (e.key === 'Tab' && drawerRef.current) {
        const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;

        if (e.shiftKey && (active === first || !drawerRef.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [product, onClose]);

  const curated = useMemo(
    () => (product ? getCuratedMedia(product.slug, editionIndex) : null),
    [product, editionIndex]
  );

  const colors = useMemo(
    () => (product ? getUniqueColors(product.variants) : []),
    [product]
  );

  const variantsForColor = useMemo(
    () => (product ? getVariantsForColor(product.variants, selectedColor) : []),
    [product, selectedColor]
  );

  const activeVariant = useMemo(() => {
    if (!product) return null;
    return (
      variantsForColor.find((v) => v.id === selectedVariantId) ??
      variantsForColor[0] ??
      product.variants[0] ??
      null
    );
  }, [product, variantsForColor, selectedVariantId]);

  if (!product || !curated) return null;

  const editorialImg = resolveProductEditorialImage(product);
  const displayPrice = product.price + (activeVariant?.priceAdj ?? 0);
  const displayMrp = product.mrpPrice ? product.mrpPrice + (activeVariant?.priceAdj ?? 0) : null;
  const discountPct = computeDiscountPercent(displayPrice, displayMrp);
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

      <aside ref={drawerRef} className={styles.drawer}>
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
                {discountPct && displayMrp && (
                  <>
                    {' '}
                    <s style={{ color: 'var(--ink-muted)', fontSize: '0.8em', marginLeft: 6 }}>
                      {formatMoney(displayMrp, product.currency)}
                    </s>{' '}
                    <span style={{ color: 'var(--status-in)', fontSize: '0.75em', fontWeight: 600 }}>
                      {discountPct}% OFF
                    </span>
                  </>
                )}
              </p>
            </div>

            {product.description && (
              <p className={styles.description}>{product.description}</p>
            )}

            {colors.length > 0 && (
              <div className={styles.metaGroup}>
                <span className={styles.groupLabel}>
                  Finish{selectedColor ? ` · ${selectedColor}` : ''}
                </span>
                <div className={styles.swatchRow} role="radiogroup" aria-label="Select color">
                  {colors.map((color) => {
                    const selected = color === selectedColor;
                    const available = colorHasStock(product.variants, color);
                    return (
                      <button
                        key={color}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setSelectedColor(color);
                          const best = pickDefaultVariantForColor(product.variants, color);
                          setSelectedVariantId(best?.id ?? null);
                        }}
                        className={`${styles.swatchBtn} ${selected ? styles.swatchBtnActive : ''} ${
                          !available ? styles.swatchBtnOut : ''
                        }`}
                      >
                        <span
                          className={styles.swatchDot}
                          style={{ backgroundColor: resolveColorSwatch(color, product.slug) }}
                          aria-hidden="true"
                        />
                        {color}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {variantsForColor.length > 0 && (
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
                  {variantsForColor.map((variant) => {
                    const selected = variant.id === activeVariant?.id;
                    const soldOut = variant.stock <= 0;
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={soldOut}
                        aria-label={soldOut ? `${variant.size} (out of stock)` : variant.size}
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

            <AddToBagButton
              variantId={activeVariant?.id ?? null}
              disabled={!activeVariant || activeVariant.stock <= 0}
              returnTo={`/products/${product.slug}`}
            />

            <WishlistButton
              productId={product.id}
              productName={product.name}
              variant="labeled"
              returnTo={`/products/${product.slug}`}
            />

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
