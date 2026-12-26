import type { Metadata } from 'next';
import { AccountShell } from '@/components/AccountShell/AccountShell';
import { OrdersListView } from '@/components/OrdersView/OrdersListView';

export const metadata: Metadata = {
  title: 'Orders — OFFHOUR',
};

export default function AccountOrdersPage() {
  return (
    <AccountShell>
      <OrdersListView />
    </AccountShell>
  );
}
