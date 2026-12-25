'use client';

import dynamic from 'next/dynamic';
import type { Category, ProductDetail } from '@offhour/shared';
import { GarmentRailFallback } from './GarmentRailFallback';

interface GarmentRailLoaderProps {
  products: ProductDetail[];
  categories: Category[];
  apiReachable: boolean;
  errorMessage: string | null;
}

const GarmentRailExperience = dynamic(
  () =>
    import('./GarmentRailExperience').then((mod) => ({
      default: mod.GarmentRailExperience,
    })),
  {
    ssr: false,
    loading: () => <GarmentRailFallback loading />,
  }
);

export function GarmentRailLoader({
  products,
  categories,
  apiReachable,
  errorMessage,
}: GarmentRailLoaderProps) {
  if (!apiReachable || products.length === 0) {
    return (
      <GarmentRailFallback
        loading={false}
        errorMessage={
          errorMessage ??
          'Catalog items are currently unavailable. Ensure the local API is running on localhost:4000.'
        }
      />
    );
  }

  return <GarmentRailExperience products={products} categories={categories} />;
}
