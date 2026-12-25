import { Suspense } from 'react';
import { getHydratedCatalog } from '@/lib/api';
import { CollectionBrowser } from '@/components/CollectionBrowser/CollectionBrowser';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Collection — OFFHOUR',
  description: 'Explore the complete OFFHOUR Edition 01 garment archive with live availability.',
};

export default async function CollectionPage() {
  const { products, categories, apiReachable, errorMessage } = await getHydratedCatalog();

  return (
    <main className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <span className="eyebrow">Archive 01 · Live Catalog</span>
          <h1 className={`display-heading ${styles.title}`}>Collection</h1>
          <p className={styles.subtitle}>
            Tailored foundations, silk layers, and calfskin footwear — retrieved directly from
            the local OFFHOUR catalog service with real-time variant availability.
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
            initialProducts={products}
            categories={categories}
            apiReachable={apiReachable}
            errorMessage={errorMessage}
          />
        </Suspense>
      </div>
    </main>
  );
}
