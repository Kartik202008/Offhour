'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import styles from './error.module.css';

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  useEffect(() => {
    console.error('OFFHOUR route error:', error);
  }, [error]);

  return (
    <main className={styles.page} role="alert">
      <span className="eyebrow">Atelier Notice</span>
      <h1 className={`display-heading ${styles.title}`}>Something interrupted this view</h1>
      <p className={styles.copy}>
        We could not render this page right now. You can retry or return to the garment rail.
      </p>
      <div className={styles.actions}>
        <button type="button" onClick={reset} className={styles.primary}>
          Try Again
        </button>
        <Link href="/" className={styles.secondary}>
          Return to Rail
        </Link>
      </div>
    </main>
  );
}
