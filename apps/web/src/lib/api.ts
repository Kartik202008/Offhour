import type {
  AddWishlistItemInput,
  AddressResponse,
  AddressesResponse,
  AdminContactMessagesListResponse,
  AdminContactQuery,
  AdminCustomerDetailResponse,
  AdminCustomerQuery,
  AdminCustomersListResponse,
  AdminNewsletterListResponse,
  AdminNewsletterQuery,
  AdminNotificationQuery,
  AdminNotificationsListResponse,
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
        err instanceof Error ? err.message : 'Network request failed. Please try again.',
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

export interface ProductSearchResultItem {
  id: string;
  slug: string;
  name: string;
  price: number;
  mrpPrice: number | null;
  currency: string;
  category: { slug: string; name: string };
  primaryImage: { url: string; alt: string | null } | null;
}

export interface ProductSearchResponse {
  query: string;
  items: ProductSearchResultItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export async function searchProducts(
  params: {
    q: string;
    categorySlug?: string;
    sort?: 'price' | 'name' | 'createdAt';
    order?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  },
  signal?: AbortSignal
): Promise<ProductSearchResponse> {
  const qs = new URLSearchParams();
  qs.set('q', params.q.replace(/\s+/g, ' ').trim());
  if (params.categorySlug) qs.set('categorySlug', params.categorySlug);
  if (params.sort) qs.set('sort', params.sort);
  if (params.order) qs.set('order', params.order);
  if (params.page !== undefined) qs.set('page', String(params.page));
  if (params.pageSize !== undefined) qs.set('pageSize', String(params.pageSize));
  return fetchJson<ProductSearchResponse>(`/api/v1/products/search?${qs.toString()}`, {
    signal,
  });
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
          : 'Our catalog is temporarily unavailable. Please try again in a moment.',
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

export interface AuthProvidersStatus {
  emailEnabled: boolean;
  googleEnabled: boolean;
  passwordResetEnabled: boolean;
}

export async function getAuthProviders(): Promise<AuthProvidersStatus> {
  return fetchJson<AuthProvidersStatus>('/api/auth/providers');
}

export async function signInWithGoogle(
  callbackURL = '/',
  errorCallbackURL?: string
): Promise<{ url?: string }> {
  return fetchJson<{ url?: string }>('/api/auth/sign-in/social', {
    method: 'POST',
    body: JSON.stringify({
      provider: 'google',
      callbackURL,
      ...(errorCallbackURL ? { errorCallbackURL } : {}),
    }),
  });
}

export async function requestPasswordReset(
  email: string,
  redirectTo: string
): Promise<{ status?: boolean; message?: string }> {
  return fetchJson<{ status?: boolean; message?: string }>('/api/auth/request-password-reset', {
    method: 'POST',
    body: JSON.stringify({
      email,
      redirectTo,
    }),
  });
}

export async function resetPasswordWithToken(
  newPassword: string,
  token: string
): Promise<{ status?: boolean }> {
  return fetchJson<{ status?: boolean }>('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({
      newPassword,
      token,
    }),
  });
}

export interface LinkedAccountItem {
  providerId: string;
  createdAt: string;
}

export async function getMyLinkedAccounts(): Promise<{ items: LinkedAccountItem[] }> {
  return fetchJson<{ items: LinkedAccountItem[] }>('/api/v1/me/accounts');
}

export async function linkGoogleAccount(callbackURL: string): Promise<{ url?: string }> {
  return fetchJson<{ url?: string }>('/api/auth/link-social', {
    method: 'POST',
    body: JSON.stringify({
      provider: 'google',
      callbackURL,
    }),
  });
}

