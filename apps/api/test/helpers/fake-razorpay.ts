import {
  RazorpayApiError,
  computeHmacHex,
  safeEqualHex,
  type CreateRazorpayOrderInput,
  type CreateRazorpayRefundInput,
  type RazorpayClient,
  type RazorpayOrder,
  type RazorpayPayment,
  type RazorpayRefund,
  type VerifyCheckoutSignatureInput,
} from '../../src/lib/razorpay.js';

export interface FakeRazorpayOptions {
  keySecret?: string;
  webhookSecret?: string;
}

export class FakeRazorpayClient implements RazorpayClient {
  readonly mode = 'test' as const;
  readonly keySecret: string;
  readonly webhookSecret: string;

  private orderSeq = 0;
  private refundSeq = 0;

  readonly orders = new Map<string, RazorpayOrder>();
  readonly payments = new Map<string, RazorpayPayment>();
  readonly refunds = new Map<string, RazorpayRefund>();

  nextOrderError: RazorpayApiError | null = null;
  nextRefundError: RazorpayApiError | null = null;
  nextRefundStatus: 'pending' | 'processed' | 'failed' = 'pending';

  constructor(options: FakeRazorpayOptions = {}) {
    this.keySecret = options.keySecret ?? 'fake_test_key_secret_3a41';
    this.webhookSecret = options.webhookSecret ?? 'fake_test_webhook_secret_3a41';
  }

  reset(): void {
    this.orders.clear();
    this.payments.clear();
    this.refunds.clear();
    this.nextOrderError = null;
    this.nextRefundError = null;
    this.nextRefundStatus = 'pending';
  }

  async createOrder(input: CreateRazorpayOrderInput): Promise<RazorpayOrder> {
    if (this.nextOrderError) {
      const err = this.nextOrderError;
      this.nextOrderError = null;
      throw err;
    }
    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new Error('Razorpay order amount must be a positive integer in paise');
    }

    this.orderSeq += 1;
    const order: RazorpayOrder = {
      id: `order_fake_${String(this.orderSeq).padStart(6, '0')}`,
      amount: input.amount,
      currency: input.currency,
      receipt: input.receipt,
      status: 'created',
      createdAt: Math.floor(Date.now() / 1000),
    };
    this.orders.set(order.id, order);
    return order;
  }

  async fetchPayment(paymentId: string): Promise<RazorpayPayment> {
    const payment = this.payments.get(paymentId);
    if (!payment) {
      throw new RazorpayApiError(`Payment not found: ${paymentId}`, 404, false);
    }
    return payment;
  }

  async createRefund(input: CreateRazorpayRefundInput): Promise<RazorpayRefund> {
    if (this.nextRefundError) {
      const err = this.nextRefundError;
      this.nextRefundError = null;
      throw err;
    }
    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new Error('Razorpay refund amount must be a positive integer in paise');
    }

    this.refundSeq += 1;
    const refund: RazorpayRefund = {
      id: `rfnd_fake_${String(this.refundSeq).padStart(6, '0')}`,
      paymentId: input.paymentId,
      amount: input.amount,
      currency: 'INR',
      status: this.nextRefundStatus,
      notes: input.notes,
    };
    this.refunds.set(refund.id, refund);
    return refund;
  }

  async fetchRefundsForPayment(paymentId: string): Promise<RazorpayRefund[]> {
    return Array.from(this.refunds.values()).filter((r) => r.paymentId === paymentId);
  }

  verifyCheckoutSignature(input: VerifyCheckoutSignatureInput): boolean {
    const expected = computeHmacHex(
      `${input.razorpayOrderId}|${input.razorpayPaymentId}`,
      this.keySecret
    );
    return safeEqualHex(expected, input.signature);
  }

  verifyWebhookSignature(rawBody: Buffer | string, signature: string): boolean {
    const expected = computeHmacHex(rawBody, this.webhookSecret);
    return safeEqualHex(expected, signature);
  }

  signCheckoutPayload(razorpayOrderId: string, razorpayPaymentId: string): string {
    return computeHmacHex(`${razorpayOrderId}|${razorpayPaymentId}`, this.keySecret);
  }

  signWebhookPayload(rawBody: Buffer | string): string {
    return computeHmacHex(rawBody, this.webhookSecret);
  }
}
