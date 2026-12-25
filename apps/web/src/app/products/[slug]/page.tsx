import { notFound } from 'next/navigation';
import { getHydratedCatalog, getProductBySlug } from '@/lib/api';
import { ProductDetailView } from '@/components/ProductDetailView/ProductDetailView';

export const dynamic = 'force-dynamic';

interface ProductPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: ProductPageProps) {
  const { slug } = await params;
  const product = await getProductBySlug(slug);
  if (!product) {
    return { title: 'Piece Not Found — OFFHOUR' };
  }
  return {
    title: `${product.name} — OFFHOUR`,
    description: product.description ?? 'OFFHOUR quiet-luxury garment archive piece.',
  };
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { slug } = await params;
  const [product, catalog] = await Promise.all([
    getProductBySlug(slug),
    getHydratedCatalog(),
  ]);

  if (!product) {
    notFound();
  }

  const category = catalog.categories.find((c) => c.id === product.categoryId);
  const relatedProducts = catalog.products
    .filter((p) => p.slug !== product.slug)
    .slice(0, 3);

  return (
    <main>
      <ProductDetailView
        product={product}
        category={category}
        relatedProducts={relatedProducts}
        categories={catalog.categories}
      />
    </main>
  );
}