export async function sendEmailVerification(
  email: string,
  callbackURL: string
): Promise<{ status?: boolean }> {
  return fetchJson<{ status?: boolean }>('/api/auth/send-verification-email', {
    method: 'POST',
    body: JSON.stringify({
      email,
      callbackURL,
    }),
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

/* ---------- Customer Cart ---------- */

export interface CartItemWithVariant {
  id: string;
  cartId: string;
  variantId: string;
  quantity: number;
  createdAt: string;
  updatedAt: string;
  variant: {
    id: string;
    sku: string;
    size: string;
    color: string;
    stock: number;
    priceAdj: number;
    product: {
      id: string;
      name: string;
      price: number;
      currency: string;
      isActive: boolean;
    };
  };
}

export interface CartWithItemsResponse {
  cart: {
    id: string;
    userId: string;
    createdAt: string;
    updatedAt: string;
  };
  items: CartItemWithVariant[];
  totalAmount: number;
}

export async function getCart(): Promise<CartWithItemsResponse> {
  return fetchJson<CartWithItemsResponse>('/api/v1/cart');
}

export async function addCartItem(variantId: string, quantity = 1): Promise<CartWithItemsResponse> {
  return fetchJson<CartWithItemsResponse>('/api/v1/cart/items', {
    method: 'POST',
    body: JSON.stringify({ variantId, quantity }),
  });
}

export async function updateCartItem(
  itemId: string,
  quantity: number
): Promise<CartWithItemsResponse> {
  return fetchJson<CartWithItemsResponse>(`/api/v1/cart/items/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity }),
  });
}

export async function removeCartItem(itemId: string): Promise<void> {
  await fetchJson<void>(`/api/v1/cart/items/${encodeURIComponent(itemId)}`, {
    method: 'DELETE',
  });
}

export async function clearCart(): Promise<void> {
  await fetchJson<void>('/api/v1/cart', { method: 'DELETE' });
}

/* ---------- Customer Orders & Payments ---------- */

export interface OrderRecord {
  id: string;
  userId: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: 'ONLINE' | 'COD';
  subtotalAmount?: number | null;
  discountAmount?: number;
  appliedVoucherCode?: string | null;
  totalAmount: number;
  currency: string;
  addressSnapshot: Record<string, unknown>;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VoucherRecord {
  id: string;
  code: string;
  sourceOrderId?: string | null;
  amount: number;
  currency: string;
  isUsed: boolean;
  usedAt?: string | null;
  usedOrderId?: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface OrderItemRecord {
  id: string;
  orderId: string;
  productId: string;
  variantId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  createdAt: string;
}

export interface OrderDetailResponse {
  order: OrderRecord;
  items: OrderItemRecord[];
  issuedVoucher?: VoucherRecord;
}

export interface OrdersListResponse {
  items: OrderRecord[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface InitPaymentResponse {
  payment: {
    id: string;
    orderId: string;
    provider: string;
    providerOrderId?: string | null;
    providerPaymentId?: string | null;
    amount: number;
    currency: string;
    status: string;
  };
  razorpayOrder: {
    id: string;
    amount: number;
    currency: string;
  };
  keyId: string;
  mode: 'test';
  isRetry: boolean;
}

export async function checkoutOrder(input: {
  addressId: string;
  idempotencyKey: string;
  paymentMethod?: 'ONLINE' | 'COD';
  voucherCode?: string;
}): Promise<OrderDetailResponse> {
  return fetchJson<OrderDetailResponse>('/api/v1/orders', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getVouchers(): Promise<{ items: VoucherRecord[] }> {
  return fetchJson<{ items: VoucherRecord[] }>('/api/v1/vouchers');
}

export async function validateVoucher(code: string): Promise<{ voucher: VoucherRecord }> {
  return fetchJson<{ voucher: VoucherRecord }>('/api/v1/vouchers/validate', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function getOrders(page = 1, pageSize = 20): Promise<OrdersListResponse> {
  return fetchJson<OrdersListResponse>(`/api/v1/orders?page=${page}&pageSize=${pageSize}`);
}

export async function getOrderById(orderId: string): Promise<OrderDetailResponse> {
  return fetchJson<OrderDetailResponse>(`/api/v1/orders/${encodeURIComponent(orderId)}`);
}

export async function cancelOrder(
  orderId: string,
  reason?: string
): Promise<OrderDetailResponse & { releasedReservations: number }> {
  return fetchJson<OrderDetailResponse & { releasedReservations: number }>(
    `/api/v1/orders/${encodeURIComponent(orderId)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }
  );
}

export async function initOrderPayment(orderId: string): Promise<InitPaymentResponse> {
  return fetchJson<InitPaymentResponse>(
    `/api/v1/orders/${encodeURIComponent(orderId)}/payment`,
    { method: 'POST' }
  );
}

export async function verifyOrderPayment(
  orderId: string,
  input: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }
): Promise<{ status: string; payment: InitPaymentResponse['payment'] }> {
  return fetchJson<{ status: string; payment: InitPaymentResponse['payment'] }>(
    `/api/v1/orders/${encodeURIComponent(orderId)}/payment/verify`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
}

/* ---------- Admin Operations (Catalog, Inventory, Orders, Refunds, Reconciliations) ---------- */

export interface AdminCategoryItem {
  id: string;
  slug: string;
  name: string;
  productCount: number;
}

export interface AdminVariantItem {
  id: string;
  sku: string;
  size: string;
  color: string;
  stock: number;
  priceAdj: number;
  isActive: boolean;
  productId: string;
  activeReserved?: number;
  availableStock?: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminProductListItem {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price: number;
  mrpPrice?: number | null;
  currency: string;
  categoryId: string;
  isActive: boolean;
  category: { id: string; slug: string; name: string };
  variantCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminProductImageItem {
  id: string;
  url: string;
  alt: string | null;
  position: number;
  productId: string | null;
  variantId: string | null;
  createdAt: string;
}

export interface AdminProductDetailItem {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price: number;
  mrpPrice?: number | null;
  currency: string;
  categoryId: string;
  isActive: boolean;
  category: { id: string; slug: string; name: string };
  variants: AdminVariantItem[];
  images?: AdminProductImageItem[];
  createdAt: string;
  updatedAt: string;
}

export interface InventoryAdjustmentItem {
  id: string;
  variantId: string;
  actorId: string | null;
  delta: number;
  previousStock: number;
  newStock: number;
  reason: string;
  note: string | null;
  refundId: string | null;
  createdAt: string;
}

export interface AdminOrderListItem extends OrderRecord {
  customer: { id: string; email: string; name: string | null };
  counts: { items: number; payments: number; reconciliations: number };
}

export interface AdminOrderDetailResponse {
  order: OrderRecord;
  customer: { id: string; email: string; name: string | null };
  items: OrderItemRecord[];
  payments: Array<{
    id: string;
    providerOrderId?: string;
    providerPaymentId?: string;
    amount: number;
    currency: string;
    status: string;
    refunds: Array<{
      id: string;
      providerRefundId?: string;
      idempotencyKey: string;
      amount: number;
      reason?: string;
      status: string;
      error?: string;
      createdAt: string;
    }>;
  }>;
  reconciliations: AdminReconciliationItem[];
  events: Array<{
    id: string;
    actorType: string;
    eventType: string;
    fromStatus: string | null;
    toStatus: string;
    reason: string | null;
    createdAt: string;
  }>;
}

export interface AdminReconciliationItem {
  id: string;
  orderId: string;
  paymentId?: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  amount: number;
  reason: string;
  status: 'OPEN' | 'RESOLVED';
  resolution?: string;
  resolvedAt?: string;
  createdAt: string;
}

export async function getAdminCategories(): Promise<{ items: AdminCategoryItem[] }> {
  return fetchJson<{ items: AdminCategoryItem[] }>('/api/v1/admin/categories');
}

export async function createAdminCategory(input: {
  slug: string;
  name: string;
}): Promise<{ category: { id: string; slug: string; name: string } }> {
  return fetchJson('/api/v1/admin/categories', { method: 'POST', body: JSON.stringify(input) });
}

export async function updateAdminCategory(
  id: string,
  input: { slug?: string; name?: string }
): Promise<{ category: { id: string; slug: string; name: string } }> {
  return fetchJson(`/api/v1/admin/categories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deleteAdminCategory(id: string): Promise<void> {
  await fetchJson<void>(`/api/v1/admin/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function getAdminProducts(params?: {
  page?: number;
  pageSize?: number;
  search?: string;
}): Promise<{ items: AdminProductListItem[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
  if (params?.search) qs.set('search', params.search);
  return fetchJson(`/api/v1/admin/products${qs.toString() ? `?${qs.toString()}` : ''}`);
}

export async function getAdminProductById(
  id: string
): Promise<{ product: AdminProductDetailItem }> {
  return fetchJson(`/api/v1/admin/products/${encodeURIComponent(id)}`);
}

export async function createAdminProduct(input: {
  slug: string;
  name: string;
  description?: string | null;
  price: number;
  mrpPrice?: number | null;
  categoryId: string;
  isActive?: boolean;
}): Promise<{ product: AdminProductDetailItem }> {
  return fetchJson('/api/v1/admin/products', { method: 'POST', body: JSON.stringify(input) });
}

export async function updateAdminProduct(
  id: string,
  input: Partial<{
    slug: string;
    name: string;
    description: string | null;
    price: number;
    mrpPrice: number | null;
    categoryId: string;
    isActive: boolean;
  }>
): Promise<{ product: AdminProductDetailItem }> {
  return fetchJson(`/api/v1/admin/products/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deactivateAdminProduct(id: string): Promise<void> {
  await fetchJson(`/api/v1/admin/products/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function addAdminProductImage(
  productId: string,
  input: { url: string; alt?: string | null }
): Promise<{ image: AdminProductImageItem }> {
  return fetchJson(`/api/v1/admin/products/${encodeURIComponent(productId)}/images`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateAdminProductImage(
  productId: string,
  imageId: string,
  input: Partial<{ url: string; alt: string | null }>
): Promise<{ image: AdminProductImageItem }> {
  return fetchJson(
    `/api/v1/admin/products/${encodeURIComponent(productId)}/images/${encodeURIComponent(imageId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
}

export async function reorderAdminProductImages(
  productId: string,
  imageIds: string[]
): Promise<{ images: AdminProductImageItem[] }> {
  return fetchJson(`/api/v1/admin/products/${encodeURIComponent(productId)}/images/reorder`, {
    method: 'POST',
    body: JSON.stringify({ imageIds }),
  });
}

export async function deleteAdminProductImage(
  productId: string,
  imageId: string
): Promise<{ deleted: boolean; images: AdminProductImageItem[] }> {
  return fetchJson(
    `/api/v1/admin/products/${encodeURIComponent(productId)}/images/${encodeURIComponent(imageId)}`,
    { method: 'DELETE' }
  );
}

export async function createAdminVariant(
  productId: string,
  input: {
    sku: string;
    size: string;
    color: string;
    stock: number;
    priceAdj: number;
  }
): Promise<{ variant: AdminVariantItem }> {
  return fetchJson(`/api/v1/admin/products/${encodeURIComponent(productId)}/variants`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateAdminVariant(
  variantId: string,
  input: Partial<{
    sku: string;
    size: string;
    color: string;
    priceAdj: number;
    isActive: boolean;
  }>
): Promise<{ variant: AdminVariantItem }> {
  return fetchJson(`/api/v1/admin/variants/${encodeURIComponent(variantId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deactivateAdminVariant(variantId: string): Promise<void> {
  await fetchJson(`/api/v1/admin/variants/${encodeURIComponent(variantId)}`, { method: 'DELETE' });
}

export async function adjustVariantStock(
  variantId: string,
  input: { delta: number; reason: string; note?: string }
): Promise<{ variant: AdminVariantItem; adjustment: InventoryAdjustmentItem }> {
  return fetchJson(`/api/v1/admin/variants/${encodeURIComponent(variantId)}/adjust-stock`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getVariantAdjustments(
  variantId: string
): Promise<{ items: InventoryAdjustmentItem[]; total: number }> {
  return fetchJson(`/api/v1/admin/variants/${encodeURIComponent(variantId)}/adjustments?page=1&pageSize=20`);
}

export async function getAdminOrders(params?: {
  status?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ items: AdminOrderListItem[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set('status', params.status);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
  return fetchJson(`/api/v1/admin/orders${qs.toString() ? `?${qs.toString()}` : ''}`);
}

export async function getAdminOrderById(orderId: string): Promise<AdminOrderDetailResponse> {
  return fetchJson(`/api/v1/admin/orders/${encodeURIComponent(orderId)}`);
}

export async function fulfillAdminOrder(
  orderId: string,
  input: {
    carrier: string;
    trackingNumber: string;
    trackingUrl?: string;
    deliveredAt?: string;
  }
): Promise<{ order: OrderRecord }> {
  return fetchJson(`/api/v1/admin/orders/${encodeURIComponent(orderId)}/fulfill`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function issueAdminRefund(
  orderId: string,
  input: { idempotencyKey: string; amount: number; reason?: string; paymentId?: string }
): Promise<{ refund: { id: string; status: string; amount: number }; replayed: boolean }> {
  return fetchJson(`/api/v1/admin/orders/${encodeURIComponent(orderId)}/refunds`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function restockAdminRefund(
  refundId: string,
  note?: string
): Promise<{ replayed: boolean; adjustments: InventoryAdjustmentItem[] }> {
  return fetchJson(`/api/v1/admin/refunds/${encodeURIComponent(refundId)}/restock`, {
    method: 'POST',
    body: JSON.stringify(note ? { note } : {}),
  });
}

export async function getAdminReconciliations(
  status?: 'OPEN' | 'RESOLVED'
): Promise<{ items: AdminReconciliationItem[]; total: number }> {
  const qs = status ? `?status=${status}` : '';
  return fetchJson(`/api/v1/admin/reconciliations${qs}`);
}

export async function resolveAdminReconciliation(
  id: string,
  resolution: string
): Promise<{ reconciliation: AdminReconciliationItem }> {
  return fetchJson(`/api/v1/admin/reconciliations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ resolution }),
  });
}

export async function getAdminCustomers(
  query: Partial<AdminCustomerQuery> = {}
): Promise<AdminCustomersListResponse> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  if (query.search && query.search.trim()) params.set('search', query.search.trim());
  if (query.verified) params.set('verified', query.verified);
  const qs = params.toString();
  return fetchJson<AdminCustomersListResponse>(`/api/v1/admin/customers${qs ? `?${qs}` : ''}`);
}

export async function getAdminCustomerById(id: string): Promise<AdminCustomerDetailResponse> {
  return fetchJson<AdminCustomerDetailResponse>(
    `/api/v1/admin/customers/${encodeURIComponent(id)}`
  );
}

/* ---------- Reviews, Newsletter & Contact ---------- */

export interface ProductReviewItem {
  id: string;
  productId: string;
  userId: string;
  authorName: string;
  rating: number;
  title: string | null;
  comment: string;
  isVerifiedPurchase: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductReviewsResponse {
  items: ProductReviewItem[];
  summary: {
    totalReviews: number;
    averageRating: number;
    distribution: Record<string, number>;
  };
}

export async function getProductReviews(slug: string): Promise<ProductReviewsResponse> {
  return fetchJson<ProductReviewsResponse>(
    `/api/v1/products/${encodeURIComponent(slug)}/reviews`
  );
}

export async function submitProductReview(
  slug: string,
  input: { rating: number; title?: string; comment: string }
): Promise<{ review: ProductReviewItem }> {
  return fetchJson<{ review: ProductReviewItem }>(
    `/api/v1/products/${encodeURIComponent(slug)}/reviews`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
}

export async function deleteProductReview(slug: string, reviewId: string): Promise<void> {
  await fetchJson<void>(
    `/api/v1/products/${encodeURIComponent(slug)}/reviews/${encodeURIComponent(reviewId)}`,
    { method: 'DELETE' }
  );
}

export async function subscribeNewsletter(
  email: string
): Promise<{ subscribed: boolean; alreadySubscribed: boolean; message: string }> {
  return fetchJson('/api/v1/newsletter', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function sendContactMessage(input: {
  name: string;
  email: string;
  subject: string;
  message: string;
}): Promise<{ id: string; createdAt: string; message: string }> {
  return fetchJson('/api/v1/contact', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/* ---------- Admin Operations (Inbox, Newsletter, Notifications) ---------- */

export async function getAdminContactMessages(
  query: Partial<AdminContactQuery> = {}
): Promise<AdminContactMessagesListResponse> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  if (query.search) params.set('search', query.search);
  const qs = params.toString();
  return fetchJson<AdminContactMessagesListResponse>(
    `/api/v1/admin/contact-messages${qs ? `?${qs}` : ''}`
  );
}

export async function deleteAdminContactMessage(id: string): Promise<void> {
  await fetchJson<void>(`/api/v1/admin/contact-messages/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function getAdminNewsletterSubscribers(
  query: Partial<AdminNewsletterQuery> = {}
): Promise<AdminNewsletterListResponse> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  if (query.search) params.set('search', query.search);
  const qs = params.toString();
  return fetchJson<AdminNewsletterListResponse>(
    `/api/v1/admin/newsletter${qs ? `?${qs}` : ''}`
  );
}

export async function deleteAdminNewsletterSubscriber(id: string): Promise<void> {
  await fetchJson<void>(`/api/v1/admin/newsletter/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function exportAdminNewsletterCsv(): Promise<Blob> {
  const res = await fetch(`${getBaseUrl()}/api/v1/admin/newsletter/export`, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
    throw parseApiErrorPayload(res.status, payload);
  }
  return res.blob();
}

export async function getAdminNotifications(
  query: Partial<AdminNotificationQuery> = {}
): Promise<AdminNotificationsListResponse> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  if (query.status) params.set('status', query.status);
  const qs = params.toString();
  return fetchJson<AdminNotificationsListResponse>(
    `/api/v1/admin/notifications${qs ? `?${qs}` : ''}`
  );
}

export async function retryAdminNotification(id: string): Promise<void> {
  await fetchJson(`/api/v1/admin/notifications/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
  });
}
