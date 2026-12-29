'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AdminNewsletterSubscriber } from '@offhour/shared';
import {
  deleteAdminNewsletterSubscriber,
  exportAdminNewsletterCsv,
  getAdminNewsletterSubscribers,
} from '@/lib/api';
import styles from './AdminConsole.module.css';

const PAGE_SIZE = 20;

export function AdminNewsletterPanel() {
  const [items, setItems] = useState<AdminNewsletterSubscriber[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminNewsletterSubscribers({
        page,
        pageSize: PAGE_SIZE,
        search: appliedSearch || undefined,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load subscribers.');
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setOk(null);
    try {
      const blob = await exportAdminNewsletterCsv();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'offhour-newsletter-subscribers.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setOk('Exported subscriber list to CSV.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export subscribers.');
    } finally {
      setExporting(false);
    }
  };

  const handleUnsubscribe = async (sub: AdminNewsletterSubscriber) => {
    if (inFlightRef.current) return;
    if (!window.confirm(`Remove ${sub.email} from newsletter subscribers?`)) return;
    inFlightRef.current = true;
    setBusyId(sub.id);
    setError(null);
    setOk(null);
    try {
      await deleteAdminNewsletterSubscriber(sub.id);
      setOk(`Removed ${sub.email} from subscribers.`);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove subscriber.');
    } finally {
      inFlightRef.current = false;
      setBusyId(null);
    }
  };

  return (
    <div className={styles.panelPage}>
      <div className="container">
        {error && (
          <div className={styles.alertError} role="alert">
            {error}
          </div>
        )}
        {ok && (
          <div className={styles.alertOk} role="status">
            {ok}
          </div>
        )}

        <section className={styles.section}>
          <div className={styles.row} style={{ justifyContent: 'space-between', marginBottom: 16 }}>
            <h2 className={`display-heading ${styles.sectionTitle}`} style={{ margin: 0 }}>
              Newsletter Subscribers ({total})
            </h2>

            <div className={styles.actionsInline}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setPage(1);
                  setAppliedSearch(searchInput.trim());
                }}
                className={styles.actionsInline}
              >
                <input
                  type="search"
                  className={styles.input}
                  aria-label="Search newsletter subscribers by email"
                  placeholder="Search email"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
                <button type="submit" className={styles.btn} disabled={loading}>
                  Search
                </button>
              </form>

              <button
                type="button"
                className={styles.btnPrimary}
                disabled={exporting || total === 0}
                onClick={() => void handleExport()}
              >
                {exporting ? 'Exporting…' : 'Export CSV'}
              </button>

              <button
                type="button"
                className={styles.btn}
                disabled={loading}
                onClick={() => void loadList()}
              >
                Refresh
              </button>
            </div>
          </div>

          {loading ? (
            <p className={styles.muted} aria-busy="true">
              Loading subscribers…
            </p>
          ) : items.length === 0 ? (
            <p className={styles.muted}>No newsletter subscribers match the current filter.</p>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Email</th>
                      <th>Status</th>
                      <th>Subscribed On</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((sub) => (
                      <tr key={sub.id}>
                        <td>{sub.email}</td>
                        <td>
                          <span className={styles.badge}>Subscribed</span>
                        </td>
                        <td className="tabular-nums">
                          {new Date(sub.createdAt).toLocaleString('en-IN')}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={styles.btn}
                            disabled={busyId !== null}
                            onClick={() => void handleUnsubscribe(sub)}
                          >
                            {busyId === sub.id ? 'Removing…' : 'Unsubscribe'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div
                  className={styles.row}
                  style={{ justifyContent: 'space-between', marginTop: 16 }}
                >
                  <span className={styles.muted}>
                    Page {page} of {totalPages}
                  </span>
                  <div className={styles.actionsInline}>
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={loading || page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={loading || page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
