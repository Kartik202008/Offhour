'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react';
import type { Category, PaginatedResponse, ProductListItem } from '@offhour/shared';
import { ApiError, getProducts } from '@/lib/api';
import {
  ALLOWED_PAGE_SIZES,
  DEFAULT_COLLECTION_STATE,
  countActiveCollectionFilters,
  parseCollectionUrlState,
  toApiProductQuery,
  toCollectionSearchParams,
  validatePriceRange,
  type AvailabilityFilter,
  type CollectionSortKey,
  type CollectionUrlState,
} from '@/lib/collection-query';
import { humanizeCategory } from '@/lib/format';
import { ProductCard } from '@/components/ProductCard/ProductCard';
import styles from './CollectionBrowser.module.css';

interface CollectionBrowserProps {
  initialData: PaginatedResponse<ProductListItem>;
  initialState: CollectionUrlState;
  categories: Category[];
  availableSizes: string[];
  availableColors: string[];
  apiReachable: boolean;
  errorMessage: string | null;
}

export function CollectionBrowser({
  initialData,
  initialState,
  categories,
  availableSizes,
  availableColors,
  apiReachable,
  errorMessage,
}: CollectionBrowserProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [data, setData] = useState<PaginatedResponse<ProductListItem>>(initialData);
  const [isLoading, setIsLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(
    apiReachable ? null : errorMessage ?? 'Catalog unreachable.'
  );
  const [filtersOpen, setFiltersOpen] = useState(
    countActiveCollectionFilters(initialState) > 0
  );

  // Local controlled inputs so typing stays smooth before pushing to URL
  const searchParamsString = searchParams.toString();
  const urlState = useMemo(
    () => parseCollectionUrlState(new URLSearchParams(searchParamsString)),
    [searchParamsString]
  );

  const [searchDraft, setSearchDraft] = useState(urlState.search);
  const [minPriceDraft, setMinPriceDraft] = useState(urlState.minPrice);
  const [maxPriceDraft, setMaxPriceDraft] = useState(urlState.maxPrice);

  const priceValidationError = useMemo(
    () => validatePriceRange(minPriceDraft, maxPriceDraft),
    [minPriceDraft, maxPriceDraft]
  );

  const requestSeqRef = useRef(0);
  const firstMountRef = useRef(true);

  const categoryById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  // Keep draft inputs in sync on browser Back/Forward or external nav links
  useEffect(() => {
    setSearchDraft(urlState.search);
    setMinPriceDraft(urlState.minPrice);
    setMaxPriceDraft(urlState.maxPrice);
  }, [urlState.search, urlState.minPrice, urlState.maxPrice]);

  const navigateWithState = useCallback(
    (patch: Partial<CollectionUrlState>, options: { resetPage?: boolean; replace?: boolean } = {}) => {
      const next: CollectionUrlState = {
        ...urlState,
        ...patch,
        page: options.resetPage !== false ? 1 : patch.page ?? urlState.page,
      };
      const qs = toCollectionSearchParams(next).toString();
      const target = `/collection${qs ? `?${qs}` : ''}`;
      if (options.replace) {
        router.replace(target, { scroll: false });
      } else {
        router.push(target, { scroll: false });
      }
    },
    [router, urlState]
  );

  const fetchCatalog = useCallback(async (state: CollectionUrlState) => {
    const invalid = validatePriceRange(state.minPrice, state.maxPrice);
    if (invalid) {
      setFetchError(invalid);
      setIsLoading(false);
      return;
    }

    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setFetchError(null);

    try {
      const res = await getProducts(toApiProductQuery(state));
      if (seq !== requestSeqRef.current) return;
      setData(res);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setFetchError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
          ? err.message
          : 'Unable to load collection from the catalog service.'
      );
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  // Re-fetch from backend API whenever URL searchParams change (including Back/Forward)
  useEffect(() => {
    if (firstMountRef.current) {
      firstMountRef.current = false;
      return;
    }
    void fetchCatalog(urlState);
  }, [fetchCatalog, urlState]);

  // Debounced search sync into URL (and thus server fetch)
  useEffect(() => {
    if (searchDraft === urlState.search) return;
    const timer = window.setTimeout(() => {
      navigateWithState({ search: searchDraft }, { replace: true });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchDraft, urlState.search, navigateWithState]);

  const handleApplyPrice = () => {
    if (priceValidationError) return;
    navigateWithState({ minPrice: minPriceDraft, maxPrice: maxPriceDraft });
  };

  const handleResetAll = () => {
    setSearchDraft('');
    setMinPriceDraft('');
    setMaxPriceDraft('');
    router.push('/collection', { scroll: false });
  };

  const activeFilterCount = countActiveCollectionFilters(urlState);
  const currentReturnUrl = `/collection${searchParamsString ? `?${searchParamsString}` : ''}`;

  const rangeStart = data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const rangeEnd = Math.min(data.total, data.page * data.pageSize);

  return (
    <div className={styles.browser}>
      {/* Primary Category & Toolbar Row */}
      <div className={styles.toolbar}>
        <div className={styles.tabs} role="tablist" aria-label="Filter by category">
          <button
            type="button"
            role="tab"
            aria-selected={urlState.category === 'all'}
            className={`${styles.tab} ${urlState.category === 'all' ? styles.tabActive : ''}`}
            onClick={() => navigateWithState({ category: 'all' })}
          >
            All Pieces
          </button>

          {categories.map((cat) => {
            const active = urlState.category === cat.slug;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.tab} ${active ? styles.tabActive : ''}`}
                onClick={() => navigateWithState({ category: cat.slug })}
              >
                {humanizeCategory(cat.slug, cat.name)}
              </button>
            );
          })}
        </div>

        <div className={styles.controls}>
          <label className={styles.searchWrap}>
            <Search size={14} strokeWidth={1.4} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="search"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder="Search name or SKU"
              aria-label="Search collection by name, description, or SKU"
              className={styles.searchInput}
            />
            {searchDraft && (
              <button
                type="button"
                onClick={() => {
                  setSearchDraft('');
                  navigateWithState({ search: '' });
                }}
                className={styles.clearBtn}
                aria-label="Clear search"
              >
                <X size={13} strokeWidth={1.5} />
              </button>
            )}
          </label>

          <button
            type="button"
            className={`${styles.filterToggle} ${filtersOpen || activeFilterCount > 0 ? styles.filterToggleActive : ''}`}
            aria-expanded={filtersOpen}
            aria-controls="collection-filter-panel"
            onClick={() => setFiltersOpen((prev) => !prev)}
          >
            <SlidersHorizontal size={14} strokeWidth={1.35} aria-hidden="true" />
            <span>
              Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            </span>
          </button>

          <label className={styles.sortWrap}>
            <span className="sr-only">Sort products</span>
            <select
              value={urlState.sort}
              onChange={(e) =>
                navigateWithState({ sort: e.target.value as CollectionSortKey })
              }
              className={styles.sortSelect}
              aria-label="Sort products"
            >
              <option value="newest">Newest First</option>
              <option value="price-asc">Price: Low to High</option>
              <option value="price-desc">Price: High to Low</option>
              <option value="name-asc">Name: A to Z</option>
            </select>
          </label>
        </div>
      </div>

      {/* Collapsible Server-Backed Filter Drawer */}
      {filtersOpen && (
        <section
          id="collection-filter-panel"
          className={styles.filterPanel}
          aria-label="Additional catalog filters"
        >
          {/* Price Range (INR -> sent to API in paise) */}
          <div className={styles.filterGroup}>
            <span className={styles.filterLabel}>Price Range (INR)</span>
            <div className={styles.priceRow}>
              <input
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={minPriceDraft}
                onChange={(e) => setMinPriceDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleApplyPrice()}
                placeholder="Min ₹"
                aria-label="Minimum price in rupees"
                className={styles.priceInput}
              />
              <span className={styles.priceSep} aria-hidden="true">–</span>
              <input
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={maxPriceDraft}
                onChange={(e) => setMaxPriceDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleApplyPrice()}
                placeholder="Max ₹"
                aria-label="Maximum price in rupees"
                className={styles.priceInput}
              />
              <button
                type="button"
                className={styles.applyBtn}
                onClick={handleApplyPrice}
                disabled={Boolean(priceValidationError)}
              >
                Apply
              </button>
            </div>
            {priceValidationError && (
              <p className={styles.inlineError} role="alert">
                {priceValidationError}
              </p>
            )}
          </div>

          {/* Availability */}
          <div className={styles.filterGroup}>
            <span className={styles.filterLabel}>Availability</span>
            <div className={styles.chipRow} role="radiogroup" aria-label="Availability filter">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'in', label: 'In Stock' },
                  { id: 'out', label: 'Out of Stock' },
                ] as const
              ).map((opt) => {
                const selected = urlState.availability === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() =>
                      navigateWithState({ availability: opt.id as AvailabilityFilter })
                    }
                    className={`${styles.chip} ${selected ? styles.chipActive : ''}`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sizes */}
          {availableSizes.length > 0 && (
            <div className={styles.filterGroup}>
              <span className={styles.filterLabel}>Size</span>
              <div className={styles.chipRow}>
                {availableSizes.map((size) => {
                  const selected = urlState.size.toLowerCase() === size.toLowerCase();
                  return (
                    <button
                      key={size}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => navigateWithState({ size: selected ? '' : size })}
                      className={`${styles.chip} ${selected ? styles.chipActive : ''}`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Colors */}
          {availableColors.length > 0 && (
            <div className={styles.filterGroup}>
              <span className={styles.filterLabel}>Color</span>
              <div className={styles.chipRow}>
                {availableColors.map((color) => {
                  const selected = urlState.color.toLowerCase() === color.toLowerCase();
                  return (
                    <button
                      key={color}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => navigateWithState({ color: selected ? '' : color })}
                      className={`${styles.chip} ${selected ? styles.chipActive : ''}`}
                    >
                      {color}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Results Header & Active Reset */}
      <div className={styles.resultBar}>
        <span className="eyebrow tabular-nums" aria-live="polite">
          {isLoading
            ? 'Updating archive…'
            : data.total === 0
            ? '0 pieces found'
            : `Showing ${rangeStart}–${rangeEnd} of ${data.total} pieces`}
        </span>

        <div className={styles.resultActions}>
          {(activeFilterCount > 0 ||
            urlState.category !== 'all' ||
            urlState.search.length > 0 ||
            urlState.sort !== DEFAULT_COLLECTION_STATE.sort) && (
            <button type="button" className={styles.clearAllBtn} onClick={handleResetAll}>
              Clear All
            </button>
          )}

          <label className={styles.pageSizeLabel}>
            <span className="sr-only">Items per page</span>
            <select
              value={urlState.pageSize}
              onChange={(e) =>
                navigateWithState({ pageSize: Number(e.target.value) })
              }
              className={styles.pageSizeSelect}
              aria-label="Items per page"
            >
              {ALLOWED_PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n} / page
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* States */}
      {fetchError ? (
        <div className={styles.stateBox} role="alert">
          <p className="eyebrow">Catalog Error</p>
          <h2 className={`display-heading ${styles.stateTitle}`}>Unable to load pieces</h2>
          <p className={styles.stateBody}>{fetchError}</p>
          <button
            type="button"
            className={styles.resetBtn}
            onClick={() => void fetchCatalog(urlState)}
          >
            Retry
          </button>
        </div>
      ) : isLoading && data.items.length === 0 ? (
        <div className={styles.grid} aria-busy="true" aria-label="Loading products">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className={styles.skeletonCard}>
              <div className={styles.skeletonMedia} />
              <div className={styles.skeletonLine} />
              <div className={styles.skeletonLineShort} />
            </div>
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <div className={styles.stateBox} role="status">
          <h2 className={`display-heading ${styles.stateTitle}`}>No matching garments</h2>
          <p className={styles.stateBody}>
            Adjust your category, price range, or variant filters to explore the archive.
          </p>
          <button type="button" className={styles.resetBtn} onClick={handleResetAll}>
            Reset Filters
          </button>
        </div>
      ) : (
        <div
          className={`${styles.grid} ${isLoading ? styles.gridLoading : ''}`}
          aria-busy={isLoading}
        >
          {data.items.map((product, index) => (
            <ProductCard
              key={product.id}
              product={product}
              category={categoryById.get(product.categoryId)}
              index={index}
              aspect="portrait"
              returnTo={currentReturnUrl}
            />
          ))}
        </div>
      )}

      {/* Pagination */}
      {data.totalPages > 1 && (
        <nav className={styles.pagination} aria-label="Collection pagination">
          <button
            type="button"
            className={styles.pageBtn}
            disabled={data.page <= 1 || isLoading}
            onClick={() =>
              navigateWithState({ page: Math.max(1, data.page - 1) }, { resetPage: false })
            }
            aria-label="Previous page"
          >
            <ChevronLeft size={15} strokeWidth={1.3} />
            <span>Previous</span>
          </button>

          <span className={`${styles.pageInfo} tabular-nums`}>
            Page {data.page} of {data.totalPages}
          </span>

          <button
            type="button"
            className={styles.pageBtn}
            disabled={data.page >= data.totalPages || isLoading}
            onClick={() =>
              navigateWithState(
                { page: Math.min(data.totalPages, data.page + 1) },
                { resetPage: false }
              )
            }
            aria-label="Next page"
          >
            <span>Next</span>
            <ChevronRight size={15} strokeWidth={1.3} />
          </button>
        </nav>
      )}
    </div>
  );
}
