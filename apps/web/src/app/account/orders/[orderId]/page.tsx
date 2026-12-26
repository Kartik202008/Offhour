import type { Metadata } from 'next';
import { AccountShell } from '@/components/AccountShell/AccountShell';
import { OrderDetailView } from '@/components/OrdersView/OrderDetailView';

export const metadata: Metadata = {
  title: 'Order Detail — OFFHOUR',
};

export default async function AccountOrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  return (
    <AccountShell>
      <OrderDetailView orderId={orderId} />
    </AccountShell>
  );
}
