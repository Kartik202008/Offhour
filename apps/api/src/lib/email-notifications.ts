import {
  sendTransactionalEmail,
  type SendTransactionalEmailParams,
  type SendTransactionalEmailResult,
} from './email.js';
import type {
  NotificationMessage,
  NotificationProvider,
  NotificationResult,
} from './notifications.js';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInr(amountPaise: unknown): string {
  const num = Number(amountPaise);
  if (!Number.isFinite(num) || num < 0) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(num / 100);
}

function sanitizeTrackingUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function wrapLayout(heading: string, bodyHtml: string): string {
  return `
    <div style="font-family: Georgia, serif; color: #141210; max-width: 560px; margin: 0 auto; padding: 28px 24px; background: #fbfaf7; border: 1px solid #e6e1d6;">
      <p style="letter-spacing: 0.28em; font-size: 12px; text-transform: uppercase; margin: 0 0 18px; color: #141210;">OFFHOUR</p>
      <h1 style="font-weight: 300; font-size: 26px; margin: 0 0 14px; color: #141210;">${escapeHtml(heading)}</h1>
      <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 14px; line-height: 1.65; color: #3d3730;">
        ${bodyHtml}
      </div>
      <hr style="border: 0; border-top: 1px solid #e6e1d6; margin: 24px 0 14px;" />
      <p style="font-family: -apple-system, sans-serif; font-size: 11px; color: #766d63; margin: 0;">
        This is a transactional notification from OFFHOUR. Please do not share sensitive payment credentials by email.
      </p>
    </div>
  `;
}

export function renderOrderNotificationEmail(message: NotificationMessage): {
  subject: string;
  html: string;
} {
  const orderNumber = escapeHtml(message.payload.orderNumber ?? 'OFFHOUR Order');
  const amountText = escapeHtml(formatInr(message.payload.totalAmount ?? message.payload.amount));
  const carrier = message.payload.carrier ? escapeHtml(message.payload.carrier) : '';
  const trackingNumber = message.payload.trackingNumber
    ? escapeHtml(message.payload.trackingNumber)
    : '';
  const safeTrackingUrl = sanitizeTrackingUrl(message.payload.trackingUrl);
  const reason = message.payload.reason ? escapeHtml(message.payload.reason) : '';

  switch (message.type) {
    case 'ORDER_CREATED':
      return {
        subject: `Order received — ${orderNumber}`,
        html: wrapLayout(
          'Your order has been received',
          `<p>Thank you for choosing OFFHOUR. We have reserved your pieces for order <strong>${orderNumber}</strong>.</p>
           <p>Order total: <strong>${amountText}</strong><br/>Payment method: <strong>${escapeHtml(
             message.payload.paymentMethod === 'COD' ? 'Cash on Delivery (COD)' : 'Online Payment'
           )}</strong></p>
           <p>You will receive a confirmation as soon as your payment is verified or your order is dispatched.</p>`
        ),
      };

    case 'PAYMENT_CONFIRMED':
      return {
        subject: `Payment confirmed — ${orderNumber}`,
        html: wrapLayout(
          'Your payment is confirmed',
          `<p>We have confirmed payment of <strong>${amountText}</strong> for order <strong>${orderNumber}</strong>.</p>
           <p>Our atelier is now preparing your pieces for dispatch.</p>`
        ),
      };

    case 'ORDER_FULFILLED':
    case 'SHIPMENT_UPDATED': {
      const trackingLine =
        carrier || trackingNumber
          ? `<p>Carrier: <strong>${carrier || '—'}</strong><br/>Tracking number: <strong>${trackingNumber || '—'}</strong></p>`
          : '';
      const trackingLink = safeTrackingUrl
        ? `<p><a href="${escapeHtml(safeTrackingUrl)}" style="display:inline-block;padding:10px 20px;background:#141210;color:#f7f4ee;text-decoration:none;font-size:12px;letter-spacing:0.14em;text-transform:uppercase;">Track Shipment</a></p>`
        : '';
      const heading =
        message.type === 'ORDER_FULFILLED' ? 'Your order has shipped' : 'Shipment update';
      return {
        subject: `${heading} — ${orderNumber}`,
        html: wrapLayout(
          heading,
          `<p>Order <strong>${orderNumber}</strong> has an updated delivery status.</p>${trackingLine}${trackingLink}`
        ),
      };
    }

    case 'ORDER_CANCELLED':
    case 'ORDER_EXPIRED': {
      const heading =
        message.type === 'ORDER_EXPIRED' ? 'Order reservation expired' : 'Your order was cancelled';
      const reasonLine = reason ? `<p>Reason: ${reason}</p>` : '';
      return {
        subject: `${heading} — ${orderNumber}`,
        html: wrapLayout(
          heading,
          `<p>Order <strong>${orderNumber}</strong> has been cancelled and reserved inventory has been released.</p>${reasonLine}`
        ),
      };
    }

    case 'REFUND_CONFIRMED':
      return {
        subject: `Refund confirmed — ${orderNumber}`,
        html: wrapLayout(
          'Your refund is confirmed',
          `<p>A refund of <strong>${amountText}</strong> for order <strong>${orderNumber}</strong> has been processed by the payment provider.</p>
           <p>Bank posting times vary by issuer (typically 5–7 business days).</p>`
        ),
      };

    default:
      return {
        subject: `Order update — ${orderNumber}`,
        html: wrapLayout(
          'Order status update',
          `<p>There is an update for order <strong>${orderNumber}</strong> (${escapeHtml(message.type)}).</p>`
        ),
      };
  }
}

export class NotificationDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotificationDeliveryError';
  }
}

export type EmailSenderFn = (
  params: SendTransactionalEmailParams
) => Promise<SendTransactionalEmailResult>;

/**
 * Production notification provider backed strictly by the configured Brevo / Resend HTTP API.
 * Never simulates delivery: throws if the channel is unsupported, unconfigured, or rejected.
 */
export class EmailNotificationProvider implements NotificationProvider {
  readonly name = 'transactional-email';
  private readonly sender: EmailSenderFn;

  constructor(sender: EmailSenderFn = sendTransactionalEmail) {
    this.sender = sender;
  }

  async send(message: NotificationMessage): Promise<NotificationResult> {
    if (message.channel !== 'EMAIL') {
      throw new NotificationDeliveryError(
        `Unsupported notification channel: ${message.channel}`
      );
    }

    const recipient = message.recipient?.trim();
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      throw new NotificationDeliveryError('Invalid notification recipient address');
    }

    const { subject, html } = renderOrderNotificationEmail(message);
    const result = await this.sender({
      to: recipient,
      subject,
      html,
      purpose: 'order notification',
    });

    if (!result.sent || result.provider === 'unconfigured') {
      throw new NotificationDeliveryError(
        'Transactional email provider is not configured; notification left pending'
      );
    }

    return {
      providerMessageId: result.providerMessageId ?? `${result.provider}_${message.id}`,
    };
  }
}
