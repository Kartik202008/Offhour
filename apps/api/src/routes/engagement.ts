import { FastifyPluginAsync } from 'fastify';
import {
  CreateContactMessageSchema,
  CreateProductReviewSchema,
  NewsletterSubscribeSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { isOwnerAdminAuthorized, requireAuth } from '../lib/guards.js';

export const engagementRoutes: FastifyPluginAsync = async (app) => {
  // Public: list reviews for a product
  app.get<{ Params: { slug: string } }>('/products/:slug/reviews', async (request, reply) => {
    const product = await db.product.findUnique({
      where: { slug: request.params.slug },
      select: { id: true, isActive: true },
    });

    if (!product || !product.isActive) {
      return reply.status(404).send({
        error: { code: 'NOT_FOUND', message: 'Product not found' },
        requestId: request.id,
      });
    }

    const reviews = await db.productReview.findMany({
      where: { productId: product.id },
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: { name: true },
        },
      },
    });

    const distribution: Record<string, number> = {
      '1': 0,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
    };

    let sum = 0;
    for (const r of reviews) {
      sum += r.rating;
      const key = String(r.rating);
      distribution[key] = (distribution[key] ?? 0) + 1;
    }

    const totalReviews = reviews.length;
    const averageRating = totalReviews > 0 ? Math.round((sum / totalReviews) * 10) / 10 : 0;

    return reply.send({
      items: reviews.map((r) => ({
        id: r.id,
        productId: r.productId,
        userId: r.userId,
        authorName: r.user?.name?.trim() || 'OFFHOUR Client',
        rating: r.rating,
        title: r.title,
        comment: r.comment,
        isVerifiedPurchase: r.isVerifiedPurchase,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      summary: {
        totalReviews,
        averageRating,
        distribution,
      },
    });
  });

  // Authenticated: create or update user's review for a product
  app.post<{ Params: { slug: string } }>(
    '/products/:slug/reviews',
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = CreateProductReviewSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid review submission',
            details: { issues: parsed.error.flatten() },
          },
          requestId: request.id,
        });
      }

      const user = request.authUser!;
      const product = await db.product.findUnique({
        where: { slug: request.params.slug },
        select: { id: true, isActive: true },
      });

      if (!product || !product.isActive) {
        return reply.status(404).send({
          error: { code: 'NOT_FOUND', message: 'Product not found' },
          requestId: request.id,
        });
      }

      const verifiedOrder = await db.orderItem.findFirst({
        where: {
          productId: product.id,
          order: {
            userId: user.id,
            status: { notIn: ['CANCELLED', 'RAZORPAY_FAILED'] },
          },
        },
        select: { id: true },
      });

      const isVerifiedPurchase = Boolean(verifiedOrder);

      const review = await db.productReview.upsert({
        where: {
          userId_productId: {
            userId: user.id,
            productId: product.id,
          },
        },
        create: {
          productId: product.id,
          userId: user.id,
          rating: parsed.data.rating,
          title: parsed.data.title || null,
          comment: parsed.data.comment,
          isVerifiedPurchase,
        },
        update: {
          rating: parsed.data.rating,
          title: parsed.data.title || null,
          comment: parsed.data.comment,
          isVerifiedPurchase,
        },
        include: {
          user: { select: { name: true } },
        },
      });

      return reply.status(200).send({
        review: {
          id: review.id,
          productId: review.productId,
          userId: review.userId,
          authorName: review.user?.name?.trim() || 'OFFHOUR Client',
          rating: review.rating,
          title: review.title,
          comment: review.comment,
          isVerifiedPurchase: review.isVerifiedPurchase,
          createdAt: review.createdAt.toISOString(),
          updatedAt: review.updatedAt.toISOString(),
        },
      });
    }
  );

  // Authenticated: delete own review (or ADMIN)
  app.delete<{ Params: { slug: string; reviewId: string } }>(
    '/products/:slug/reviews/:reviewId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const user = request.authUser!;
      const existing = await db.productReview.findUnique({
        where: { id: request.params.reviewId },
        select: { id: true, userId: true },
      });

      if (!existing) {
        return reply.status(404).send({
          error: { code: 'NOT_FOUND', message: 'Review not found' },
          requestId: request.id,
        });
      }

      if (existing.userId !== user.id && !isOwnerAdminAuthorized(user)) {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'You cannot delete this review' },
          requestId: request.id,
        });
      }

      await db.productReview.delete({ where: { id: existing.id } });
      return reply.status(204).send();
    }
  );

  // Public: idempotent newsletter subscription
  app.post('/newsletter', async (request, reply) => {
    const parsed = NewsletterSubscribeSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid email address',
        },
        requestId: request.id,
      });
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await db.newsletterSubscriber.findUnique({ where: { email } });
    if (existing) {
      return reply.status(200).send({
        subscribed: true,
        alreadySubscribed: true,
        message: 'You are already on the OFFHOUR dispatch list.',
      });
    }

    await db.newsletterSubscriber.create({ data: { email } });
    return reply.status(201).send({
      subscribed: true,
      alreadySubscribed: false,
      message: 'Welcome to OFFHOUR. You are subscribed to private drops and atelier notes.',
    });
  });

  // Public: contact / concierge inquiry
  app.post('/contact', async (request, reply) => {
    const parsed = CreateContactMessageSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid contact message',
        },
        requestId: request.id,
      });
    }

    const created = await db.contactMessage.create({
      data: {
        name: parsed.data.name,
        email: parsed.data.email.toLowerCase(),
        subject: parsed.data.subject,
        message: parsed.data.message,
      },
      select: { id: true, createdAt: true },
    });

    return reply.status(201).send({
      id: created.id,
      createdAt: created.createdAt.toISOString(),
      message: 'Thank you for reaching out. Our atelier team will respond shortly.',
    });
  });
};
