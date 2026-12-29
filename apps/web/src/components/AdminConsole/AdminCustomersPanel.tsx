'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AdminCustomerDetailResponse,
  AdminCustomerListItem,
} from '@offhour/shared';
import { getAdminCustomerById, getAdminCustomers } from '@/lib/api';
import {
  buildAdminCustomersQuery,
  formatAccountStatus,
  formatAuthProviders,
} from '@/lib/admin-customers';
import { formatMoney } from '@/lib/format';
import styles from './AdminConsole.module.css';

const PAGE_SIZE = 20;

export function AdminCustomersPanel() {
  const [items, setItems] = useState<AdminCustomerListItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [verifiedFilter, setVerifiedFilter] = useState<'' | 'true' | 'false'>('');
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selected, setSelected] = useState<AdminCustomerDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const detailRef = useRef<HTMLElement>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query = buildAdminCustomersQuery({
        page,
        pageSize: PAGE_SIZE,
        search: appliedSearch,
        verified: verifiedFilter || undefined,
      });
      const res = await getAdminCustomers(query);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load customers.');
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, verifiedFilter]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const handleSearchSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const handleOpenDetail = async (customerId: string) => {
    setDetailLoading(true);
    setError(null);
    try {
      const detail = await getAdminCustomerById(customerId);
      setSelected(detail);
      setTimeout(() => {
        detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load customer details.');
    } finally {
      setDetailLoading(false);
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

        <section className={styles.section}>
          <div className={styles.row} style={{ justifyContent: 'space-between', marginBottom: 16 }}>
            <h2 className={`display-heading ${styles.sectionTitle}`} style={{ margin: 0 }}>
              Customers ({total})
            </h2>

            <div className={styles.actionsInline}>
              <form onSubmit={handleSearchSubmit} className={styles.actionsInline}>
                <input
                  type="search"
                  className={styles.input}
                  aria-label="Search customers by name or email"
                  placeholder="Search name or email"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
                <button type="submit" className={styles.btn} disabled={loading}>
                  Search
                </button>
              </form>

              <select
                className={styles.select}
                aria-label="Filter customers by verification status"
                value={verifiedFilter}
                onChange={(e) => {
                  setPage(1);
                  setVerifiedFilter(e.target.value as '' | 'true' | 'false');
                }}
              >
                <option value="">All Statuses</option>
                <option value="true">Verified</option>
                <option value="false">Unverified</option>
              </select>

              <button
                type="button"
                className={styles.btn}
                disabled={loading}
                onClick={() => void loadList()}
              >
                {loading ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>

          {loading ? (
            <p className={styles.muted} aria-busy="true">
              Loading customer directory…
            </p>
          ) : items.length === 0 ? (
            <p className={styles.muted}>No customers match the current filter.</p>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Status</th>
                      <th>Role</th>
                      <th>Sign-In</th>
                      <th>Registered</th>
                      <th>Orders</th>
                      <th>Spent</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((c) => (
                      <tr key={c.id}>
                        <td>{c.name || '—'}</td>
                        <td>{c.email}</td>
                        <td>
                          <span className={styles.badge}>
                            {formatAccountStatus(c.emailVerified)}
                          </span>
                        </td>
                        <td>
                          <span className={styles.badge}>{c.role}</span>
                        </td>
                        <td>{formatAuthProviders(c.authProviders)}</td>
                        <td className="tabular-nums">
                          {new Date(c.createdAt).toLocaleDateString('en-IN')}
                        </td>
                        <td className="tabular-nums">{c.orderCount}</td>
                        <td className="tabular-nums">{formatMoney(c.totalSpent, 'INR')}</td>
                        <td>
                          <button
                            type="button"
                            className={styles.btn}
                            disabled={detailLoading}
                            onClick={() => void handleOpenDetail(c.id)}
                          >
                            View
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

        {selected && (
          <section ref={detailRef} className={styles.section}>
            <div className={styles.row} style={{ justifyContent: 'space-between', marginBottom: 16 }}>
              <div>
                <h2 className={`display-heading ${styles.sectionTitle}`} style={{ margin: 0 }}>
                  {selected.customer.name || selected.customer.email}
                </h2>
                <p className={styles.muted} style={{ marginTop: 4 }}>
                  {selected.customer.email} · {formatAccountStatus(selected.customer.emailVerified)} ·{' '}
                  {selected.customer.role} · {formatAuthProviders(selected.customer.authProviders)}
                </p>
              </div>
              <button type="button" className={styles.btn} onClick={() => setSelected(null)}>
                Close
              </button>
            </div>

            <div className={styles.row} style={{ gap: 24, marginBottom: 20 }}>
              <div>
                <p className={styles.label}>Orders</p>
                <p className="tabular-nums">{selected.customer.orderCount}</p>
              </div>
              <div>
                <p className={styles.label}>Confirmed Spend</p>
                <p className="tabular-nums">
                  {formatMoney(selected.customer.totalSpent, 'INR')}
                </p>
              </div>
              <div>
                <p className={styles.label}>Saved Addresses</p>
                <p className="tabular-nums">{selected.customer.addressCount}</p>
              </div>
              <div>
                <p className={styles.label}>Wishlist Items</p>
                <p className="tabular-nums">{selected.customer.wishlistCount}</p>
              </div>
              <div>
                <p className={styles.label}>Registered</p>
                <p className="tabular-nums">
                  {new Date(selected.customer.createdAt).toLocaleDateString('en-IN')}
                </p>
              </div>
            </div>

            <p className={styles.label} style={{ marginBottom: 8 }}>
              Order History ({selected.orders.length})
            </p>
            {selected.orders.length === 0 ? (
              <p className={styles.muted}>No orders placed by this customer yet.</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Order #</th>
                      <th>Date</th>
                      <th>Items</th>
                      <th>Method</th>
                      <th>Payment</th>
                      <th>Status</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.orders.map((o) => (
                      <tr key={o.id}>
                        <td className="tabular-nums">{o.orderNumber}</td>
                        <td className="tabular-nums">
                          {new Date(o.createdAt).toLocaleDateString('en-IN')}
                        </td>
                        <td className="tabular-nums">{o.itemCount}</td>
                        <td>{o.paymentMethod}</td>
                        <td>
                          <span className={styles.badge}>{o.paymentStatus}</span>
                        </td>
                        <td>
                          <span className={styles.badge}>{o.status}</span>
                        </td>
                        <td className="tabular-nums">
                          {formatMoney(o.totalAmount, o.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
