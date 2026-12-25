'use client';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search, X } from 'lucide-react';
import type { Category, ProductDetail } from '@offhour/shared';
import { humanizeCategory } from '@/lib/format';
import { ProductCard } from '@/components/ProductCard/ProductCard';
import styles from './CollectionBrowser.module.css';

type SortOption = 'curated' | 'price-asc' | 'price-desc' | 'name-asc';

interface CollectionBrowserProps {
  initialProducts: ProductDetail[];
  categories: Category[];
  apiReachable: boolean;
  errorMessage: string | null;
}

export function CollectionBrowser({
  initialProducts,
  categories,
  apiReachable,
  errorMessage,
}: CollectionBrowserProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialCategorySlug = searchParams.get('category') ?? 'all';
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategorySlug);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('curated');

  const categoryById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const handleCategoryChange = (slug: string) => {
    setSelectedCategory(slug);
    const params = new URLSearchParams(searchParams.toString());
    if (slug === 'all') params.delete('category');
    else params.set('category', slug);
    const qs = params.toString();
    router.replace(`/collection${qs ? `?${qs}` : ''}`, { scroll: false });
  };

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matches = initialProducts.filter((product) => {
      if (selectedCategory !== 'all') {
        const cat = categoryById.get(product.categoryId);
        if (!cat || cat.slug !== selectedCategory) return false;
      }

      if (q) {
        const inName = product.name.toLowerCase().includes(q);
        const inDesc = (product.description ?? '').toLowerCase().includes(q);
        const inSku = product.variants.some((v) => v.sku.toLowerCase().includes(q));
        if (!inName && !inDesc && !inSku) return false;
      }

      return true;
    });

    const sorted = [...matches];
    switch (sortBy) {
      case 'price-asc':
        sorted.sort((a, b) => a.price - b.price);
        break;
      case 'price-desc':
        sorted.sort((a, b) => b.price - a.price);
        break;
      case 'name-asc':
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'curated':
      default:
        break;
    }

    return sorted;
  }, [initialProducts, selectedCategory, searchQuery, sortBy, categoryById]);

  if (!apiReachable) {
    return (
      <div className={styles.stateBox} role="alert">
        <p className="eyebrow">API Connection</p>
        <h2 className={`display-heading ${styles.stateTitle}`}>Catalog unreachable</h2>
        <p className={styles.stateBody}>
          {errorMessage ?? 'Start the local API server at http://localhost:4000 to view live garments.'}
        </p>
      </div>
    );
  }

  return (
    <div className={styles.browser}>
      <div className={styles.toolbar}>
        <div className={styles.tabs} role="tablist" aria-label="Filter by category">
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'all'}
            className={`${styles.tab} ${selectedCategory === 'all' ? styles.tabActive : ''}`}
            onClick={() => handleCategoryChange('all')}
          >
            All Pieces ({initialProducts.length})
          </button>

          {categories.map((cat) => {
            const count = initialProducts.filter((p) => p.categoryId === cat.id).length;
            const active = selectedCategory === cat.slug;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.tab} ${active ? styles.tabActive : ''}`}
                onClick={() => handleCategoryChange(cat.slug)}
              >
                {humanizeCategory(cat.slug, cat.name)} ({count})
              </button>
            );
          })}
        </div>

        <div className={styles.controls}>
          <label className={styles.searchWrap}>
            <Search size={14} strokeWidth={1.4} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search piece or SKU"
              aria-label="Search collection by name or SKU"
              className={styles.searchInput}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className={styles.clearBtn}
                aria-label="Clear search"
              >
                <X size={13} strokeWidth={1.5} />
              </button>
            )}
          </label>

          <label className={styles.sortWrap}>
            <span className="sr-only">Sort products</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className={styles.sortSelect}
              aria-label="Sort products"
            >
              <option value="curated">Curated Order</option>
              <option value="price-asc">Price: Low to High</option>
              <option value="price-desc">Price: High to Low</option>
              <option value="name-asc">Alphabetical</option>
            </select>
          </label>
        </div>
      </div>

      <div className={styles.resultBar}>
        <span className="eyebrow tabular-nums">
          Showing {filteredProducts.length} of {initialProducts.length} pieces
        </span>
      </div>

      {filteredProducts.length === 0 ? (
        <div className={styles.stateBox} role="status">
          <h2 className={`display-heading ${styles.stateTitle}`}>No matching garments</h2>
          <p className={styles.stateBody}>
            Adjust your category selection or clear the search filter to browse the archive.
          </p>
          <button
            type="button"
            className={styles.resetBtn}
            onClick={() => {
              setSearchQuery('');
              handleCategoryChange('all');
            }}
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className={styles.grid}>
          {filteredProducts.map((product, index) => (
            <ProductCard
              key={product.id}
              product={product}
              category={categoryById.get(product.categoryId)}
              index={index}
              aspect="portrait"
            />
          ))}
        </div>
      )}
    </div>
  );
}
