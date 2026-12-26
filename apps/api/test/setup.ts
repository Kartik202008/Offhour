import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://apple@localhost:5432/offhour_test';
process.env.BETTER_AUTH_SECRET =
  process.env.BETTER_AUTH_SECRET ?? 'test-only-better-auth-secret-32-chars-minimum!';
process.env.BETTER_AUTH_URL = process.env.BETTER_AUTH_URL ?? 'http://localhost:4000';
process.env.WEB_URL = process.env.WEB_URL ?? 'http://localhost:3000';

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
  await prisma.wishlistItem.deleteMany();
  await prisma.address.deleteMany();
  await prisma.session.deleteMany();
  await prisma.account.deleteMany();
  await prisma.verification.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.inventoryReservation.deleteMany();
  await prisma.paymentReconciliation.deleteMany();
  await prisma.orderEvent.deleteMany();
  await prisma.webhookEvent.deleteMany();
  await prisma.refund.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.order.deleteMany();
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany();
  await prisma.voucher.deleteMany();
  await prisma.user.deleteMany();
  await prisma.notificationOutbox.deleteMany();
  await prisma.inventoryAdjustment.deleteMany();
  await prisma.productImage.deleteMany();
  await prisma.productVariant.deleteMany();
  await prisma.product.deleteMany();
  await prisma.category.deleteMany();
}
