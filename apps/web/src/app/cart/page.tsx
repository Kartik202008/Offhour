import type { Metadata } from 'next';
import { CartView } from '@/components/CartView/CartView';

export const metadata: Metadata = {
  title: 'Shopping Bag — OFFHOUR',
};

export default function CartPage() {
  return <CartView />;
}
