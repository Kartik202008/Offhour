import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://apple@localhost:5432/offhour_test';

export const prisma = new PrismaClient();

export async function seedTestDb() {
  await cleanupTestDb();
  const mens = await prisma.category.create({
    data: { slug: 'mens', name: "Men's Clothing" },
  });
  await prisma.product.create({
    data: {
      slug: 'test-oxford-shirt',
      name: 'Test Oxford Shirt',
      description: null,
      price: 4500,
      currency: 'INR',
      categoryId: mens.id,
      isActive: true,
      variants: {
        create: [{ sku: 'TEST-OXF-S', size: 'S', color: 'White', stock: 5 }],
      },
      images: {
        create: [{ url: 'https://example.com/img.jpg', alt: 'test', position: 1 }],
      },
    },
  });
  await prisma.product.create({
    data: {
      slug: 'inactive-product',
      name: 'Inactive Product',
      description: null,
      price: 1000,
      currency: 'INR',
      categoryId: mens.id,
      isActive: false,
    },
  });
}

export async function cleanupTestDb() {
  await prisma.productImage.deleteMany();
  await prisma.productVariant.deleteMany();
  await prisma.product.deleteMany();
  await prisma.category.deleteMany();
}
