import type { Prisma } from '@prisma/client';

export type NotificationType =
  | 'ORDER_CREATED'
  | 'PAYMENT_CONFIRMED'
  | 'ORDER_CANCELLED'
  | 'ORDER_EXPIRED'
  | 'ORDER_FULFILLED'
  | 'SHIPMENT_UPDATED'
  | 'REFUND_CONFIRMED';

export interface NotificationMessage {
  id: string;
  dedupeKey: string;
  type: string;
  channel: 'EMAIL' | 'SMS';
  recipient: string;
  payload: Record<string, unknown>;
}

export interface NotificationResult {
  providerMessageId: string;
}

export interface NotificationProvider {
  readonly name: string;
  send(message: NotificationMessage): Promise<NotificationResult>;
}

/**
 * Safe default no-op provider until a real email/SMS provider is integrated.
 * Never logs passwords, tokens, payment secrets, or sensitive customer data.
 */
export class NoopNotificationProvider implements NotificationProvider {
  readonly name = 'noop';

  async send(message: NotificationMessage): Promise<NotificationResult> {
    return { providerMessageId: `noop_${message.id}` };
  }
}

/**
 * Deterministic test double for integration and unit tests.
 */
export class FakeNotificationProvider implements NotificationProvider {
  readonly name = 'fake';
  readonly sent: NotificationMessage[] = [];
  private seq = 0;

  failAllError: Error | null = null;
  nextError: Error | null = null;
  readonly failByDedupeKey = new Set<string>();

  reset(): void {
    this.sent.length = 0;
    this.failAllError = null;
    this.nextError = null;
    this.failByDedupeKey.clear();
  }

  async send(message: NotificationMessage): Promise<NotificationResult> {
    if (this.failAllError) {
      throw this.failAllError;
    }
    if (this.failByDedupeKey.has(message.dedupeKey)) {
      throw new Error(`Simulated notification failure for ${message.type}`);
    }
    if (this.nextError) {
      const err = this.nextError;
      this.nextError = null;
      throw err;
    }
    this.seq += 1;
    this.sent.push(message);
    return { providerMessageId: `fake_msg_${String(this.seq).padStart(6, '0')}` };
  }
}

export interface EnqueueOrderNotificationInput {
  orderId: string;
  userId: string;
  type: NotificationType;
  dedupeKey: string;
  payload: Record<string, unknown>;
  channel?: 'EMAIL' | 'SMS';
  maxRetries?: number;
}

/**
 * Transactionally persists a notification into NotificationOutbox.
 * Uses upsert on unique `dedupeKey` so retried events never duplicate notifications.
 * Only non-sensitive order summary fields should be passed in `payload`.
 */
export async function enqueueOrderNotification(
  tx: Prisma.TransactionClient,
  input: EnqueueOrderNotificationInput
): Promise<void> {
  const user = await tx.user.findUnique({
    where: { id: input.userId },
    select: { email: true },
  });
  if (!user?.email) {
    return;
  }

  await tx.notificationOutbox.upsert({
    where: { dedupeKey: input.dedupeKey },
    create: {
      dedupeKey: input.dedupeKey,
      type: input.type,
      channel: input.channel ?? 'EMAIL',
      recipient: user.email,
      payload: input.payload as Prisma.InputJsonValue,
      status: 'PENDING',
      maxRetries: input.maxRetries ?? 5,
      orderId: input.orderId,
    },
    update: {},
  });
}
