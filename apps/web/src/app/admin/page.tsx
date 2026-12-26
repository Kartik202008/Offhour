import type { Metadata } from 'next';
import { AdminConsole } from '@/components/AdminConsole/AdminConsole';

export const metadata: Metadata = {
  title: 'Admin Console — OFFHOUR',
  description: 'OFFHOUR operations console for catalog, inventory, orders, refunds, and reconciliations.',
};

export default function AdminPage() {
  return <AdminConsole />;
}
