'use client';

import { buildWhatsAppUrl } from '@/lib/whatsapp';

interface WhatsAppActionLinkProps {
  message: string;
  label: string;
  className?: string;
  ariaLabel?: string;
}

/**
 * Renders a safe click-to-chat WhatsApp link with the official green WhatsApp emblem.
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
      style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}
    >
      <svg
        viewBox="0 0 32 32"
        width="17"
        height="17"
        fill="none"
        aria-hidden="true"
        style={{ flexShrink: 0 }}
      >
        <circle cx="16" cy="16" r="15" fill="#25D366" />
        <path
          d="M16.02 6.8c-5.05 0-9.15 4.05-9.15 9.05 0 1.76.51 3.47 1.48 4.94L6.9 25.1l4.47-1.44a9.22 9.22 0 0 0 4.65 1.25c5.05 0 9.15-4.05 9.15-9.06 0-5-4.1-9.05-9.15-9.05Z"
          stroke="#FFFFFF"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M13.45 11.7c-.2-.45-.41-.46-.6-.47h-.51c-.18 0-.47.07-.72.34-.25.27-.94.92-.94 2.24 0 1.32.96 2.59 1.1 2.77.13.18 1.86 2.97 4.6 4.04 2.28.89 2.74.71 3.23.67.49-.04 1.59-.65 1.82-1.27.22-.63.22-1.16.16-1.27-.07-.11-.25-.18-.51-.31-.27-.13-1.59-.78-1.84-.87-.25-.09-.43-.13-.6.13-.18.27-.69.87-.85 1.05-.16.18-.31.2-.58.07-.27-.13-1.14-.42-2.16-1.33-.8-.7-1.34-1.58-1.5-1.84-.16-.27-.02-.42.12-.55.12-.12.27-.31.4-.47.13-.16.18-.27.27-.45.09-.18.04-.34-.02-.47-.07-.13-.59-1.45-.83-1.97Z"
          fill="#FFFFFF"
        />
      </svg>
      <span>{label}</span>
    </a>
  );
}
