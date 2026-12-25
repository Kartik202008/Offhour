import { notFound } from 'next/navigation';
import { getCategories, getProductBySlug, getRelatedProducts } from '@/lib/api';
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
  const [product, categoriesRes, relatedRes] = await Promise.all([
    getProductBySlug(slug),
    getCategories().catch(() => ({ items: [] })),
    getRelatedProducts(slug, 3).catch(() => ({ items: [] })),
  ]);

  if (!product) {
    notFound();
  }

  const category =
    product.category ?? categoriesRes.items.find((c) => c.id === product.categoryId);

  return (
    <main>
      <ProductDetailView
        product={product}
        category={category}
        relatedProducts={relatedRes.items}
        categories={categoriesRes.items}
      />
    </main>
  );
}
