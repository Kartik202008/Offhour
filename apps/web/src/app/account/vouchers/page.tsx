import type { Metadata } from 'next';
import { AccountShell } from '@/components/AccountShell/AccountShell';
import { VouchersView } from '@/components/OrdersView/VouchersView';

export const metadata: Metadata = {
  title: 'Reward Vouchers — OFFHOUR',
};

export default function AccountVouchersPage() {
  return (
    <AccountShell>
      <VouchersView />
    </AccountShell>
  );
}
