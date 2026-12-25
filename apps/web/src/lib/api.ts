import type {
  AddWishlistItemInput,
  AddressResponse,
  AddressesResponse,
  AdminOverviewResponse,
  Category,
  CreateAddressInput,
  ErrorCode,
  ErrorResponse,
  HealthResponse,
  MeResponse,
  PaginatedResponse,
  ProductDetail,
  ProductListItem,
  ProductQuery,
  ProductResponse,
  RelatedProductsResponse,
  UpdateAddressInput,
  WishlistItemResponse,
  WishlistResponse,
} from '@offhour/shared';

export interface HydratedCatalogData {
  products: ProductDetail[];
  categories: Category[];
  apiReachable: boolean;
  errorMessage: string | null;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'NETWORK_ERROR' | 'UNKNOWN_ERROR';
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;

  constructor(params: {
    status: number;
    code: ErrorCode | 'NETWORK_ERROR' | 'UNKNOWN_ERROR';
    message: string;
    details?: Record<string, unknown>;
    requestId?: string;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId;
  }
}

export function parseApiErrorPayload(status: number, rawBody: unknown): ApiError {
  if (rawBody && typeof rawBody === 'object') {
    const envelope = rawBody as Partial<ErrorResponse> & { message?: unknown };
    if (envelope.error && typeof envelope.error === 'object') {
      const code =
        typeof envelope.error.code === 'string'
          ? (envelope.error.code as ErrorCode)
          : 'UNKNOWN_ERROR';
      const message =
        typeof envelope.error.message === 'string'
          ? envelope.error.message
          : `Request failed (${status})`;
      return new ApiError({
        status,
        code,
        message,
        details: envelope.error.details,
        requestId: typeof envelope.requestId === 'string' ? envelope.requestId : undefined,
      });
    }
    if (typeof envelope.message === 'string' && envelope.message.trim().length > 0) {
      return new ApiError({
        status,
        code: status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : 'UNKNOWN_ERROR',
        message: envelope.message,
      });
    }
  }

  return new ApiError({
    status,
    code: 'UNKNOWN_ERROR',
    message: `API request failed (${status})`,
  });
}

export function buildProductQueryParams(query: Partial<ProductQuery> = {}): URLSearchParams {
  const params = new URLSearchParams();
  if (query.categoryId) params.set('categoryId', query.categoryId);
  if (query.categorySlug) params.set('categorySlug', query.categorySlug);
  if (query.search) params.set('search', query.search);
  if (query.minPrice !== undefined) params.set('minPrice', String(query.minPrice));
  if (query.maxPrice !== undefined) params.set('maxPrice', String(query.maxPrice));
  if (query.size) params.set('size', query.size);
  if (query.color) params.set('color', query.color);
  if (query.inStock !== undefined) params.set('inStock', String(query.inStock));
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  if (query.sort) params.set('sort', query.sort);
  if (query.order) params.set('order', query.order);
  return params;
}

function getBaseUrl(): string {
  if (typeof window !== 'undefined') {
    return '';
  }
  return process.env.API_URL ?? 'http://localhost:4000';
}

async function fetchJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const baseUrl = getBaseUrl();
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
      credentials: init.credentials ?? 'include',
      cache: init.cache ?? 'no-store',
    });
  } catch (err) {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message:
        err instanceof Error ? err.message : 'Network request failed. Check local API server.',
    });
  }

  if (!res.ok) {
    let payload: unknown = null;
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        payload = (await res.json()) as unknown;
      } catch {
        payload = null;
      }
    }
    throw parseApiErrorPayload(res.status, payload);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

/* ---------- Health & Catalog ---------- */

export async function getApiHealth(): Promise<HealthResponse | null> {
  try {
    return await fetchJson<HealthResponse>('/health');
  } catch {
    return null;
  }
}

export async function getCategories(): Promise<PaginatedResponse<Category>> {
  return fetchJson<PaginatedResponse<Category>>('/api/v1/categories?page=1&pageSize=50');
}

export async function getProducts(
  query: Partial<ProductQuery> = {}
): Promise<PaginatedResponse<ProductListItem>> {
  const qs = buildProductQueryParams(query).toString();
  return fetchJson<PaginatedResponse<ProductListItem>>(
    `/api/v1/products${qs ? `?${qs}` : ''}`
  );
}

