import { Suspense } from 'react';
import { AccountShell } from '@/components/AccountShell/AccountShell';
import { AccountProfileView } from '@/components/AccountProfileView/AccountProfileView';

export const metadata = {
  title: 'Account — OFFHOUR',
  description: 'Manage your OFFHOUR member profile, saved addresses, and wishlist.',
};

export default function AccountPage() {
  return (
    <AccountShell>
      <Suspense fallback={null}>
        <AccountProfileView />
      </Suspense>
    </AccountShell>
  );
}
