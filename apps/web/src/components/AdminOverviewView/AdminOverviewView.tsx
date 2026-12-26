'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpRight,
  FolderOpen,
  Layers,
  PackageCheck,
  PackageX,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Shirt,
  UserCheck,
  Users,
} from 'lucide-react';
import type { AdminOverviewResponse } from '@offhour/shared';
import { ApiError, getAdminOverview } from '@/lib/api';
import {
  classifyAdminAccess,
  computeSharePercent,
  formatSnapshotTimestamp,
  isCatalogEmpty,
} from '@/lib/admin-overview';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import styles from './AdminOverviewView.module.css';

export function AdminOverviewView() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading: authLoading, refreshSession } = useAuth();

  const accessState = classifyAdminAccess({
    isLoading: authLoading,
    isAuthenticated,
    user,
  });

  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [serverForbidden, setServerForbidden] = useState(false);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (accessState === 'unauthenticated') {
      router.replace('/login?next=%2Fadmin');
    }
  }, [accessState, router]);

  const fetchOverview = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setLoadingData(true);
    setLoadError(null);
    setServerForbidden(false);
    try {
      const data = await getAdminOverview();
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setOverview(null);
        await refreshSession();
        return;
      }
      if (err instanceof ApiError && err.status === 403) {
        setOverview(null);
        setServerForbidden(true);
        return;
      }
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Unable to load the admin overview right now. Please try again.'
      );
    } finally {
      inFlightRef.current = false;
      setLoadingData(false);
    }
  }, [refreshSession]);

  useEffect(() => {
    if (accessState === 'authorized') {
      void fetchOverview();
    } else {
      setOverview(null);
      setLoadError(null);
      setServerForbidden(false);
    }
  }, [accessState, fetchOverview]);

  if (accessState === 'loading' || accessState === 'unauthenticated') {
    return (
      <main className={styles.page}>
        <div className="container">
          <div className={styles.stateCard} aria-busy="true" aria-live="polite">
            <span className="eyebrow">Administrator Console</span>
            <h1 className={`display-heading ${styles.stateTitle}`}>Verifying access…</h1>
            <p className={styles.stateBody}>
              Confirming your session and administrator privileges with the server.
            </p>
          </div>
        </div>
      </main>
    );
  }

  if (accessState === 'forbidden' || serverForbidden) {
    return (
      <main className={styles.page}>
        <div className="container">
          <div className={styles.stateCard} role="alert">
            <span className="eyebrow">403 · Restricted Console</span>
            <h1 className={`display-heading ${styles.stateTitle}`}>
              Administrator access required
            </h1>
            <p className={styles.stateBody}>
              Your current account does not have administrator permissions to view catalog and
              directory analytics. Access is enforced by the server on every request.
            </p>
            <div className={styles.stateActions}>
              <Link href="/account" className={styles.primaryLink}>
                Go to Member Account
              </Link>
              <Link href="/" className={styles.secondaryLink}>
                Return to Rail
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const activeProductPct = overview
    ? computeSharePercent(overview.catalog.productsActive, overview.catalog.productsTotal)
    : null;
  const outOfStockPct = overview
    ? computeSharePercent(overview.catalog.outOfStockVariants, overview.catalog.variantsTotal)
    : null;
  const emptyCatalog = overview ? isCatalogEmpty(overview) : false;

  return (
    <main className={styles.page}>
      <div className={`container ${styles.inner}`}>
        <header className={styles.header}>
          <div className={styles.headerText}>
            <div className={styles.eyebrowRow}>
              <span className="eyebrow">OFFHOUR Operations</span>
              <span className={styles.roleBadge}>
                <ShieldCheck size={12} strokeWidth={1.5} aria-hidden="true" />
                <span>Admin</span>
              </span>
            </div>
            <h1 className={`display-heading ${styles.title}`}>Admin Overview</h1>
            <p className={styles.subtitle}>
              Live account directory and catalog inventory counts read directly from the backend
              API.
            </p>
          </div>

          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.refreshBtn}
              onClick={() => void fetchOverview()}
              disabled={loadingData}
              aria-busy={loadingData}
            >
              <RefreshCw
                size={13}
                strokeWidth={1.5}
                className={loadingData ? styles.spinning : undefined}
                aria-hidden="true"
              />
              <span>{loadingData ? 'Refreshing…' : 'Refresh'}</span>
            </button>
            {overview && (
              <span className={`${styles.timestamp} tabular-nums`} aria-live="polite">
                Updated {formatSnapshotTimestamp(overview.generatedAt)}
              </span>
            )}
          </div>
        </header>

        {loadError && (
          <div className={styles.alertError} role="alert">
            <span>{loadError}</span>
            <button
              type="button"
              className={styles.secondaryLink}
              onClick={() => void fetchOverview()}
              disabled={loadingData}
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading skeleton on initial fetch */}
        {loadingData && !overview ? (
          <div aria-busy="true" aria-label="Loading admin overview metrics" className={styles.inner}>
            <div className={styles.grid3}>
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={`u-${idx}`} className={styles.skeletonCard} />
              ))}
            </div>
            <div className={styles.grid3}>
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={`c-${idx}`} className={styles.skeletonCard} />
              ))}
            </div>
            <div className={styles.skeletonTable} />
          </div>
        ) : !overview && !loadError ? (
          <div className={styles.stateCard} role="status">
            <span className="eyebrow">No Snapshot</span>
            <h2 className={`display-heading ${styles.stateTitle}`}>Overview unavailable</h2>
            <p className={styles.stateBody}>
              No overview snapshot has been loaded yet. Use refresh to request live metrics.
            </p>
            <button
              type="button"
              className={styles.primaryLink}
              onClick={() => void fetchOverview()}
            >
              Load Overview
            </button>
          </div>
        ) : !overview ? null : (
          <>
            {/* Directory Metrics */}
            <section className={styles.section} aria-labelledby="admin-users-heading">
              <div className={styles.sectionHead}>
                <h2 id="admin-users-heading" className={`display-heading ${styles.sectionTitle}`}>
                  Account Directory
                </h2>
                <span className={styles.sectionHint}>GET /api/v1/admin/overview · users</span>
              </div>

              <div className={styles.grid3}>
                <article className={`${styles.metricCard} ${styles.metricCardPrimary}`}>
                  <div className={styles.metricCardHead}>
                    <span className="eyebrow">Total Accounts</span>
                    <Users size={15} strokeWidth={1.35} aria-hidden="true" />
                  </div>
                  <p className={`${styles.metricValue} tabular-nums`}>{overview.users.total}</p>
                  <p className={styles.metricCaption}>All registered user records</p>
                </article>

                <article className={styles.metricCard}>
                  <div className={styles.metricCardHead}>
                    <span className="eyebrow">Customers</span>
                    <UserCheck size={15} strokeWidth={1.35} aria-hidden="true" />
                  </div>
                  <p className={`${styles.metricValue} tabular-nums`}>
                    {overview.users.customers}
                  </p>
                  <p className={styles.metricCaption}>Members with CUSTOMER role</p>
                </article>

                <article className={styles.metricCard}>
                  <div className={styles.metricCardHead}>
                    <span className="eyebrow">Administrators</span>
                    <ShieldAlert size={15} strokeWidth={1.35} aria-hidden="true" />
                  </div>
                  <p className={`${styles.metricValue} tabular-nums`}>{overview.users.admins}</p>
                  <p className={styles.metricCaption}>Members with ADMIN role</p>
                </article>
              </div>
            </section>

            {/* Catalog Inventory Metrics */}
            <section className={styles.section} aria-labelledby="admin-catalog-heading">
              <div className={styles.sectionHead}>
                <h2
                  id="admin-catalog-heading"
                  className={`display-heading ${styles.sectionTitle}`}
                >
                  Catalog &amp; Inventory
                </h2>
                <span className={styles.sectionHint}>GET /api/v1/admin/overview · catalog</span>
              </div>

              {emptyCatalog && (
                <div className={styles.emptyNotice} role="status">
                  <span className="eyebrow">Empty Catalog</span>
                  <p className={styles.emptyNoticeTitle}>No catalog records yet</p>
                  <p className={styles.emptyNoticeBody}>
                    Categories, products, and variants currently report zero entries in the
                    database.
                  </p>
                </div>
              )}

              <div className={styles.grid3}>
                <article className={styles.metricCard}>
                  <div className={styles.metricCardHead}>
                    <span className="eyebrow">Categories</span>
                    <FolderOpen size={15} strokeWidth={1.35} aria-hidden="true" />
                  </div>
                  <p className={`${styles.metricValue} tabular-nums`}>
                    {overview.catalog.categories}
                  </p>
                  <p className={styles.metricCaption}>Defined storefront collections</p>
                </article>

                <article className={`${styles.metricCard} ${styles.metricCardPrimary}`}>
                  <div className={styles.metricCardHead}>
                    <span className="eyebrow">Total Products</span>
                    <Shirt size={15} strokeWidth={1.35} aria-hidden="true" />
                  </div>
                  <p className={`${styles.metricValue} tabular-nums`}>
                    {overview.catalog.productsTotal}
                  </p>
                  <p className={styles.metricCaption}>Active and inactive garments</p>
                </article>

                <article className={styles.metricCard}>
                  <div className={styles.metricCardHead}>
                    <span className="eyebrow">Active Products</span>
                    <PackageCheck size={15} strokeWidth={1.35} aria-hidden="true" />
                  </div>
                  <p
                    className={`${styles.metricValue} ${
                      overview.catalog.productsActive > 0 ? styles.metricValueGood : ''
                    } tabular-nums`}
                  >
                    {overview.catalog.productsActive}
                  </p>
                  <p className={styles.metricCaption}>
                    {activeProductPct !== null
                      ? `${activeProductPct}% of catalog live`
                      : 'No products in catalog'}
                  </p>
                </article>

                <article className={styles.metricCard}>
                  <div className={styles.metricCardHead}>
                    <span className="eyebrow">Inactive Products</span>
                    <PackageX size={15} strokeWidth={1.35} aria-hidden="true" />
                  </div>
                  <p className={`${styles.metricValue} tabular-nums`}>
                    {overview.catalog.productsInactive}
                  </p>
                  <p className={styles.metricCaption}>Hidden from storefront queries</p>
                </article>

                <article className={styles.metricCard}>
                  <div className={styles.metricCardHead}>
                    <span className="eyebrow">Total Variants</span>
                    <Layers size={15} strokeWidth={1.35} aria-hidden="true" />
                  </div>
                  <p className={`${styles.metricValue} tabular-nums`}>
                    {overview.catalog.variantsTotal}
                  </p>
                  <p className={styles.metricCaption}>Individual SKU / size / color rows</p>
                </article>

                <article
                  className={`${styles.metricCard} ${
                    overview.catalog.outOfStockVariants > 0 ? styles.metricCardWarn : ''
                  }`}
                >
                  <div className={styles.metricCardHead}>
                    <span className="eyebrow">Out-of-Stock Variants</span>
                    <AlertTriangle size={15} strokeWidth={1.35} aria-hidden="true" />
                  </div>
                  <p
                    className={`${styles.metricValue} ${
                      overview.catalog.outOfStockVariants > 0
                        ? styles.metricValueWarn
                        : styles.metricValueGood
                    } tabular-nums`}
                  >
                    {overview.catalog.outOfStockVariants}
                  </p>
                  <p className={styles.metricCaption}>
                    {outOfStockPct !== null
                      ? `${outOfStockPct}% of variants at zero stock`
                      : 'No variants in catalog'}
                  </p>
                </article>
              </div>
            </section>

            {/* Structured Breakdown Table */}
            <section className={styles.section} aria-labelledby="admin-breakdown-heading">
              <div className={styles.sectionHead}>
                <h2
                  id="admin-breakdown-heading"
                  className={`display-heading ${styles.sectionTitle}`}
                >
                  Health Summary
                </h2>
                <span className={styles.sectionHint}>Derived strictly from API counts</span>
              </div>

              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">Metric</th>
                      <th scope="col">Status</th>
                      <th scope="col">Notes</th>
                      <th scope="col" className={styles.rightHead}>
                        Value
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td data-label="Metric">Active Catalog Ratio</td>
                      <td data-label="Status">
                        <span
                          className={`${styles.statusPill} ${
                            overview.catalog.productsActive > 0
                              ? styles.statusPillGood
                              : styles.statusPillWarn
                          }`}
                        >
                          {overview.catalog.productsActive > 0 ? 'Live' : 'Empty'}
                        </span>
                      </td>
                      <td data-label="Notes" className={styles.noteCell}>
                        {overview.catalog.productsActive} of {overview.catalog.productsTotal}{' '}
                        products active
                      </td>
                      <td data-label="Value" className={`${styles.numCell} tabular-nums`}>
                        {activeProductPct !== null ? `${activeProductPct}%` : '—'}
                      </td>
                    </tr>
                    <tr>
                      <td data-label="Metric">Out-of-Stock SKU Ratio</td>
                      <td data-label="Status">
                        <span
                          className={`${styles.statusPill} ${
                            overview.catalog.outOfStockVariants > 0
                              ? styles.statusPillWarn
                              : styles.statusPillGood
                          }`}
                        >
                          {overview.catalog.outOfStockVariants > 0 ? 'Attention' : 'Stocked'}
                        </span>
                      </td>
                      <td data-label="Notes" className={styles.noteCell}>
                        {overview.catalog.outOfStockVariants} of {overview.catalog.variantsTotal}{' '}
                        variants at stock ≤ 0
                      </td>
                      <td data-label="Value" className={`${styles.numCell} tabular-nums`}>
                        {outOfStockPct !== null ? `${outOfStockPct}%` : '—'}
                      </td>
                    </tr>
                    <tr>
                      <td data-label="Metric">Directory Composition</td>
                      <td data-label="Status">
                        <span className={`${styles.statusPill} ${styles.statusPillGood}`}>
                          Active
                        </span>
                      </td>
                      <td data-label="Notes" className={styles.noteCell}>
                        {overview.users.customers}{' '}
                        {overview.users.customers === 1 ? 'customer' : 'customers'} ·{' '}
                        {overview.users.admins}{' '}
                        {overview.users.admins === 1 ? 'administrator' : 'administrators'}
                      </td>
                      <td data-label="Value" className={`${styles.numCell} tabular-nums`}>
                        {overview.users.total}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            {/* Operations Scope Note & Navigation */}
            <div className={styles.footerGrid}>
              <div className={styles.scopeNote}>
                <span className="eyebrow">Operations Summary</span>
                <p className={styles.scopeBody}>
                  {overview.orders
                    ? `Orders: ${overview.orders.total} total (${overview.orders.byStatus.PAYMENT_CONFIRMED} confirmed, ${overview.orders.byStatus.FULFILLED} fulfilled, ${overview.orders.byStatus.CANCELLED} cancelled). `
                    : ''}
                  {overview.reconciliations
                    ? `Reconciliations: ${overview.reconciliations.open} open, ${overview.reconciliations.resolved} resolved. `
                    : ''}
                  {overview.refunds
                    ? `Confirmed Refunds: ${overview.refunds.confirmedCount} (₹${(overview.refunds.confirmedTotalPaise / 100).toLocaleString('en-IN')}).`
                    : ''}
                </p>
              </div>

              <div className={styles.quickLinks}>
                <span className="eyebrow">Quick Navigation</span>
                <Link href="/collection" className={styles.quickLinkRow}>
                  <span>Inspect Storefront Collection</span>
                  <ArrowUpRight size={14} strokeWidth={1.35} aria-hidden="true" />
                </Link>
                <Link href="/account" className={styles.quickLinkRow}>
                  <span>Member Profile</span>
                  <ArrowUpRight size={14} strokeWidth={1.35} aria-hidden="true" />
                </Link>
                <Link href="/" className={styles.quickLinkRow}>
                  <span>Garment Rail</span>
                  <ArrowUpRight size={14} strokeWidth={1.35} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
