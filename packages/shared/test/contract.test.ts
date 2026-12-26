import { describe, it, expect } from 'vitest';
import {
  CartSchema,
  CartItemSchema,
  CartItemInputSchema,
  CartResponseSchema,
  CartQuerySchema,
  CartsResponseSchema,
} from '../src/cart';
import {
  OrderSchema,
  OrderItemSchema,
  OrderQuerySchema,
  OrderResponseSchema,
  OrdersResponseSchema,
  OrderCreateInputSchema,
  OrderStatusSchema,
} from '../src/order';
import {
  PaymentSchema,
  PaymentResponseSchema,
  PaymentsResponseSchema,
  PaymentQuerySchema,
  PaymentStatusSchema,
} from '../src/payment';
import {
  RefundSchema,
  RefundResponseSchema,
  RefundsResponseSchema,
  RefundQuerySchema,
  RefundStatusSchema,
  AddRefundInputSchema,
} from '../src/refund';
import {
  InventoryReservationSchema,
  InventoryReservationResponseSchema,
  InventoryReservationsResponseSchema,
  InventoryReservationQuerySchema,
  ReservationStatusSchema,
} from '../src/reservation';
import {
  WebhookEventSchema,
  WebhookEventResponseSchema,
  WebhookEventsResponseSchema,
  WebhookEventQuerySchema,
  WebhookEventStatusSchema,
} from '../src/webhook';
import {
  PaymentReconciliationSchema,
  PaymentReconciliationResponseSchema,
  PaymentReconciliationsResponseSchema,
  PaymentReconciliationQuerySchema,
  ReconciliationStatusSchema,
} from '../src/reconciliation';

describe('Shared contracts — Cart', () => {
  it('validates a Cart schema', () => {
    const input = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      userId: '550e8400-e29b-41d4-a716-446655440001',
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    };
    const result = CartSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.id).toBe(input.id);
      expect(result.data.userId).toBe(input.userId);
    }
  });

  it('rejects invalid Cart schema', () => {
    const result = CartSchema.safeParse({ id: 'not-a-uuid', userId: 'not-a-uuid' });
    expect(result.success).toBe(false);
  });

  it('validates CartItemInput schema', () => {
    const result = CartItemInputSchema.safeParse({ variantId: '550e8400-e29b-41d4-a716-446655440000', quantity: 2 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.quantity).toBe(2);
    }
  });

  it('rejects CartItemInput with quantity 0', () => {
    const result = CartItemInputSchema.safeParse({ variantId: '550e8400-e29b-41d4-a716-446655440000', quantity: 0 });
    expect(result.success).toBe(false);
  });

  it('validates CartQuery schema with defaults', () => {
    const result = CartQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });
});

describe('Shared contracts — Order', () => {
  it('validates OrderStatus enum', () => {
    expect(OrderStatusSchema.safeParse('PENDING').success).toBe(true);
    expect(OrderStatusSchema.safeParse('PAYMENT_CONFIRMED').success).toBe(true);
    expect(OrderStatusSchema.safeParse('INVALID').success).toBe(false);
  });

  it('validates OrderItem schema', () => {
    const input = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      orderId: '550e8400-e29b-41d4-a716-446655440001',
      productId: '550e8400-e29b-41d4-a716-446655440002',
      variantId: '550e8400-e29b-41d4-a716-446655440003',
      sku: 'SKU-001',
      name: 'Test Product',
      quantity: 2,
      unitPrice: 4500,
      totalPrice: 9000,
      createdAt: '2026-12-25T10:00:00.000Z',
    };
    const result = OrderItemSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('rejects OrderItem with negative quantity', () => {
    const result = OrderItemSchema.safeParse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      orderId: '550e8400-e29b-41d4-a716-446655440001',
      productId: '550e8400-e29b-41d4-a716-446655440002',
      variantId: '550e8400-e29b-41d4-a716-446655440003',
      sku: 'SKU-001',
      name: 'Test',
      quantity: -1,
      unitPrice: 100,
      totalPrice: 100,
      createdAt: '2026-12-25T10:00:00.000Z',
    });
    expect(result.success).toBe(false);
  });

  it('validates OrderCreateInput schema', () => {
    const result = OrderCreateInputSchema.safeParse({ addressId: '550e8400-e29b-41d4-a716-446655440000' });
    expect(result.success).toBe(true);
  });

  it('validates OrderQuery schema with defaults', () => {
    const result = OrderQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });
});

