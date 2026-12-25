'use client';

import Link from 'next/link';
import styles from './GarmentRailFallback.module.css';

interface GarmentRailFallbackProps {
  loading?: boolean;
  errorMessage?: string | null;
}

export function GarmentRailFallback({ loading = false, errorMessage = null }: GarmentRailFallbackProps) {
  return (
    <section className={styles.stage} aria-label="Interactive garment rail">
      <div className={styles.railLine} aria-hidden="true" />
      <div className={styles.center}>
        <p className="eyebrow">OFFHOUR · Archive 01</p>
        {loading ? (
          <>
            <h1 className={`display-heading ${styles.title}`}>Preparing the Rail</h1>
            <p className={styles.sub}>Loading studio garments and live catalog inventory.</p>
          </>
        ) : (
          <>
            <h1 className={`display-heading ${styles.title}`}>Catalog Unavailable</h1>
            <p className={styles.sub}>
              {errorMessage ?? 'Unable to connect to the local catalog service.'}
            </p>
            <div className={styles.actions}>
              <Link href="/collection" className={styles.cta}>
                Browse Collection
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
