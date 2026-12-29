/**
 * Pure WhatsApp click-to-chat (wa.me) helpers — zero paid Business API services.
 * Never invents a phone number: returns null whenever NEXT_PUBLIC_WHATSAPP_NUMBER
 * is missing or invalid so UI actions hide safely.
 */

export function normalizeWhatsAppNumber(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

export function getConfiguredWhatsAppNumber(): string | null {
  return normalizeWhatsAppNumber(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? null);
}

export function buildWhatsAppUrl(params: {
  number?: string | null;
  message: string;
}): string | null {
  const digits = normalizeWhatsAppNumber(
    params.number !== undefined ? params.number : process.env.NEXT_PUBLIC_WHATSAPP_NUMBER
  );
  if (!digits) return null;
  const text = params.message.trim();
  if (!text) return `https://wa.me/${digits}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function buildGeneralInquiryMessage(): string {
  return 'Hello OFFHOUR Concierge, I would like assistance with sizing, availability, or an order.';
}

export function buildProductInquiryMessage(params: {
  productName: string;
  productUrl: string;
  variantLabel?: string | null;
}): string {
  const lines = [
    'Hello OFFHOUR Concierge, I have an enquiry about this piece:',
    `Product: ${params.productName.trim()}`,
  ];
  if (params.variantLabel && params.variantLabel.trim()) {
    lines.push(`Selected Variant: ${params.variantLabel.trim()}`);
  }
  if (params.productUrl && params.productUrl.trim()) {
    lines.push(`Link: ${params.productUrl.trim()}`);
  }
  lines.push('Could you assist with sizing or availability?');
  return lines.join('\n');
}

export function buildBagInquiryMessage(itemCount: number): string {
  const countText = itemCount === 1 ? '1 piece' : `${itemCount} pieces`;
  return `Hello OFFHOUR Concierge, I have ${countText} in my shopping bag and would like assistance with sizing or checkout.`;
}

export function buildOrderInquiryMessage(orderNumber: string): string {
  return `Hello OFFHOUR Concierge, I would like assistance regarding my order ${orderNumber.trim()}.`;
}
