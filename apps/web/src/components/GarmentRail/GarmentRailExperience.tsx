'use client';

import { Component, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import type { Category, ProductDetail } from '@offhour/shared';
import { formatEditionIndex, formatMoney, getTotalStock, humanizeCategory } from '@/lib/format';
import { getCuratedMedia } from '@/lib/imagery';
import { AtelierRailScene } from './AtelierRailScene';
import { GarmentDetailDrawer } from './GarmentDetailDrawer';
import styles from './GarmentRailExperience.module.css';

interface GarmentRailExperienceProps {
  products: ProductDetail[];
  categories: Category[];
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class CanvasErrorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

/**
 * Interactive layered CSS cutout rail fallback when WebGL is unavailable or fails.
 */
function LayeredRailFallback({
  products,
  activeIndex,
  hoveredIndex,
  onHover,
  onSelect,
}: {
  products: ProductDetail[];
  activeIndex: number;
  hoveredIndex: number | null;
  onHover: (idx: number | null) => void;
  onSelect: (idx: number) => void;
}) {
  return (
    <div className={styles.cssStage} aria-hidden="false">
      <div className={styles.cssRailBar} />
      <div className={styles.cssRack}>
        {products.map((product, idx) => {
          const media = getCuratedMedia(product.slug, idx);
          const rel = idx - activeIndex;
          const isActive = idx === activeIndex;
          const isHovered = idx === hoveredIndex;
          const tx = rel * 165;
          // Follow the -3.5deg diagonal CSS rail slope so every hook seats on the bar
          const railSlopeY = -Math.tan((3.5 * Math.PI) / 180) * tx;
          const tz = -Math.abs(rel) * 100 + (isHovered ? 65 : isActive ? 30 : 0);
          const scale = isHovered ? 1.04 : isActive ? 1.02 : Math.max(0.82, 1 - Math.abs(rel) * 0.06);
          const opacity = Math.abs(rel) > 3 ? 0 : Math.max(0.55, 1 - Math.abs(rel) * 0.14);

          return (
            <button
              key={product.id}
              type="button"
              className={`${styles.cssGarment} ${isActive ? styles.cssGarmentActive : ''}`}
              style={{
                transformOrigin: '50% 6%',
                transform: `translate(-50%, 0) translate3d(${tx}px, ${railSlopeY + (isHovered ? -8 : 0)}px, ${tz}px) scale(${scale})`,
                zIndex: isHovered ? 30 : 20 - Math.abs(rel),
                opacity,
              }}
              onMouseEnter={() => onHover(idx)}
              onMouseLeave={() => onHover(null)}
              onClick={() => onSelect(idx)}
              aria-label={`Select ${product.name}`}
            >
              <img src={media.cutoutSrc} alt={media.alt} className={styles.cssGarmentImg} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function GarmentRailExperience({ products, categories }: GarmentRailExperienceProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [inspectedIndex, setInspectedIndex] = useState<number | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [webglReady, setWebglReady] = useState(true);

  const dragStartRef = useRef<number | null>(null);
  const dragMovedRef = useRef(false);
  const dragOffsetRef = useRef(0);
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const goPrev = useCallback(() => {
    setActiveIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const goNext = useCallback(() => {
    setActiveIndex((prev) => Math.min(products.length - 1, prev + 1));
  }, [products.length]);

  const handleGarmentSelect = useCallback(
    (index: number) => {
      if (dragMovedRef.current) return;
      if (index === activeIndex) {
        setInspectedIndex(index);
      } else {
        setActiveIndex(index);
      }
    },
    [activeIndex]
  );

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (inspectedIndex !== null) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.key === 'ArrowRight') {
        goNext();
      } else if (e.key === 'ArrowLeft') {
        goPrev();
      } else if (e.key === 'Enter' && document.activeElement === sectionRef.current) {
        setInspectedIndex(activeIndex);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, goNext, goPrev, inspectedIndex]);

  // Horizontal wheel gesture navigates along the rail cleanly without hijacking vertical page scroll
  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      if (inspectedIndex !== null) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 22) {
        if (e.deltaX > 0) goNext();
        else goPrev();
      }
    },
    [goNext, goPrev, inspectedIndex]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (inspectedIndex !== null) return;
    dragStartRef.current = e.clientX;
    dragMovedRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartRef.current === null) return;
    const dx = e.clientX - dragStartRef.current;
    if (Math.abs(dx) > 10) dragMovedRef.current = true;
    dragOffsetRef.current = Math.max(-1.6, Math.min(1.6, dx * 0.0055));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartRef.current === null) return;
    const dx = e.clientX - dragStartRef.current;
    if (dx < -48) goNext();
    else if (dx > 48) goPrev();
    dragStartRef.current = null;
    dragOffsetRef.current = 0;
    window.setTimeout(() => {
      dragMovedRef.current = false;
    }, 30);
  };

  const activeProduct = products[activeIndex];
  const activeCategory = activeProduct ? categoryMap.get(activeProduct.categoryId) : undefined;
  const activeCurated = activeProduct ? getCuratedMedia(activeProduct.slug, activeIndex) : null;
  const totalStock = activeProduct ? getTotalStock(activeProduct.variants) : 0;

  const inspectedProduct = inspectedIndex !== null ? products[inspectedIndex] ?? null : null;
  const inspectedCategory = inspectedProduct
    ? categoryMap.get(inspectedProduct.categoryId)
    : undefined;

  const cssFallback = (
    <LayeredRailFallback
      products={products}
      activeIndex={activeIndex}
      hoveredIndex={hoveredIndex}
      onHover={setHoveredIndex}
      onSelect={handleGarmentSelect}
    />
  );

  return (
    <>
      <section
        ref={sectionRef}
        tabIndex={-1}
        className={`${styles.hero} ${inspectedIndex !== null ? styles.heroDimmed : ''}`}
        aria-label="Interactive 3D Garment Rail"
        onWheel={handleWheel}
      >
        {/* Subtle studio plaster backdrop texture gradient underneath WebGL canvas */}
        <div
          className={styles.canvasWrap}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {webglReady ? (
            <CanvasErrorBoundary fallback={cssFallback}>
              <Canvas
                shadows="percentage"
                dpr={[1, 2]}
                camera={{ position: [0, 0.34, 6.9], fov: 35, near: 0.1, far: 40 }}
                gl={{
                  antialias: true,
                  toneMapping: THREE.ACESFilmicToneMapping,
                  toneMappingExposure: 1.04,
                }}
                onCreated={({ gl }) => {
                  const handleLost = (e: Event) => {
                    e.preventDefault();
                    setWebglReady(false);
                  };
                  gl.domElement.addEventListener('webglcontextlost', handleLost, false);
                }}
              >
                <AtelierRailScene
                  products={products}
                  activeIndex={activeIndex}
                  dragOffsetRef={dragOffsetRef}
                  hoveredIndex={hoveredIndex}
                  onHover={setHoveredIndex}
                  onSelect={handleGarmentSelect}
                  reducedMotion={reducedMotion}
                />
              </Canvas>
            </CanvasErrorBoundary>
          ) : (
            cssFallback
          )}
        </div>

        {/* Quiet Editorial Title — Clean plaster zone above the rail */}
        <div className={styles.heroTitleBlock}>
          <span className="eyebrow">Atelier Rail · Edition 01</span>
          <h1 className={`display-heading ${styles.heroHeading}`}>
            Dressed for <em>quiet hours.</em>
          </h1>
        </div>

        {/* Screen-reader live announcement when active piece changes */}
        {activeProduct && (
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {`Showing piece ${formatEditionIndex(activeIndex)} of ${formatEditionIndex(products.length - 1)}: ${activeProduct.name}, ${formatMoney(activeProduct.price, activeProduct.currency)}`}
          </div>
        )}

        {/* Bottom Architectural HUD */}
        <div className={styles.hudBottom}>
          {activeProduct && activeCurated && (
            <div
              id="rail-active-panel"
              role="tabpanel"
              aria-labelledby={`rail-tab-${activeIndex}`}
              className={styles.activePlate}
            >
              <div className={styles.plateMeta}>
                <span className="eyebrow tabular-nums">
                  {activeCurated.editionCode} ·{' '}
                  {activeCategory
                    ? humanizeCategory(activeCategory.slug, activeCategory.name)
                    : 'Archive'}
                </span>
                <span className={styles.stockMicro}>
                  {totalStock > 0 ? `${totalStock} pieces available` : 'Waitlist'}
                </span>
              </div>

              <div className={styles.plateTitleRow}>
                <h2 className={`display-heading ${styles.plateTitle}`}>
                  {activeProduct.name}
                </h2>
                <span className={`${styles.platePrice} tabular-nums`}>
                  {formatMoney(activeProduct.price, activeProduct.currency)}
                </span>
              </div>

              <div className={styles.plateActions}>
                <button
                  type="button"
                  className={styles.inspectBtn}
                  onClick={() => setInspectedIndex(activeIndex)}
                >
                  <span>Inspect Piece</span>
                  <ArrowUpRight size={14} strokeWidth={1.35} />
                </button>
              </div>
            </div>
          )}

          <div className={styles.controlsCluster}>
            <p className={styles.dragHint}>Drag rail · Arrow keys · Click piece</p>

            <div className={styles.navRow}>
              <button
                type="button"
                className={styles.arrowBtn}
                onClick={goPrev}
                disabled={activeIndex === 0}
                aria-label="Previous garment on rail"
              >
                <ArrowLeft size={16} strokeWidth={1.25} />
              </button>

              <div className={styles.indexRail} role="tablist" aria-label="Select garment">
                {products.map((p, idx) => {
                  const selected = idx === activeIndex;
                  return (
                    <button
                      key={p.id}
                      id={`rail-tab-${idx}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls="rail-active-panel"
                      aria-label={`${formatEditionIndex(idx)}: ${p.name}`}
                      className={`${styles.indexBtn} tabular-nums ${
                        selected ? styles.indexBtnActive : ''
                      }`}
                      onClick={() => setActiveIndex(idx)}
                    >
                      {formatEditionIndex(idx)}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className={styles.arrowBtn}
                onClick={goNext}
                disabled={activeIndex === products.length - 1}
                aria-label="Next garment on rail"
              >
                <ArrowRight size={16} strokeWidth={1.25} />
              </button>
            </div>
          </div>
        </div>
      </section>

      <GarmentDetailDrawer
        product={inspectedProduct}
        category={inspectedCategory}
        editionIndex={inspectedIndex ?? 0}
        totalCount={products.length}
        onClose={() => setInspectedIndex(null)}
      />
    </>
  );
}