describe('Shared contracts — Payment', () => {
  it('validates PaymentStatus enum', () => {
    expect(PaymentStatusSchema.safeParse('PENDING').success).toBe(true);
    expect(PaymentStatusSchema.safeParse('SUCCESS').success).toBe(true);
    expect(PaymentStatusSchema.safeParse('INVALID').success).toBe(false);
  });

  it('validates Payment schema', () => {
    const input = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      orderId: '550e8400-e29b-41d4-a716-446655440001',
      provider: 'razorpay',
      amount: 4500,
      currency: 'INR',
      status: 'PENDING',
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    };
    const result = PaymentSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('validates PaymentQuery schema with defaults', () => {
    const result = PaymentQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });
});

describe('Shared contracts — Refund', () => {
  it('validates RefundStatus enum', () => {
    expect(RefundStatusSchema.safeParse('PENDING').success).toBe(true);
    expect(RefundStatusSchema.safeParse('SUCCESS').success).toBe(true);
    expect(RefundStatusSchema.safeParse('INVALID').success).toBe(false);
  });

  it('validates AddRefundInput schema', () => {
    const result = AddRefundInputSchema.safeParse({
      idempotencyKey: 'refund-key-123',
      amount: 2000,
      reason: 'Customer request',
    });
    expect(result.success).toBe(true);
  });

  it('rejects AddRefundInput with empty idempotencyKey', () => {
    const result = AddRefundInputSchema.safeParse({
      idempotencyKey: '',
      amount: 2000,
    });
    expect(result.success).toBe(false);
  });

  it('rejects AddRefundInput with negative amount', () => {
    const result = AddRefundInputSchema.safeParse({
      idempotencyKey: 'refund-key-123',
      amount: -100,
    });
    expect(result.success).toBe(false);
  });
});

describe('Shared contracts — Reservation', () => {
  it('validates ReservationStatus enum', () => {
    expect(ReservationStatusSchema.safeParse('ACTIVE').success).toBe(true);
    expect(ReservationStatusSchema.safeParse('CONSUMED').success).toBe(true);
    expect(ReservationStatusSchema.safeParse('INVALID').success).toBe(false);
  });

  it('validates InventoryReservation schema', () => {
    const input = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      variantId: '550e8400-e29b-41d4-a716-446655440001',
      orderId: '550e8400-e29b-41d4-a716-446655440002',
      quantity: 2,
      status: 'ACTIVE',
      expiresAt: '2026-12-25T11:00:00.000Z',
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    };
    const result = InventoryReservationSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('rejects InventoryReservation with negative quantity', () => {
    const result = InventoryReservationSchema.safeParse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      variantId: '550e8400-e29b-41d4-a716-446655440001',
      orderId: '550e8400-e29b-41d4-a716-446655440002',
      quantity: -1,
      status: 'ACTIVE',
      expiresAt: '2026-12-25T11:00:00.000Z',
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    });
    expect(result.success).toBe(false);
  });
});

describe('Shared contracts — WebhookEvent', () => {
  it('validates WebhookEventStatus enum', () => {
    expect(WebhookEventStatusSchema.safeParse('PENDING').success).toBe(true);
    expect(WebhookEventStatusSchema.safeParse('PROCESSED').success).toBe(true);
    expect(WebhookEventStatusSchema.safeParse('INVALID').success).toBe(false);
  });

  it('validates WebhookEvent schema with optional fields', () => {
    const input = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      provider: 'razorpay',
      eventId: 'evt_1234567890',
      eventType: 'payment.captured',
      payloadHash: 'abc123',
      status: 'PENDING',
      retryCount: 0,
      maxRetries: 3,
      createdAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
    };
    const result = WebhookEventSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('validates WebhookEventQuery schema with defaults', () => {
    const result = WebhookEventQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });
});

describe('Shared contracts — Reconciliation', () => {
  it('validates ReconciliationStatus enum', () => {
    expect(ReconciliationStatusSchema.safeParse('OPEN').success).toBe(true);
    expect(ReconciliationStatusSchema.safeParse('RESOLVED').success).toBe(true);
    expect(ReconciliationStatusSchema.safeParse('INVALID').success).toBe(false);
  });

  it('validates PaymentReconciliation schema', () => {
    const input = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      orderId: '550e8400-e29b-41d4-a716-446655440001',
      amount: 4500,
      reason: 'Late payment after reservation release',
      status: 'OPEN',
      createdAt: '2026-12-25T10:00:00.000Z',
    };
    const result = PaymentReconciliationSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('validates PaymentReconciliationQuery schema with defaults', () => {
    const result = PaymentReconciliationQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });
});
