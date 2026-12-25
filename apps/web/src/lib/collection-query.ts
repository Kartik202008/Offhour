import type { ProductQuery } from '@offhour/shared';

export type CollectionSortKey = 'newest' | 'price-asc' | 'price-desc' | 'name-asc';
export type AvailabilityFilter = 'all' | 'in' | 'out';

export interface CollectionUrlState {
  category: string;
  search: string;
  minPrice: string; // INR major units string for input field
  maxPrice: string; // INR major units string for input field
  size: string;
  color: string;
  availability: AvailabilityFilter;
  sort: CollectionSortKey;
  page: number;
  pageSize: number;
}

export const DEFAULT_COLLECTION_PAGE_SIZE = 12;
export const ALLOWED_PAGE_SIZES = [6, 12, 24] as const;

export const DEFAULT_COLLECTION_STATE: CollectionUrlState = {
  category: 'all',
  search: '',
  minPrice: '',
  maxPrice: '',
  size: '',
  color: '',
  availability: 'all',
  sort: 'newest',
  page: 1,
  pageSize: DEFAULT_COLLECTION_PAGE_SIZE,
};

function parsePositiveInt(raw: string | null | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 1 ? n : fallback;
}

function parsePriceInput(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return '';
  return trimmed;
}

export function parseCollectionUrlState(
  params: Pick<URLSearchParams, 'get'>
): CollectionUrlState {
  const category = params.get('category')?.trim() || 'all';
  const search = params.get('search')?.trim() ?? '';
  const minPrice = parsePriceInput(params.get('minPrice'));
  const maxPrice = parsePriceInput(params.get('maxPrice'));
  const size = params.get('size')?.trim() ?? '';
  const color = params.get('color')?.trim() ?? '';

  const inStockRaw = params.get('inStock');
  const availability: AvailabilityFilter =
    inStockRaw === 'true' ? 'in' : inStockRaw === 'false' ? 'out' : 'all';

  const sortRaw = params.get('sort');
  const sort: CollectionSortKey =
    sortRaw === 'price-asc' ||
    sortRaw === 'price-desc' ||
    sortRaw === 'name-asc' ||
    sortRaw === 'newest'
      ? sortRaw
      : 'newest';

  const page = parsePositiveInt(params.get('page'), 1);
  const rawPageSize = parsePositiveInt(params.get('pageSize'), DEFAULT_COLLECTION_PAGE_SIZE);
  const pageSize = (ALLOWED_PAGE_SIZES as readonly number[]).includes(rawPageSize)
    ? rawPageSize
    : DEFAULT_COLLECTION_PAGE_SIZE;

  return {
    category,
    search,
    minPrice,
    maxPrice,
    size,
    color,
    availability,
    sort,
    page,
    pageSize,
  };
}

export function toCollectionSearchParams(state: CollectionUrlState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.category && state.category !== 'all') params.set('category', state.category);
  if (state.search.trim()) params.set('search', state.search.trim());
  if (state.minPrice.trim()) params.set('minPrice', state.minPrice.trim());
  if (state.maxPrice.trim()) params.set('maxPrice', state.maxPrice.trim());
  if (state.size.trim()) params.set('size', state.size.trim());
  if (state.color.trim()) params.set('color', state.color.trim());
  if (state.availability === 'in') params.set('inStock', 'true');
  if (state.availability === 'out') params.set('inStock', 'false');
  if (state.sort !== 'newest') params.set('sort', state.sort);
  if (state.page > 1) params.set('page', String(state.page));
  if (state.pageSize !== DEFAULT_COLLECTION_PAGE_SIZE) {
    params.set('pageSize', String(state.pageSize));
  }
  return params;
}

export function validatePriceRange(minPrice: string, maxPrice: string): string | null {
  const minVal = minPrice.trim() ? Number(minPrice) : null;
  const maxVal = maxPrice.trim() ? Number(maxPrice) : null;
  if (minVal !== null && (!Number.isFinite(minVal) || minVal < 0)) {
    return 'Minimum price must be zero or greater.';
  }
  if (maxVal !== null && (!Number.isFinite(maxVal) || maxVal < 0)) {
    return 'Maximum price must be zero or greater.';
  }
  if (minVal !== null && maxVal !== null && minVal > maxVal) {
    return 'Maximum price must be greater than or equal to minimum price.';
  }
  return null;
}

export function toApiProductQuery(state: CollectionUrlState): Partial<ProductQuery> {
  const query: Partial<ProductQuery> = {
    page: state.page,
    pageSize: state.pageSize,
  };

  if (state.category && state.category !== 'all') {
    query.categorySlug = state.category;
  }
  if (state.search.trim()) {
    query.search = state.search.trim();
  }
  if (state.minPrice.trim()) {
    const n = Number(state.minPrice);
    if (Number.isFinite(n) && n >= 0) query.minPrice = Math.round(n * 100);
  }
  if (state.maxPrice.trim()) {
    const n = Number(state.maxPrice);
    if (Number.isFinite(n) && n >= 0) query.maxPrice = Math.round(n * 100);
  }
  if (state.size.trim()) {
    query.size = state.size.trim();
  }
  if (state.color.trim()) {
    query.color = state.color.trim();
  }
  if (state.availability === 'in') query.inStock = true;
  if (state.availability === 'out') query.inStock = false;

  switch (state.sort) {
    case 'price-asc':
      query.sort = 'price';
      query.order = 'asc';
      break;
    case 'price-desc':
      query.sort = 'price';
      query.order = 'desc';
      break;
    case 'name-asc':
      query.sort = 'name';
      query.order = 'asc';
      break;
    case 'newest':
    default:
      query.sort = 'createdAt';
      query.order = 'desc';
      break;
  }

  return query;
}

export function countActiveCollectionFilters(state: CollectionUrlState): number {
  let count = 0;
  if (state.minPrice.trim() || state.maxPrice.trim()) count += 1;
  if (state.size.trim()) count += 1;
  if (state.color.trim()) count += 1;
  if (state.availability !== 'all') count += 1;
  return count;
}
