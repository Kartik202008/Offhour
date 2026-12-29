'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import type { Category, ProductDetail, ProductListItem } from '@offhour/shared';
import { computeDiscountPercent, formatMoney, getStockStatus, humanizeCategory } from '@/lib/format';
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
import { ProductCard } from '@/components/ProductCard/ProductCard';
import { WishlistButton } from '@/components/WishlistButton/WishlistButton';
import { AddToBagButton } from '@/components/AddToBagButton/AddToBagButton';
import { WhatsAppActionLink } from '@/components/ConciergeButton/WhatsAppActionLink';
import { buildProductInquiryMessage } from '@/lib/whatsapp';
import { PincodeChecker, SizeGuideButton } from './ProductExtras';
import { ProductReviewsSection } from './ProductReviewsSection';
import styles from './ProductDetailView.module.css';

interface ProductDetailViewProps {
  product: ProductDetail;
  category?: Category;
  relatedProducts: ProductListItem[];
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

  const colors = useMemo(() => getUniqueColors(product.variants), [product.variants]);
  const initialVariant = useMemo(
    () => pickDefaultVariantForColor(product.variants, colors[0] ?? null),
    [product.variants, colors]
  );

  const [selectedColor, setSelectedColor] = useState<string | null>(
    initialVariant?.color ?? colors[0] ?? null
  );
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    initialVariant?.id ?? null
  );
  const [activeImage, setActiveImage] = useState<'editorial' | 'silhouette'>('editorial');
  const [openSection, setOpenSection] = useState<'material' | 'care' | 'origin' | null>('material');

  const variantsForSelectedColor = useMemo(
    () => getVariantsForColor(product.variants, selectedColor),
    [product.variants, selectedColor]
  );

  const activeVariant = useMemo(() => {
    return (
      variantsForSelectedColor.find((v) => v.id === selectedVariantId) ??
      variantsForSelectedColor[0] ??
      product.variants[0] ??
      null
    );
  }, [variantsForSelectedColor, selectedVariantId, product.variants]);

  const handleSelectColor = (color: string) => {
    setSelectedColor(color);
    const best = pickDefaultVariantForColor(product.variants, color);
    setSelectedVariantId(best?.id ?? null);
  };

  const categoryById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const unitPrice = product.price + (activeVariant?.priceAdj ?? 0);
  const mrpDisplay = product.mrpPrice ? product.mrpPrice + (activeVariant?.priceAdj ?? 0) : null;
  const discountPct = computeDiscountPercent(unitPrice, mrpDisplay);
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
                <div className={styles.thumbImgFrame}>
                  <img src={editorial.src} alt="" className={styles.thumbImg} />
                </div>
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
                  {discountPct && mrpDisplay && (
                    <>
                      {' '}
                      <s style={{ color: 'var(--ink-muted)', fontSize: '0.78em', marginLeft: 8 }}>
                        {formatMoney(mrpDisplay, product.currency)}
                      </s>{' '}
                      <span
                        style={{
                          color: 'var(--status-in)',
                          fontSize: '0.72em',
                          fontWeight: 600,
                          letterSpacing: '0.06em',
                          marginLeft: 6,
                        }}
                      >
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
                <div className={styles.block}>
                  <span className={styles.label}>
                    Colorway{selectedColor ? ` · ${selectedColor}` : ''}
                  </span>
                  <div className={styles.swatchRow} role="radiogroup" aria-label="Choose color">
                    {colors.map((color) => {
                      const selected = color === selectedColor;
                      const available = colorHasStock(product.variants, color);
                      return (
                        <button
                          key={color}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => handleSelectColor(color)}
                          className={`${styles.swatchBtn} ${selected ? styles.swatchBtnActive : ''} ${
                            !available ? styles.swatchBtnOut : ''
                          }`}
                        >
                          <span
                            className={styles.swatch}
                            style={{ backgroundColor: resolveColorSwatch(color, product.slug) }}
                            aria-hidden="true"
                          />
                          <span>{color}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {variantsForSelectedColor.length > 0 && (
                <div className={styles.block}>
                  <div className={styles.labelRow}>
                    <span className={styles.label}>Size</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                      <SizeGuideButton categorySlug={category?.slug} />
                      {activeVariant && (
                        <span className={`${styles.sku} tabular-nums`}>
                          SKU {activeVariant.sku}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className={styles.sizeRow} role="radiogroup" aria-label="Choose size">
                    {variantsForSelectedColor.map((variant) => {
                      const selected = variant.id === activeVariant?.id;
                      const out = variant.stock <= 0;
                      return (
                        <button
                          key={variant.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={out}
                          aria-label={out ? `${variant.size} (out of stock)` : variant.size}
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

              <AddToBagButton
                variantId={activeVariant?.id ?? null}
                disabled={!activeVariant || activeVariant.stock <= 0}
                returnTo={`/products/${product.slug}`}
              />

              <div className={styles.wishlistRow}>
                <WishlistButton
                  productId={product.id}
                  productName={product.name}
                  variant="labeled"
                  returnTo={`/products/${product.slug}`}
                />
                <WhatsAppActionLink
                  label="Enquire on WhatsApp"
                  message={buildProductInquiryMessage({
                    productName: product.name,
                    productUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? 'https://offhour.goyalkartik208.workers.dev'}/products/${product.slug}`,
                    variantLabel: activeVariant
                      ? `${activeVariant.color} / ${activeVariant.size} (${activeVariant.sku})`
                      : null,
                  })}
                  className={styles.railReturnLink}
                />
              </div>

              <PincodeChecker />

              <div className={styles.archiveNotice}>
                <span className={styles.archiveNoticeTitle}>
                  COD &amp; 7% Reward Voucher
                </span>
                <p className={styles.archiveNoticeCopy}>
                  Pay via Cash on Delivery or secure online checkout. Earn a 7% single-use reward
                  voucher automatically on eligible orders.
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

        <ProductReviewsSection slug={product.slug} />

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
