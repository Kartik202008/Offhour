'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { searchProducts, type ProductSearchResultItem } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { getCuratedMedia } from '@/lib/imagery';
import styles from './SearchOverlay.module.css';

interface SearchOverlayProps {
  open: boolean;
  onClose: () => void;
}

export function SearchOverlay({ open, onClose }: SearchOverlayProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProductSearchResultItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 20);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const normalized = query.replace(/\s+/g, ' ').trim();
    if (!normalized) {
      setResults([]);
      setTotal(0);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const timer = setTimeout(() => {
      searchProducts({ q: normalized, page: 1, pageSize: 8 }, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          setResults(res.items);
          setTotal(res.total);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : 'Unable to search catalog right now.');
          setResults([]);
          setTotal(0);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  if (!open) return null;

  const normalized = query.replace(/\s+/g, ' ').trim();

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!normalized) return;
    onClose();
    router.push(`/collection?search=${encodeURIComponent(normalized)}`);
  };

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label="Search OFFHOUR catalog"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.panel}>
        <form onSubmit={handleSubmit} className={styles.form} role="search">
          <Search size={17} strokeWidth={1.4} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className={styles.input}
            placeholder="Search garments, categories, or SKU…"
            aria-label="Search products by name, description, category, or SKU"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className={styles.iconBtn}
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
            >
              <X size={15} strokeWidth={1.5} />
            </button>
          )}
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Close search"
            onClick={onClose}
          >
            <X size={18} strokeWidth={1.4} />
          </button>
        </form>

        {error && (
          <div className={styles.error} role="alert">
            {error}
          </div>
        )}

        {!normalized && !error && (
          <p className={styles.status}>
            Type a garment name, category (Men&apos;s, Women&apos;s, Shoes, Accessories), or SKU.
            Press Enter to view all results in Collection.
          </p>
        )}

        {normalized && loading && (
          <p className={styles.status} aria-busy="true">
            Searching archive…
          </p>
        )}

        {normalized && !loading && !error && results.length === 0 && (
          <p className={styles.status}>
            No garments found matching &ldquo;{normalized}&rdquo;.
          </p>
        )}

        {!loading && !error && results.length > 0 && (
          <>
            <div className={styles.results}>
              {results.map((item) => {
                const imgSrc =
                  item.primaryImage?.url ?? getCuratedMedia(item.slug).editorialSrc;
                return (
                  <Link
                    key={item.id}
                    href={`/products/${item.slug}`}
                    className={styles.item}
                    onClick={onClose}
                  >
                    <img
                      src={imgSrc}
                      alt={item.primaryImage?.alt ?? item.name}
                      className={styles.thumb}
                    />
                    <div className={styles.meta}>
                      <div className={styles.name}>{item.name}</div>
                      <div className={styles.cat}>{item.category.name}</div>
                    </div>
                    <span className={`${styles.price} tabular-nums`}>
                      {formatMoney(item.price, item.currency)}
                    </span>
                  </Link>
                );
              })}
            </div>

            <div className={styles.footerRow}>
              <span className={styles.cat}>
                Showing {results.length} of {total}
              </span>
              <Link
                href={`/collection?search=${encodeURIComponent(normalized)}`}
                className={styles.viewAll}
                onClick={onClose}
              >
                View all in Collection →
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
