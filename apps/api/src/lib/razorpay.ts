import crypto from 'node:crypto';

export interface CreateRazorpayOrderInput {
  amount: number; // integer paise (> 0)
  currency: 'INR';
  receipt: string;
  notes?: Record<string, string>;
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  receipt: string | null;
  status: string;
  createdAt: number;
}

export interface RazorpayPayment {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
}

export interface CreateRazorpayRefundInput {
  paymentId: string;
  amount: number; // integer paise (> 0)
  notes?: Record<string, string>;
}

export interface RazorpayRefund {
  id: string;
  paymentId: string;
  amount: number;
  currency: string;
  status: 'pending' | 'processed' | 'failed';
  notes?: Record<string, string>;
}

export interface VerifyCheckoutSignatureInput {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  signature: string;
}

export interface RazorpayClient {
  readonly mode: 'test';
  createOrder(input: CreateRazorpayOrderInput): Promise<RazorpayOrder>;
  fetchPayment(paymentId: string): Promise<RazorpayPayment>;
  createRefund(input: CreateRazorpayRefundInput): Promise<RazorpayRefund>;
  fetchRefundsForPayment(paymentId: string): Promise<RazorpayRefund[]>;
  verifyCheckoutSignature(input: VerifyCheckoutSignatureInput): boolean;
  verifyWebhookSignature(rawBody: Buffer | string, signature: string): boolean;
}

export function assertTestModeKey(keyId: string): void {
  if (keyId.startsWith('rzp_live_')) {
    throw new Error('Live Razorpay keys (rzp_live_*) are strictly forbidden in all environments');
  }
  if (!keyId.startsWith('rzp_test_')) {
    throw new Error('RAZORPAY_KEY_ID must start with rzp_test_');
  }
}

export function computeHmacHex(payload: Buffer | string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function safeEqualHex(expectedHex: string, providedHex: string): boolean {
  if (!expectedHex || !providedHex) return false;
  const a = Buffer.from(expectedHex, 'utf8');
  const b = Buffer.from(providedHex, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface HttpRazorpayClientOptions {
  keyId: string;
  keySecret: string;
  webhookSecret?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export class RazorpayApiError extends Error {
  readonly status: number;
  readonly isTimeout: boolean;

  constructor(message: string, status: number, isTimeout = false) {
    super(message);
    this.name = 'RazorpayApiError';
    this.status = status;
    this.isTimeout = isTimeout;
  }
}

export class HttpRazorpayClient implements RazorpayClient {
  readonly mode = 'test' as const;
  private readonly keyId: string;
  private readonly keySecret: string;
  private readonly webhookSecret?: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: HttpRazorpayClientOptions) {
    assertTestModeKey(options.keyId);
    if (!options.keySecret) {
      throw new Error('RAZORPAY_KEY_SECRET is required');
    }
    this.keyId = options.keyId;
    this.keySecret = options.keySecret;
    this.webhookSecret = options.webhookSecret;
    this.baseUrl = (options.baseUrl ?? 'https://api.razorpay.com').replace(/\/$/, '');
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  private get authHeader(): string {
    return `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`;
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: this.authHeader,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        throw new RazorpayApiError(
          `Razorpay API error (${res.status})`,
          res.status,
          false
        );
      }

      return JSON.parse(text) as T;
    } catch (err) {
      if (err instanceof RazorpayApiError) throw err;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      throw new RazorpayApiError(
        isAbort ? 'Razorpay API request timed out' : 'Razorpay API network error',
        0,
        isAbort
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async createOrder(input: CreateRazorpayOrderInput): Promise<RazorpayOrder> {
    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new Error('Razorpay order amount must be a positive integer in paise');
    }
    const raw = await this.request<{
      id: string;
      amount: number;
      currency: string;
      receipt: string | null;
      status: string;
      created_at: number;
    }>('POST', '/v1/orders', {
      amount: input.amount,
      currency: input.currency,
      receipt: input.receipt,
      ...(input.notes ? { notes: input.notes } : {}),
    });

    return {
      id: raw.id,
      amount: raw.amount,
      currency: raw.currency,
      receipt: raw.receipt,
      status: raw.status,
      createdAt: raw.created_at,
    };
  }

  async fetchPayment(paymentId: string): Promise<RazorpayPayment> {
    const raw = await this.request<{
      id: string;
      order_id: string;
      amount: number;
      currency: string;
      status: string;
      captured: boolean;
    }>('GET', `/v1/payments/${encodeURIComponent(paymentId)}`);

    return {
      id: raw.id,
      orderId: raw.order_id,
      amount: raw.amount,
      currency: raw.currency,
      status: raw.status,
      captured: raw.captured,
    };
  }

  async createRefund(input: CreateRazorpayRefundInput): Promise<RazorpayRefund> {
    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new Error('Razorpay refund amount must be a positive integer in paise');
    }
    const raw = await this.request<{
      id: string;
      payment_id: string;
      amount: number;
      currency: string;
      status: 'pending' | 'processed' | 'failed';
      notes?: Record<string, string>;
    }>('POST', `/v1/payments/${encodeURIComponent(input.paymentId)}/refunds`, {
      amount: input.amount,
      ...(input.notes ? { notes: input.notes } : {}),
    });

    return {
      id: raw.id,
      paymentId: raw.payment_id,
      amount: raw.amount,
      currency: raw.currency,
      status: raw.status,
      notes: raw.notes,
    };
  }

  async fetchRefundsForPayment(paymentId: string): Promise<RazorpayRefund[]> {
    const raw = await this.request<{
      items: Array<{
        id: string;
        payment_id: string;
        amount: number;
        currency: string;
        status: 'pending' | 'processed' | 'failed';
        notes?: Record<string, string>;
      }>;
    }>('GET', `/v1/payments/${encodeURIComponent(paymentId)}/refunds`);

    return (raw.items ?? []).map((item) => ({
      id: item.id,
      paymentId: item.payment_id,
      amount: item.amount,
      currency: item.currency,
      status: item.status,
      notes: item.notes,
    }));
  }

  verifyCheckoutSignature(input: VerifyCheckoutSignatureInput): boolean {
    const payload = `${input.razorpayOrderId}|${input.razorpayPaymentId}`;
    const expected = computeHmacHex(payload, this.keySecret);
    return safeEqualHex(expected, input.signature);
  }

  verifyWebhookSignature(rawBody: Buffer | string, signature: string): boolean {
    if (!this.webhookSecret) return false;
    const expected = computeHmacHex(rawBody, this.webhookSecret);
    return safeEqualHex(expected, signature);
  }
}
