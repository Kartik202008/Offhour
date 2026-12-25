import { AccountShell } from '@/components/AccountShell/AccountShell';
import { AddressBookView } from '@/components/AddressBookView/AddressBookView';

export const metadata = {
  title: 'Saved Addresses — OFFHOUR',
  description: 'Manage your saved shipping addresses for your OFFHOUR account.',
};

export default function AccountAddressesPage() {
  return (
    <AccountShell>
      <AddressBookView />
    </AccountShell>
  );
}
