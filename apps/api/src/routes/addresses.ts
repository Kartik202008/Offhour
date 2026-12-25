import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z, ZodError } from 'zod';
import {
  AddressResponseSchema,
  AddressesResponseSchema,
  CreateAddressSchema,
  ErrorCode,
  ErrorResponseSchema,
  UpdateAddressSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireAuth } from '../lib/guards.js';

const AddressIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const MAX_TX_RETRIES = 4;

function isRetryableAddressConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  // P2034: serialization failure / write conflict; P2002: concurrent default partial unique index violation
  return err.code === 'P2034' || err.code === 'P2002';
}

async function runAddressTx<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await db.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (err) {
      attempt += 1;
      if (isRetryableAddressConflict(err) && attempt < MAX_TX_RETRIES) {
        await new Promise((r) => setTimeout(r, 15 * attempt + Math.floor(Math.random() * 20)));
        continue;
      }
      throw err;
    }
  }
}

function formatAddress(row: {
  id: string;
  userId: string;
  label: string | null;
  recipientName: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    userId: row.userId,
    label: row.label,
    recipientName: row.recipientName,
    phone: row.phone,
    line1: row.line1,
    line2: row.line2,
    city: row.city,
    state: row.state,
    postalCode: row.postalCode,
    country: row.country,
    isDefault: row.isDefault,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const addressRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          200: jsonSchema(AddressesResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const items = await db.address.findMany({
        where: { userId: request.authUser!.id },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      });
      return reply.send({ items: items.map(formatAddress) });
    }
  );

  fastify.post(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          201: jsonSchema(AddressResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let input: z.infer<typeof CreateAddressSchema>;
      try {
        input = CreateAddressSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Request validation failed',
              details: { validation: e.flatten() },
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      const userId = request.authUser!.id;

      const created = await runAddressTx(async (tx) => {
        const existingCount = await tx.address.count({ where: { userId } });
        const shouldBeDefault = existingCount === 0 || input.isDefault === true;

        if (shouldBeDefault) {
          await tx.address.updateMany({
            where: { userId, isDefault: true },
            data: { isDefault: false },
          });
        }

        return tx.address.create({
          data: {
            userId,
            label: input.label ?? null,
            recipientName: input.recipientName,
            phone: input.phone,
            line1: input.line1,
            line2: input.line2 ?? null,
            city: input.city,
            state: input.state,
            postalCode: input.postalCode,
            country: input.country,
            isDefault: shouldBeDefault,
          },
        });
      });

      return reply.status(201).send({ address: formatAddress(created) });
    }
  );

  fastify.patch(
    '/:id',
    {
      preHandler: [requireAuth],
      schema: {
        params: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        response: {
          200: jsonSchema(AddressResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let id: string;
      let input: z.infer<typeof UpdateAddressSchema>;
      try {
        id = AddressIdParamsSchema.parse(request.params).id;
        input = UpdateAddressSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Request validation failed',
              details: { validation: e.flatten() },
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      const userId = request.authUser!.id;

      const updated = await runAddressTx(async (tx) => {
        const existing = await tx.address.findFirst({
          where: { id, userId },
        });
        if (!existing) return null;

        let resolvedIsDefault = existing.isDefault;

        if (input.isDefault === true) {
          await tx.address.updateMany({
            where: { userId, isDefault: true, id: { not: id } },
            data: { isDefault: false },
          });
          resolvedIsDefault = true;
        } else if (input.isDefault === false && existing.isDefault) {
          // Never leave a user with zero default addresses when other addresses exist
          const replacement = await tx.address.findFirst({
            where: { userId, id: { not: existing.id } },
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          });
          if (replacement) {
            resolvedIsDefault = false;
            await tx.address.update({
              where: { id: existing.id },
              data: {
                ...(input.label !== undefined ? { label: input.label } : {}),
                ...(input.recipientName !== undefined ? { recipientName: input.recipientName } : {}),
                ...(input.phone !== undefined ? { phone: input.phone } : {}),
                ...(input.line1 !== undefined ? { line1: input.line1 } : {}),
                ...(input.line2 !== undefined ? { line2: input.line2 } : {}),
                ...(input.city !== undefined ? { city: input.city } : {}),
                ...(input.state !== undefined ? { state: input.state } : {}),
                ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
                ...(input.country !== undefined ? { country: input.country } : {}),
                isDefault: false,
              },
            });
            await tx.address.update({
              where: { id: replacement.id },
              data: { isDefault: true },
            });
            return tx.address.findUnique({ where: { id: existing.id } });
          }
          // Sole address stays default
          resolvedIsDefault = true;
        }

        return tx.address.update({
          where: { id: existing.id },
          data: {
            ...(input.label !== undefined ? { label: input.label } : {}),
            ...(input.recipientName !== undefined ? { recipientName: input.recipientName } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.line1 !== undefined ? { line1: input.line1 } : {}),
            ...(input.line2 !== undefined ? { line2: input.line2 } : {}),
            ...(input.city !== undefined ? { city: input.city } : {}),
            ...(input.state !== undefined ? { state: input.state } : {}),
            ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
            ...(input.country !== undefined ? { country: input.country } : {}),
            isDefault: resolvedIsDefault,
          },
        });
      });

      if (!updated) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Address not found' },
          requestId: request.id,
        });
      }

      return reply.send({ address: formatAddress(updated) });
    }
  );

  fastify.delete(
    '/:id',
    {
      preHandler: [requireAuth],
      schema: {
        params: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        response: {
          204: { type: 'null' },
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let id: string;
      try {
        id = AddressIdParamsSchema.parse(request.params).id;
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Request validation failed',
              details: { validation: e.flatten() },
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      const userId = request.authUser!.id;

      const deleted = await runAddressTx(async (tx) => {
        const existing = await tx.address.findFirst({
          where: { id, userId },
        });
        if (!existing) return false;

        await tx.address.delete({ where: { id: existing.id } });

        if (existing.isDefault) {
          const fallback = await tx.address.findFirst({
            where: { userId },
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          });
          if (fallback) {
            await tx.address.update({
              where: { id: fallback.id },
              data: { isDefault: true },
            });
          }
        }

        return true;
      });

      if (!deleted) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Address not found' },
          requestId: request.id,
        });
      }

      return reply.status(204).send();
    }
  );
};

export { addressRoutes };
export default addressRoutes;
