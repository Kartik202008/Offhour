import { Suspense } from 'react';
import { getCategories, getHydratedCatalog, getProducts } from '@/lib/api';
import {
  parseCollectionUrlState,
  toApiProductQuery,
  type CollectionUrlState,
} from '@/lib/collection-query';
import { CollectionBrowser } from '@/components/CollectionBrowser/CollectionBrowser';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Collection — OFFHOUR',
  description: 'Explore the complete OFFHOUR Edition 01 garment archive with server-backed discovery and live availability.',
};

interface CollectionPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function toUrlSearchParams(raw: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'string') params.set(key, val);
    else if (Array.isArray(val) && val[0]) params.set(key, val[0]);
  }
  return params;
}

export default async function CollectionPage({ searchParams }: CollectionPageProps) {
  const rawParams = await searchParams;
  const urlState: CollectionUrlState = parseCollectionUrlState(toUrlSearchParams(rawParams));

  let categories = [] as Awaited<ReturnType<typeof getCategories>>['items'];
  let initialPage = {
    items: [] as Awaited<ReturnType<typeof getProducts>>['items'],
    page: urlState.page,
    pageSize: urlState.pageSize,
    total: 0,
    totalPages: 0,
  };
  let availableSizes: string[] = [];
  let availableColors: string[] = [];
  let apiReachable = true;
  let errorMessage: string | null = null;

  try {
    const [categoriesRes, productsRes, catalogForFacets] = await Promise.all([
      getCategories(),
      getProducts(toApiProductQuery(urlState)),
      getHydratedCatalog({ pageSize: 50 }),
    ]);

    categories = categoriesRes.items;
    initialPage = productsRes;

    // Derive real size & color filter facets strictly from actual backend catalog variants
    const sizes = new Set<string>();
    const colors = new Set<string>();
    for (const p of catalogForFacets.products) {
      for (const v of p.variants) {
        if (v.size) sizes.add(v.size);
        if (v.color) colors.add(v.color);
      }
    }
    availableSizes = Array.from(sizes).sort((a, b) => a.localeCompare(b));
    availableColors = Array.from(colors).sort((a, b) => a.localeCompare(b));
  } catch (err) {
    apiReachable = false;
    errorMessage =
      err instanceof Error
        ? err.message
        : 'Our catalog is temporarily unavailable. Please try again in a moment.';
  }

  return (
    <main className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <span className="eyebrow">Archive 01 · Live Catalog</span>
          <h1 className={`display-heading ${styles.title}`}>Collection</h1>
          <p className={styles.subtitle}>
            Tailored foundations, silk layers, and calfskin footwear — filtered, sorted,
            and paginated directly by the OFFHOUR catalog API.
          </p>
        </header>

        <Suspense
          fallback={
            <div className={styles.loadingState} aria-busy="true">
              Loading collection…
            </div>
          }
        >
          <CollectionBrowser
            initialData={initialPage}
            initialState={urlState}
            categories={categories}
            availableSizes={availableSizes}
            availableColors={availableColors}
            apiReachable={apiReachable}
            errorMessage={errorMessage}
          />
        </Suspense>
      </div>
    </main>
  );
}
