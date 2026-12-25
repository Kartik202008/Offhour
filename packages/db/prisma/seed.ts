import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const PLACEHOLDER_IMAGE = 'https://images.unsplash.com/photo-1523381210434-271e8be1f52b?w=800&q=80';

async function main() {
  // Categories
  const mens = await prisma.category.upsert({
    where: { slug: 'mens' },
    update: {},
    create: { slug: 'mens', name: "Men's Clothing" },
  });
  const womens = await prisma.category.upsert({
    where: { slug: 'womens' },
    update: {},
    create: { slug: 'womens', name: "Women's Clothing" },
  });
  const shoes = await prisma.category.upsert({
    where: { slug: 'shoes' },
    update: {},
    create: { slug: 'shoes', name: 'Shoes' },
  });
  const accessories = await prisma.category.upsert({
    where: { slug: 'accessories' },
    update: {},
    create: { slug: 'accessories', name: 'Accessories' },
  });

  // Products (placeholder catalog)
  const products = [
    {
      slug: 'classic-white-oxford-shirt',
      name: 'Classic White Oxford Shirt',
      description: 'A crisp, premium cotton oxford shirt for everyday wear.',
      price: 4500, // ₹45.00
      categoryId: mens.id,
      variants: [
        { sku: 'OXF-WHT-S', size: 'S', color: 'White', stock: 20, priceAdj: 0 },
        { sku: 'OXF-WHT-M', size: 'M', color: 'White', stock: 30, priceAdj: 0 },
        { sku: 'OXF-WHT-L', size: 'L', color: 'White', stock: 15, priceAdj: 0 },
      ],
      images: [{ url: PLACEHOLDER_IMAGE, alt: 'White oxford shirt', position: 1 }],
    },
    {
      slug: 'navy-chino-trousers',
      name: 'Navy Chino Trousers',
      description: 'Tailored navy chino trousers with a clean finish.',
      price: 5500, // ₹55.00
      categoryId: mens.id,
      variants: [
        { sku: 'CHN-NAVY-30', size: '30', color: 'Navy', stock: 12, priceAdj: 0 },
        { sku: 'CHN-NAVY-32', size: '32', color: 'Navy', stock: 18, priceAdj: 0 },
        { sku: 'CHN-NAVY-34', size: '34', color: 'Navy', stock: 10, priceAdj: 0 },
      ],
      images: [{ url: PLACEHOLDER_IMAGE, alt: 'Navy chino trousers', position: 1 }],
    },
    {
      slug: 'black-leather-loafers',
      name: 'Black Leather Loafers',
      description: 'Handcrafted black leather loafers for formal occasions.',
      price: 8900, // ₹89.00
      categoryId: shoes.id,
      variants: [
        { sku: 'LOAF-BLK-7', size: '7', color: 'Black', stock: 8, priceAdj: 0 },
        { sku: 'LOAF-BLK-8', size: '8', color: 'Black', stock: 10, priceAdj: 0 },
        { sku: 'LOAF-BLK-9', size: '9', color: 'Black', stock: 6, priceAdj: 0 },
      ],
      images: [{ url: PLACEHOLDER_IMAGE, alt: 'Black leather loafers', position: 1 }],
    },
    {
      slug: 'silk-scarf-ivory',
      name: 'Ivory Silk Scarf',
      description: 'Lightweight ivory silk scarf with a subtle border.',
      price: 3200, // ₹32.00
      categoryId: accessories.id,
      variants: [
        { sku: 'SCARF-IVORY-OS', size: 'OS', color: 'Ivory', stock: 25, priceAdj: 0 },
      ],
      images: [{ url: PLACEHOLDER_IMAGE, alt: 'Ivory silk scarf', position: 1 }],
    },
    {
      slug: 'floral-summer-dress',
      name: 'Floral Summer Dress',
      description: 'Breathable floral print summer dress.',
      price: 6200, // ₹62.00
      categoryId: womens.id,
      variants: [
        { sku: 'DRESS-FLORAL-S', size: 'S', color: 'Floral', stock: 14, priceAdj: 0 },
        { sku: 'DRESS-FLORAL-M', size: 'M', color: 'Floral', stock: 20, priceAdj: 0 },
        { sku: 'DRESS-FLORAL-L', size: 'L', color: 'Floral', stock: 9, priceAdj: 0 },
      ],
      images: [{ url: PLACEHOLDER_IMAGE, alt: 'Floral summer dress', position: 1 }],
    },
  ];

  for (const p of products) {
    await prisma.product.create({
      data: {
        slug: p.slug,
        name: p.name,
        description: p.description,
        price: p.price,
        currency: 'INR',
        categoryId: p.categoryId,
        isActive: true,
        variants: {
          create: p.variants,
        },
        images: {
          create: p.images,
        },
      },
      include: {
        variants: true,
        images: true,
      },
    });
  }

  // Admin user (placeholder; password set via auth in Phase 2)
  await prisma.user.upsert({
    where: { email: 'admin@offhour.local' },
    update: {},
    create: {
      email: 'admin@offhour.local',
      passwordHash: '$2b$10$PLACEHOLDER_DO_NOT_USE',
      name: 'Admin',
      role: 'ADMIN',
    },
  });

  console.log('Seed complete.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
