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
  const description =
    product.description ??
    `Shop ${product.name} at OFFHOUR — quiet-luxury fashion crafted for everyday wear in India.`;
  const priceRupees = (product.price / 100).toFixed(0);
  return {
    title: `${product.name} — Buy at ₹${priceRupees} | OFFHOUR`,
    description,
    alternates: { canonical: `/products/${product.slug}` },
    openGraph: {
      type: 'website',
      title: `${product.name} — OFFHOUR`,
      description,
      url: `/products/${product.slug}`,
      images: product.images[0]?.url ? [{ url: product.images[0].url, alt: product.name }] : undefined,
    },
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

  const inStock = product.variants.some((v) => v.stock > 0);
  const productJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description ?? product.name,
    brand: { '@type': 'Brand', name: 'OFFHOUR' },
    sku: product.variants[0]?.sku ?? product.slug,
    ...(product.images[0]?.url ? { image: [product.images[0].url] } : {}),
    offers: {
      '@type': 'Offer',
      priceCurrency: product.currency,
      price: (product.price / 100).toFixed(2),
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      url: `/products/${product.slug}`,
    },
  };

  return (
    <main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(productJsonLd).replace(/</g, '\\u003c'),
        }}
      />
      <ProductDetailView
        product={product}
        category={category}
        relatedProducts={relatedRes.items}
        categories={categoriesRes.items}
      />
    </main>
  );
}