export async function getProductBySlug(slug: string): Promise<ProductDetail | null> {
  try {
    const data = await fetchJson<ProductResponse>(`/api/v1/products/${encodeURIComponent(slug)}`);
    return data.product;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    return null;
  }
}

export async function getRelatedProducts(
  slug: string,
  limit = 4
): Promise<RelatedProductsResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  return fetchJson<RelatedProductsResponse>(
    `/api/v1/products/${encodeURIComponent(slug)}/related?${params.toString()}`
  );
}

/**
 * Fetches categories + product list from the real API and hydrates full
 * ProductDetail records (description, variants, images) in parallel.
 */
export async function getHydratedCatalog(
  query: Partial<ProductQuery> = { pageSize: 50 }
): Promise<HydratedCatalogData> {
  try {
    const [categoriesRes, productsRes] = await Promise.all([
      getCategories(),
      getProducts({ page: 1, pageSize: 50, ...query }),
    ]);

    const detailed = await Promise.all(
      productsRes.items.map(async (item): Promise<ProductDetail | null> => {
        return getProductBySlug(item.slug);
      })
    );

    const products = detailed.filter((p): p is ProductDetail => p !== null);

    // Order in a deliberate luxury rail cadence when using default ordering
    const RAIL_CADENCE = [
      'classic-white-oxford-shirt',
      'navy-chino-trousers',
      'floral-summer-dress',
      'silk-scarf-ivory',
      'black-leather-loafers',
    ];

    if (!query.sort) {
      products.sort((a, b) => {
        const ai = RAIL_CADENCE.indexOf(a.slug);
        const bi = RAIL_CADENCE.indexOf(b.slug);
        if (ai === -1 && bi === -1) return a.name.localeCompare(b.name);
        if (ai === -1) return 1;
        if (bi === -1) return -1;
        return ai - bi;
      });
    }

    return {
      products,
      categories: categoriesRes.items,
      apiReachable: true,
      errorMessage: null,
    };
  } catch (err) {
    return {
      products: [],
      categories: [],
      apiReachable: false,
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Unable to reach catalog service on localhost:4000.',
    };
  }
}

/* ---------- Auth (Cookie-only HttpOnly sessions — no token storage) ---------- */

export interface SignUpInput {
  name: string;
  email: string;
  password: string;
}

export interface SignInInput {
  email: string;
  password: string;
}

export interface UpdateProfileInput {
  name: string;
  image?: string | null;
}

export async function getCurrentSession(): Promise<MeResponse | null> {
  try {
    return await fetchJson<MeResponse>('/api/v1/me');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

export async function signUpWithEmail(input: SignUpInput): Promise<void> {
  await fetchJson<unknown>('/api/auth/sign-up/email', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function signInWithEmail(input: SignInInput): Promise<void> {
  await fetchJson<unknown>('/api/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function signOut(): Promise<void> {
  await fetchJson<void>('/api/auth/sign-out', {
    method: 'POST',
  });
}

export async function updateUserProfile(input: UpdateProfileInput): Promise<void> {
  await fetchJson<unknown>('/api/auth/update-user', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/* ---------- Customer Addresses ---------- */

export async function getAddresses(): Promise<AddressesResponse> {
  return fetchJson<AddressesResponse>('/api/v1/addresses');
}

export async function createAddress(input: CreateAddressInput): Promise<AddressResponse> {
  return fetchJson<AddressResponse>('/api/v1/addresses', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateAddress(
  id: string,
  input: UpdateAddressInput
): Promise<AddressResponse> {
  return fetchJson<AddressResponse>(`/api/v1/addresses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deleteAddress(id: string): Promise<void> {
  await fetchJson<void>(`/api/v1/addresses/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/* ---------- Customer Wishlist ---------- */

export async function getWishlist(): Promise<WishlistResponse> {
  return fetchJson<WishlistResponse>('/api/v1/wishlist');
}

export async function addWishlistItem(
  input: AddWishlistItemInput
): Promise<WishlistItemResponse> {
  return fetchJson<WishlistItemResponse>('/api/v1/wishlist', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function removeWishlistItem(productId: string): Promise<void> {
  await fetchJson<void>(`/api/v1/wishlist/${encodeURIComponent(productId)}`, {
    method: 'DELETE',
  });
}

/* ---------- Admin ---------- */

export async function getAdminOverview(): Promise<AdminOverviewResponse> {
  return fetchJson<AdminOverviewResponse>('/api/v1/admin/overview');
}
