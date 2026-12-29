'use client';

import { useState } from 'react';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { AdminOverviewView } from '@/components/AdminOverviewView/AdminOverviewView';
import { AdminOrdersPanel } from '@/components/AdminConsole/AdminOrdersPanel';
import { AdminCatalogPanel } from '@/components/AdminConsole/AdminCatalogPanel';
import { AdminCustomersPanel } from '@/components/AdminConsole/AdminCustomersPanel';
import { AdminInboxPanel } from '@/components/AdminConsole/AdminInboxPanel';
import { AdminNewsletterPanel } from '@/components/AdminConsole/AdminNewsletterPanel';
import { AdminReconciliationsPanel } from '@/components/AdminConsole/AdminReconciliationsPanel';
import styles from './AdminConsole.module.css';

type AdminTab =
  | 'overview'
  | 'orders'
  | 'catalog'
  | 'customers'
  | 'inbox'
  | 'newsletter'
  | 'reconciliations';

export function AdminConsole() {
  const { user, isAuthenticated } = useAuth();
  const [tab, setTab] = useState<AdminTab>('overview');

  // Fail closed: require server-computed owner-only admin authorization
  if (!isAuthenticated || user?.isAdminAuthorized !== true) {
    return <AdminOverviewView />;
  }

  return (
    <div>
      <div className={styles.tabsWrap}>
        <div className="container">
          <div className={styles.tabBar} role="tablist" aria-label="Admin console sections">
            {(
              [
                ['overview', 'Overview'],
                ['orders', 'Orders & Fulfillment'],
                ['catalog', 'Catalog & Inventory'],
                ['customers', 'Customers'],
                ['inbox', 'Inbox & Emails'],
                ['newsletter', 'Newsletter'],
                ['reconciliations', 'Reconciliations'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`${styles.tabBtn} ${tab === key ? styles.tabActive : ''}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {tab === 'overview' && (
        <div className={styles.overrideOverview}>
          <AdminOverviewView />
        </div>
      )}
      {tab === 'orders' && <AdminOrdersPanel />}
      {tab === 'catalog' && <AdminCatalogPanel />}
      {tab === 'customers' && <AdminCustomersPanel />}
      {tab === 'inbox' && <AdminInboxPanel />}
      {tab === 'newsletter' && <AdminNewsletterPanel />}
      {tab === 'reconciliations' && <AdminReconciliationsPanel />}
    </div>
  );
}
