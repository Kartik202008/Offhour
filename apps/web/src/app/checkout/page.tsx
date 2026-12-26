import type { Metadata } from 'next';
import { CheckoutView } from '@/components/CheckoutView/CheckoutView';

export const metadata: Metadata = {
  title: 'Checkout — OFFHOUR',
};

export default function CheckoutPage() {
  return <CheckoutView />;
}
