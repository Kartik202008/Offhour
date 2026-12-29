'use client';

import { MessageCircle } from 'lucide-react';
import { buildWhatsAppUrl } from '@/lib/whatsapp';

interface WhatsAppActionLinkProps {
  message: string;
  label: string;
  className?: string;
  ariaLabel?: string;
}

/**
 * Renders a safe click-to-chat WhatsApp link (target="_blank" rel="noopener noreferrer").
 * Returns null safely if NEXT_PUBLIC_WHATSAPP_NUMBER is not configured.
 */
export function WhatsAppActionLink({
  message,
  label,
  className,
  ariaLabel,
}: WhatsAppActionLinkProps) {
  const href = buildWhatsAppUrl({ message });
  if (!href) return null;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      aria-label={ariaLabel ?? `${label} (opens WhatsApp in a new tab)`}
    >
      <MessageCircle size={14} strokeWidth={1.5} aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}
