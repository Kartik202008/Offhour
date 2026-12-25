import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { getHydratedCatalog } from '@/lib/api';
import { humanizeCategory } from '@/lib/format';
import { ATELIER_SPACE_IMAGE } from '@/lib/imagery';
import { GarmentRailLoader } from '@/components/GarmentRail/GarmentRailLoader';
import { ProductCard } from '@/components/ProductCard/ProductCard';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const { products, categories, apiReachable, errorMessage } = await getHydratedCatalog();
  const categoryById = new Map(categories.map((c) => [c.id, c]));

  const featuredProducts = products.slice(0, 3);
  const secondaryProducts = products.slice(3, 5);

  return (
    <main>
      {/* Signature 3D Interactive Physical Garment Rail */}
      <GarmentRailLoader
        products={products}
        categories={categories}
        apiReachable={apiReachable}
        errorMessage={errorMessage}
      />

      {/* Editorial Lookbook Band */}
      <section className={styles.editSection} aria-labelledby="edit-heading">
        <div className="container">
          <div className={styles.sectionHeader}>
            <div className={styles.sectionTitleGroup}>
              <span className="eyebrow">Selected Edit · Archive 01</span>
              <h2 id="edit-heading" className={`display-heading ${styles.sectionTitle}`}>
                Five considered essentials
              </h2>
            </div>

            <Link href="/collection" className={styles.sectionLink}>
              <span>View Full Collection</span>
              <ArrowUpRight size={15} strokeWidth={1.3} />
            </Link>
          </div>

          {apiReachable && products.length > 0 ? (
            <>
              <div className={styles.editGridTop}>
                {featuredProducts.map((product, idx) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    category={categoryById.get(product.categoryId)}
                    index={idx}
                    aspect={idx === 1 ? 'tall' : 'portrait'}
                  />
                ))}
              </div>

              {secondaryProducts.length > 0 && (
                <div className={styles.editGridBottom}>
                  {secondaryProducts.map((product, idx) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      category={categoryById.get(product.categoryId)}
                      index={idx + 3}
                      aspect="portrait"
                    />
                  ))}

                  <aside className={styles.manifestoCard}>
                    <span className="eyebrow">On Proportion</span>
                    <p className={`display-heading ${styles.manifestoQuote}`}>
                      &ldquo;Silence in a garment is never absence — it is room for the
                      wearer to inhabit.&rdquo;
                    </p>
                    <p className={styles.manifestoNote}>
                      Each silhouette in Edition 01 is sampled for drape weight, seam
                      calmness, and daylight texture before joining the physical rail.
                    </p>
                    <Link href="/atelier" className={styles.manifestoLink}>
                      Read Atelier Notes
                    </Link>
                  </aside>
                </div>
              )}
            </>
          ) : (
            <div className={styles.emptyNotice}>
              <p className={styles.emptyCopy}>
                {errorMessage ??
                  'Live catalog data is currently unreachable at http://localhost:4000.'}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Architectural Atelier Spread */}
      <section className={styles.atelierSection} aria-labelledby="atelier-heading">
        <div className="container">
          <div className={styles.atelierGrid}>
            <div className={styles.atelierImageWrap}>
              <img
                src={ATELIER_SPACE_IMAGE}
                alt="OFFHOUR limewash plaster atelier with ceiling-suspended brass garment rail"
                loading="lazy"
                className={styles.atelierImg}
              />
            </div>

            <div className={styles.atelierCopy}>
              <span className="eyebrow">The Studio</span>
              <h2 id="atelier-heading" className={`display-heading ${styles.atelierTitle}`}>
                Architecture, cloth, and unhurried light.
              </h2>
              <p className={styles.atelierBody}>
                OFFHOUR approaches dressing as a quiet spatial practice. Rather than
                chasing seasonal velocity, our archive pairs natural fibers — long-staple
                Oxford cotton, brushed cavalry twill, 18-momme mulberry silk, and
                aniline calfskin — with enduring tonal restraint.
              </p>
              <Link href="/atelier" className={styles.outlineCta}>
                Explore the Atelier
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Live Category Directory */}
      {categories.length > 0 && (
        <section className={styles.categoriesSection} aria-labelledby="categories-heading">
          <div className="container">
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitleGroup}>
                <span className="eyebrow">Directory</span>
                <h2 id="categories-heading" className={`display-heading ${styles.sectionTitle}`}>
                  Browse by wardrobe chapter
                </h2>
              </div>
            </div>

            <div className={styles.catGrid}>
              {categories.map((cat, idx) => {
                const count = products.filter((p) => p.categoryId === cat.id).length;
                return (
                  <Link
                    key={cat.id}
                    href={`/collection?category=${encodeURIComponent(cat.slug)}`}
                    className={styles.catCard}
                  >
                    <span className={`eyebrow tabular-nums`}>
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className={`display-heading ${styles.catName}`}>
                      {humanizeCategory(cat.slug, cat.name)}
                    </span>
                    <span className={styles.catFooter}>
                      <span className="tabular-nums">
                        {count} {count === 1 ? 'piece' : 'pieces'}
                      </span>
                      <ArrowUpRight size={14} strokeWidth={1.3} />
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
