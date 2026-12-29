import { FastifyPluginAsync } from 'fastify';
import { z, ZodError } from 'zod';
import { ErrorCode, ErrorResponseSchema, jsonSchema } from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireAuth } from '../lib/guards.js';
import { isVoucherSourceOrderEligible } from '../lib/vouchers.js';

const ValidateVoucherBodySchema = z.object({
  code: z.string().trim().min(1, 'Voucher code is required').max(64),
});

function serializeVoucher(v: {
  id: string;
  code: string;
  sourceOrderId: string | null;
  amount: number;
  currency: string;
  isUsed: boolean;
  usedAt: Date | null;
  usedOrderId: string | null;
  expiresAt: Date;
  createdAt: Date;
}) {
  return {
    id: v.id,
    code: v.code,
    sourceOrderId: v.sourceOrderId,
    amount: v.amount,
    currency: v.currency,
    isUsed: v.isUsed,
    usedAt: v.usedAt ? v.usedAt.toISOString() : null,
    usedOrderId: v.usedOrderId,
    expiresAt: v.expiresAt.toISOString(),
    createdAt: v.createdAt.toISOString(),
  };
}

export const voucherRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/v1/vouchers
   * List all 7% reward vouchers owned by the authenticated customer.
   */
  fastify.get(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          401: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const userId = request.authUser!.id;
      const items = await db.voucher.findMany({
        where: { userId },
        orderBy: [{ isUsed: 'asc' }, { createdAt: 'desc' }],
      });
      const eligible = [];
      for (const v of items) {
        if (v.expiresAt.getTime() <= 0) continue;
        if (!v.isUsed && !(await isVoucherSourceOrderEligible(db, v.sourceOrderId))) continue;
        eligible.push(v);
      }
      return reply.send({ items: eligible.map(serializeVoucher) });
    }
  );

  /**
   * POST /api/v1/vouchers/validate
   * Check whether a voucher code is active, unexpired, and owned by this customer.
   * Read-only — actual redemption happens atomically inside checkout.
   */
  fastify.post(
    '/validate',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let code: string;
      try {
        code = ValidateVoucherBodySchema.parse(request.body).code.toUpperCase();
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Please enter a valid voucher code',
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      const userId = request.authUser!.id;
      const voucher = await db.voucher.findFirst({
        where: { code, userId },
      });

      if (!voucher) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Voucher not found for this account' },
          requestId: request.id,
        });
      }

      if (voucher.isUsed) {
        return reply.status(409).send({
          error: { code: ErrorCode.CONFLICT, message: 'This voucher has already been used' },
          requestId: request.id,
        });
      }

      if (voucher.expiresAt.getTime() <= Date.now()) {
        return reply.status(409).send({
          error: { code: ErrorCode.CONFLICT, message: 'This voucher has expired' },
          requestId: request.id,
        });
      }

      const sourceEligible = await isVoucherSourceOrderEligible(db, voucher.sourceOrderId);
      if (!sourceEligible) {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'This voucher is not active because its qualifying order is not completed',
          },
          requestId: request.id,
        });
      }

      return reply.send({ voucher: serializeVoucher(voucher) });
    }
  );
};

export default voucherRoutes;
