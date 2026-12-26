import { z } from 'zod';

export const ReservationStatusSchema = z.enum(['ACTIVE', 'CONSUMED', 'RELEASED']);

export type ReservationStatus = z.infer<typeof ReservationStatusSchema>;

export const InventoryReservationSchema = z.object({
  id: z.string().uuid(),
  variantId: z.string().uuid(),
  orderId: z.string().uuid(),
  quantity: z.number().int().min(1),
  status: ReservationStatusSchema,
  expiresAt: z.string().datetime(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type InventoryReservation = z.infer<typeof InventoryReservationSchema>;

export const InventoryReservationResponseSchema = z.object({
  reservation: InventoryReservationSchema,
});

export type InventoryReservationResponse = z.infer<typeof InventoryReservationResponseSchema>;

export const InventoryReservationsResponseSchema = z.object({
  items: z.array(InventoryReservationSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export type InventoryReservationsResponse = z.infer<typeof InventoryReservationsResponseSchema>;

export const InventoryReservationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: ReservationStatusSchema.optional(),
  variantId: z.string().uuid().optional(),
});

export type InventoryReservationQuery = z.infer<typeof InventoryReservationQuerySchema>;
