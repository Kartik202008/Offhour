import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  AdminContactMessageSchema,
  AdminContactMessagesListResponseSchema,
  AdminContactQuerySchema,
  AdminNewsletterListResponseSchema,
  AdminNewsletterQuerySchema,
  AdminNotificationQuerySchema,
  AdminNotificationsListResponseSchema,
  ErrorCode,
  ErrorResponseSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { isTransactionalEmailConfigured } from '../lib/email.js';
import { requireRole } from '../lib/guards.js';

const UuidParamSchema = z.object({ id: z.string().uuid() });
const MAX_NEWSLETTER_EXPORT_ROWS = 10_000;

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel/Sheets) and applies RFC 4180 quoting.
 */
export function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const adminOperationsRoutes: FastifyPluginAsync = async (fastify) => {
  // ==================== CONTACT INBOX ====================

  fastify.get(
    '/contact-messages',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          200: jsonSchema(AdminContactMessagesListResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const parsed = AdminContactQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid query parameters',
            details: { validation: parsed.error.flatten() },
          },
          requestId: request.id,
        });
      }

      const { page, pageSize, search } = parsed.data;
      const where: Prisma.ContactMessageWhereInput = {};
      if (search && search.length > 0) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { subject: { contains: search, mode: 'insensitive' } },
          { message: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [total, rows] = await Promise.all([
        db.contactMessage.count({ where }),
        db.contactMessage.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);

      return reply.send({
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          subject: r.subject,
          message: r.message,
          createdAt: r.createdAt.toISOString(),
        })),
        page,
        pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      });
    }
  );

  fastify.get(
    '/contact-messages/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          200: jsonSchema(z.object({ item: AdminContactMessageSchema })),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const param = UuidParamSchema.safeParse(request.params);
      if (!param.success) {
        return reply.status(400).send({
          error: { code: ErrorCode.VALIDATION_ERROR, message: 'Invalid message ID' },
          requestId: request.id,
        });
      }

      const row = await db.contactMessage.findUnique({ where: { id: param.data.id } });
      if (!row) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Contact message not found' },
          requestId: request.id,
        });
      }

      return reply.send({
        item: {
          id: row.id,
          name: row.name,
          email: row.email,
          subject: row.subject,
          message: row.message,
          createdAt: row.createdAt.toISOString(),
        },
      });
    }
  );

  fastify.delete(
    '/contact-messages/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          204: { type: 'null' },
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const param = UuidParamSchema.safeParse(request.params);
      if (!param.success) {
        return reply.status(400).send({
          error: { code: ErrorCode.VALIDATION_ERROR, message: 'Invalid message ID' },
          requestId: request.id,
        });
      }

      const existing = await db.contactMessage.findUnique({
        where: { id: param.data.id },
        select: { id: true },
      });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Contact message not found' },
          requestId: request.id,
        });
      }

      await db.contactMessage.delete({ where: { id: existing.id } });
      return reply.status(204).send();
    }
  );

  // ==================== NEWSLETTER SUBSCRIBERS ====================

  fastify.get(
    '/newsletter',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          200: jsonSchema(AdminNewsletterListResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const parsed = AdminNewsletterQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid query parameters',
            details: { validation: parsed.error.flatten() },
          },
          requestId: request.id,
        });
      }

      const { page, pageSize, search } = parsed.data;
      const where: Prisma.NewsletterSubscriberWhereInput = {};
      if (search && search.length > 0) {
        where.email = { contains: search, mode: 'insensitive' };
      }

      const [total, rows] = await Promise.all([
        db.newsletterSubscriber.count({ where }),
        db.newsletterSubscriber.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);

      return reply.send({
        items: rows.map((r) => ({
          id: r.id,
          email: r.email,
          status: 'SUBSCRIBED' as const,
          createdAt: r.createdAt.toISOString(),
        })),
        page,
        pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      });
    }
  );

  fastify.get(
    '/newsletter/export',
    {
      preHandler: [requireRole('ADMIN')],
    },
    async (_request, reply) => {
      const rows = await db.newsletterSubscriber.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: MAX_NEWSLETTER_EXPORT_ROWS,
      });

      const lines = ['email,status,subscribed_at'];
      for (const row of rows) {
        lines.push(
          [
            escapeCsvCell(row.email),
            escapeCsvCell('SUBSCRIBED'),
            escapeCsvCell(row.createdAt.toISOString()),
          ].join(',')
        );
      }

      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header(
          'content-disposition',
          'attachment; filename="offhour-newsletter-subscribers.csv"'
        )
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'no-store')
        .send(lines.join('\r\n'));
    }
  );

  fastify.delete(
    '/newsletter/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          204: { type: 'null' },
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const param = UuidParamSchema.safeParse(request.params);
      if (!param.success) {
        return reply.status(400).send({
          error: { code: ErrorCode.VALIDATION_ERROR, message: 'Invalid subscriber ID' },
          requestId: request.id,
        });
      }

      const existing = await db.newsletterSubscriber.findUnique({
        where: { id: param.data.id },
        select: { id: true },
      });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Subscriber not found' },
          requestId: request.id,
        });
      }

      await db.newsletterSubscriber.delete({ where: { id: existing.id } });
      return reply.status(204).send();
    }
  );

  // ==================== NOTIFICATION OUTBOX ====================

  fastify.get(
    '/notifications',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          200: jsonSchema(AdminNotificationsListResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const parsed = AdminNotificationQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid query parameters',
            details: { validation: parsed.error.flatten() },
          },
          requestId: request.id,
        });
      }

      const { page, pageSize, status } = parsed.data;
      const where: Prisma.NotificationOutboxWhereInput = {};
      if (status) where.status = status;

      const [total, rows, grouped] = await Promise.all([
        db.notificationOutbox.count({ where }),
        db.notificationOutbox.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            type: true,
            channel: true,
            recipient: true,
            status: true,
            retryCount: true,
            maxRetries: true,
            lastError: true,
            orderId: true,
            nextAttemptAt: true,
            sentAt: true,
            createdAt: true,
          },
        }),
        db.notificationOutbox.groupBy({
          by: ['status'],
          _count: { _all: true },
        }),
      ]);

      const counts = { PENDING: 0, SENT: 0, FAILED: 0 };
      for (const g of grouped) {
        counts[g.status] = g._count._all;
      }

      return reply.send({
        items: rows.map((r) => ({
          id: r.id,
          type: r.type,
          channel: r.channel,
          recipient: r.recipient,
          status: r.status,
          retryCount: r.retryCount,
          maxRetries: r.maxRetries,
          lastError: r.lastError,
          orderId: r.orderId,
          nextAttemptAt: r.nextAttemptAt.toISOString(),
          sentAt: r.sentAt ? r.sentAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
        })),
        summary: {
          pending: counts.PENDING,
          sent: counts.SENT,
          failed: counts.FAILED,
          providerConfigured: isTransactionalEmailConfigured(),
        },
        page,
        pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      });
    }
  );

  /**
   * POST /api/v1/admin/notifications/:id/retry
   * Resets a FAILED outbox entry back to PENDING for immediate redelivery attempt
   * without faking SENT status.
   */
  fastify.post(
    '/notifications/:id/retry',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const param = UuidParamSchema.safeParse(request.params);
      if (!param.success) {
        return reply.status(400).send({
          error: { code: ErrorCode.VALIDATION_ERROR, message: 'Invalid notification ID' },
          requestId: request.id,
        });
      }

      const now = new Date();
      const claim = await db.notificationOutbox.updateMany({
        where: {
          id: param.data.id,
          status: 'FAILED',
        },
        data: {
          status: 'PENDING',
          retryCount: 0,
          nextAttemptAt: now,
          lastError: null,
          lockedAt: null,
          lockedBy: null,
        },
      });

      if (claim.count === 0) {
        const existing = await db.notificationOutbox.findUnique({
          where: { id: param.data.id },
          select: { id: true, status: true },
        });
        if (!existing) {
          return reply.status(404).send({
            error: { code: ErrorCode.NOT_FOUND, message: 'Notification not found' },
            requestId: request.id,
          });
        }
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: `Only FAILED notifications can be queued for retry (current: ${existing.status})`,
          },
          requestId: request.id,
        });
      }

      const updated = await db.notificationOutbox.findUniqueOrThrow({
        where: { id: param.data.id },
        select: { id: true, status: true, retryCount: true, nextAttemptAt: true },
      });

      return reply.send({
        notification: {
          id: updated.id,
          status: updated.status,
          retryCount: updated.retryCount,
          nextAttemptAt: updated.nextAttemptAt.toISOString(),
        },
      });
    }
  );
};

export default adminOperationsRoutes;
