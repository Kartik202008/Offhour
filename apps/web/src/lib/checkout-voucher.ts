/**
 * Computes any unused voucher balance (in paise) that will be permanently forfeited
 * because the backend marks the entire voucher `isUsed: true` on redemption
 * (`discountAmount = Math.min(voucher.amount, subtotal)`).
 * Returns 0 when no voucher is applied, when it provides a partial discount,
 * or when it matches the subtotal exactly.
 */
export function getForfeitedVoucherAmount(
  voucherAmountPaise: number | null | undefined,
  subtotalPaise: number
): number {
  if (!voucherAmountPaise || voucherAmountPaise <= 0) return 0;
  const safeSubtotal = Math.max(0, subtotalPaise);
  return Math.max(0, voucherAmountPaise - safeSubtotal);
}
