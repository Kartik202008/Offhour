import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { getEnv, resetEnvCache } from '../src/lib/env.js';
import { HttpRazorpayClient, RazorpayApiError } from '../src/lib/razorpay.js';
import { FakeRazorpayClient } from './helpers/fake-razorpay.js';
import { prisma, cleanupTestDb } from './setup.js';

describe('Phase 3A.4.1 — Razorpay TEST MODE env guard, client & DB constraints', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    resetEnvCache();
    process.env.DATABASE_URL = savedEnv.DATABASE_URL ?? 'postgresql://apple@localhost:5432/offhour_test';
    delete process.env.RAZORPAY_MODE;
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    resetEnvCache();
  });

  describe('Environment guard', () => {
    it.each(['development', 'test', 'production'])(
      'strictly rejects rzp_live_ key in %s environment',
      (nodeEnv) => {
        process.env.NODE_ENV = nodeEnv;
        process.env.BETTER_AUTH_SECRET = 'a'.repeat(40);
        process.env.RAZORPAY_KEY_ID = 'rzp_live_forbidden123';
        expect(() => getEnv()).toThrow(/rzp_live_/i);
      }
    );

    it('rejects non-rzp_test_ key prefixes', () => {
      process.env.RAZORPAY_KEY_ID = 'invalid_key_123';
      expect(() => getEnv()).toThrow(/rzp_test_/i);
    });

    it('accepts valid rzp_test_ configuration and defaults mode to test', () => {
      process.env.RAZORPAY_KEY_ID = 'rzp_test_valid123';
      process.env.RAZORPAY_KEY_SECRET = 'test_secret';
      process.env.RAZORPAY_WEBHOOK_SECRET = 'wh_secret';
      const env = getEnv();
      expect(env.RAZORPAY_MODE).toBe('test');
      expect(env.RAZORPAY_KEY_ID).toBe('rzp_test_valid123');
    });
  });

  describe('RazorpayClient & FakeRazorpayClient', () => {
    it('HttpRazorpayClient rejects rzp_live_ key on construction', () => {
      expect(
        () =>
          new HttpRazorpayClient({
            keyId: 'rzp_live_blocked',
            keySecret: 'secret',
          })
      ).toThrow(/rzp_live_/i);
    });

    it('FakeRazorpayClient creates deterministic orders, refunds, and verifies separate HMAC secrets', async () => {
      const fake = new FakeRazorpayClient({
        keySecret: 'checkout_secret',
        webhookSecret: 'webhook_secret',
      });

      const order = await fake.createOrder({
        amount: 4500,
        currency: 'INR',
        receipt: 'OH-20261226-000001',
      });
      expect(order.id).toBe('order_fake_000001');
      expect(order.amount).toBe(4500);

      // Checkout signature must use keySecret, NOT webhookSecret
      const checkoutSig = fake.signCheckoutPayload(order.id, 'pay_fake_001');
      expect(
        fake.verifyCheckoutSignature({
          razorpayOrderId: order.id,
          razorpayPaymentId: 'pay_fake_001',
          signature: checkoutSig,
        })
      ).toBe(true);
      expect(
        fake.verifyCheckoutSignature({
          razorpayOrderId: order.id,
          razorpayPaymentId: 'pay_fake_001',
          signature: 'tampered',
        })
      ).toBe(false);

      // Webhook signature must use webhookSecret
      const rawBody = Buffer.from(JSON.stringify({ event: 'payment.captured' }));
      const webhookSig = fake.signWebhookPayload(rawBody);
      expect(fake.verifyWebhookSignature(rawBody, webhookSig)).toBe(true);
      expect(fake.verifyWebhookSignature(rawBody, checkoutSig)).toBe(false);

      // Refund defaults to pending (never auto-success without confirmation)
      const refund = await fake.createRefund({
        paymentId: 'pay_fake_001',
        amount: 4500,
        notes: { offhour_refund_id: 'rf-1' },
      });
      expect(refund.id).toBe('rfnd_fake_000001');
      expect(refund.status).toBe('pending');
      expect((await fake.fetchRefundsForPayment('pay_fake_001')).length).toBe(1);

      // Simulated timeout error
      fake.nextRefundError = new RazorpayApiError('timeout', 0, true);
      await expect(
        fake.createRefund({ paymentId: 'pay_fake_001', amount: 100 })
      ).rejects.toMatchObject({ isTimeout: true });
    });
  });

  describe('PostgreSQL Phase 3A.4.1 constraints (offhour_test)', () => {
    let userId = '';
    let orderId = '';
    let variantId = '';

    beforeAll(async () => {
      await cleanupTestDb();
      const user = await prisma.user.create({
        data: { email: 'phase3a41@offhour.test', name: 'Constraint Test' },
      });
      userId = user.id;

      const cat = await prisma.category.create({
        data: { slug: 'cat-3a41', name: 'Cat 3A41' },
      });
      const product = await prisma.product.create({
        data: {
          slug: 'prod-3a41',
          name: 'Prod 3A41',
          price: 5000,
          currency: 'INR',
          categoryId: cat.id,
        },
      });
      const variant = await prisma.productVariant.create({
        data: {
          sku: 'SKU-3A41',
          size: 'M',
          color: 'Black',
          stock: 5,
          productId: product.id,
        },
      });
      variantId = variant.id;

      const order = await prisma.order.create({
        data: {
          userId,
          orderNumber: 'OH-20261226-340001',
          totalAmount: 5000,
          currency: 'INR',
          addressSnapshot: { line1: '1 Test St' },
        },
      });
      orderId = order.id;
    });

    afterAll(async () => {
      await cleanupTestDb();
      await prisma.$disconnect();
    });

    it('allows multiple PENDING/FAILED attempts per order, blocks second SUCCESS payment', async () => {
      await prisma.payment.create({
        data: {
          orderId,
          providerOrderId: 'order_attempt_1',
          amount: 5000,
          status: 'FAILED',
        },
      });
      await prisma.payment.create({
        data: {
          orderId,
          providerOrderId: 'order_attempt_2',
          amount: 5000,
          status: 'PENDING',
        },
      });
      await prisma.payment.create({
        data: {
          orderId,
          providerOrderId: 'order_attempt_3',
          amount: 5000,
          status: 'SUCCESS',
        },
      });

      await expect(
        prisma.payment.create({
          data: {
            orderId,
            providerOrderId: 'order_attempt_4',
            amount: 5000,
            status: 'SUCCESS',
          },
        })
      ).rejects.toThrow();
    });

    it('enforces CHECK constraints on stock, order total, payment amount, and refund amount', async () => {
      await expect(
        prisma.productVariant.update({
          where: { id: variantId },
          data: { stock: -1 },
        })
      ).rejects.toThrow();

      await expect(
        prisma.order.create({
          data: {
            userId,
            orderNumber: 'OH-20261226-340002',
            totalAmount: -100,
            currency: 'INR',
            addressSnapshot: { line1: '1 Test St' },
          },
        })
      ).rejects.toThrow();

      await expect(
        prisma.payment.create({
          data: {
            orderId,
            providerOrderId: 'order_zero_amt',
            amount: 0,
            status: 'PENDING',
          },
        })
      ).rejects.toThrow();

      const successPayment = await prisma.payment.findFirstOrThrow({
        where: { orderId, status: 'SUCCESS' },
      });
      await expect(
        prisma.refund.create({
          data: {
            paymentId: successPayment.id,
            idempotencyKey: 'rf-zero',
            requestFingerprint: 'fp-zero',
            amount: 0,
            status: 'PENDING',
          },
        })
      ).rejects.toThrow();
    });
  });
});
