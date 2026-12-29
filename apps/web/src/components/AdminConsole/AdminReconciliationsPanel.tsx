'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  getAdminReconciliations,
  resolveAdminReconciliation,
  type AdminReconciliationItem,
} from '@/lib/api';
import { formatMoney } from '@/lib/format';
import styles from './AdminConsole.module.css';

export function AdminReconciliationsPanel() {
  const [items, setItems] = useState<AdminReconciliationItem[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminReconciliations();
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reconciliations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleResolve = async (id: string) => {
    if (busyId) return;
    const note = (notes[id] ?? '').trim();
    if (!note) {
      setError('A resolution note is required.');
      return;
    }
    setBusyId(id);
    setError(null);
    setOk(null);
    try {
      await resolveAdminReconciliation(id, note);
      setOk('Reconciliation resolved and logged.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resolve reconciliation.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={styles.panelPage}>
      <div className="container">
        {error && <div className={styles.alertError} role="alert">{error}</div>}
        {ok && <div className={styles.alertOk} role="status">{ok}</div>}

        <section className={styles.section}>
          <div className={styles.row} style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <h2 className={`display-heading ${styles.sectionTitle}`} style={{ margin: 0 }}>
              Payment Reconciliations ({items.length})
            </h2>
            <button
              type="button"
              className={styles.btn}
              onClick={() => void load()}
              disabled={loading || busyId !== null}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>

          {loading ? (
            <p className={styles.muted} aria-busy="true">Loading payment reconciliations…</p>
          ) : items.length === 0 ? (
            <p className={styles.muted}>No payment reconciliations recorded.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Reason</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Resolution</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={r.id}>
                      <td className="tabular-nums">{r.orderId.slice(0, 8)}</td>
                      <td>{r.reason}</td>
                      <td className="tabular-nums">{formatMoney(r.amount, 'INR')}</td>
                      <td>
                        <span className={styles.badge}>{r.status}</span>
                      </td>
                      <td>
                        {r.status === 'RESOLVED' ? (
                          <span className={styles.muted}>{r.resolution}</span>
                        ) : (
                          <div className={styles.actionsInline}>
                            <input
                              className={styles.input}
                              placeholder="Audit resolution note"
                              disabled={busyId === r.id}
                              value={notes[r.id] ?? ''}
                              onChange={(e) =>
                                setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                              }
                            />
                            <button
                              type="button"
                              className={styles.btnPrimary}
                              disabled={busyId !== null}
                              onClick={() => void handleResolve(r.id)}
                            >
                              {busyId === r.id ? 'Resolving…' : 'Resolve'}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
