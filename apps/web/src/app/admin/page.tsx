import type { Metadata } from 'next';
import { AdminOverviewView } from '@/components/AdminOverviewView/AdminOverviewView';

export const metadata: Metadata = {
  title: 'Admin Overview — OFFHOUR',
  description: 'Restricted OFFHOUR administrator overview of live accounts and catalog inventory.',
};

export default function AdminPage() {
  return <AdminOverviewView />;
}
