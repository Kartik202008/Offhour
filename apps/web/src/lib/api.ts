import type {
  Category,
  HealthResponse,
  PaginatedResponse,
  ProductDetail,
  ProductListItem,
  ProductQuery,
  ProductResponse,
} from '@offhour/shared';

export interface HydratedCatalogData {
  products: ProductDetail[];
  categories: Category[];
  apiReachable: boolean;
  errorMessage: string | null;
}

function getBaseUrl(): string {
  if (typeof window !== 'undefined') {
    return '';
  }
  return process.env.API_URL ?? 'http://localhost:4000';
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const baseUrl = getBaseUrl();
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`API request failed (${res.status}) for ${path}`);
  }

  return (await res.json()) as T;
}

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
  const params = new URLSearchParams();
  if (query.categoryId) params.set('categoryId', query.categoryId);
  if (query.search) params.set('search', query.search);
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('pageSize', String(query.pageSize));
  if (query.sort) params.set('sort', query.sort);
  if (query.order) params.set('order', query.order);

  const qs = params.toString();
  return fetchJson<PaginatedResponse<ProductListItem>>(
    `/api/v1/products${qs ? `?${qs}` : ''}`
  );
}

export async function getProductBySlug(slug: string): Promise<ProductDetail | null> {
  try {
    const data = await fetchJson<ProductResponse>(`/api/v1/products/${encodeURIComponent(slug)}`);
    return data.product;
  } catch {
    return null;
  }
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
