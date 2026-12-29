import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';

export const VOUCHER_RATE = 0.07;
export const VOUCHER_TTL_DAYS = 90;
const VOUCHER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateVoucherCode(): string {
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += VOUCHER_ALPHABET[crypto.randomInt(0, VOUCHER_ALPHABET.length)];
  }
  return `OFF7-${suffix}`;
}

export interface RewardOrderSnapshot {
  id: string;
  userId: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: string;
  subtotalAmount?: number | null;
  totalAmount: number;
  currency: string;
}

/**
 * Determines whether an order qualifies for a usable 7% reward voucher:
 *  - Zero-total orders (paid completely by voucher) never earn another reward voucher.
 *  - Refunded orders never qualify.
 *  - ONLINE orders qualify strictly at PAYMENT_CONFIRMED or FULFILLED (payment captured).
 *  - COD orders qualify strictly at FULFILLED (order accepted, stock decremented, shipped).
 */
export function isOrderEligibleForRewardVoucher(order: {
  status: string;
  paymentStatus: string;
  paymentMethod?: string;
  totalAmount: number;
}): boolean {
  if (order.totalAmount <= 0) return false;
  if (order.paymentStatus === 'REFUNDED' || order.status === 'REFUNDED') return false;
  if (order.status === 'CANCELLED') return false;
  if (order.paymentMethod === 'COD') {
    return order.status === 'FULFILLED';
  }
  return (
    (order.status === 'PAYMENT_CONFIRMED' || order.status === 'FULFILLED') &&
    order.paymentStatus === 'SUCCESS'
  );
}

/**
 * Defense-in-depth eligibility check for any voucher (including legacy rows).
 * If a voucher originated from an order, that source order must currently qualify.
 */
export async function isVoucherSourceOrderEligible(
  client: Prisma.TransactionClient | typeof import('./db.js').db,
  sourceOrderId: string | null
): Promise<boolean> {
  if (!sourceOrderId) return true;
  const sourceOrder = await client.order.findUnique({
    where: { id: sourceOrderId },
    select: {
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      totalAmount: true,
    },
  });
  if (!sourceOrder) return false;
  return isOrderEligibleForRewardVoucher(sourceOrder);
}

/**
 * Idempotently issues a 7% reward voucher for a qualifying order.
 * Must be called strictly inside a transaction AFTER payment capture (ONLINE)
 * or fulfillment/stock deduction (COD).
 */
export async function issueRewardVoucherForOrder(
  tx: Prisma.TransactionClient,
  order: RewardOrderSnapshot,
  now: Date = new Date()
) {
  if (!isOrderEligibleForRewardVoucher(order)) {
    return null;
  }

  const existing = await tx.voucher.findUnique({
    where: { sourceOrderId: order.id },
  });
  if (existing) {
    return existing;
  }

  const baseAmount = order.subtotalAmount ?? order.totalAmount;
  const rewardAmount = Math.floor(baseAmount * VOUCHER_RATE);
  if (rewardAmount <= 0) {
    return null;
  }

  const voucherExpiry = new Date(now.getTime() + VOUCHER_TTL_DAYS * 24 * 60 * 60 * 1000);
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidateCode = generateVoucherCode();
    const collision = await tx.voucher.findUnique({ where: { code: candidateCode } });
    if (!collision) {
      return tx.voucher.create({
        data: {
          code: candidateCode,
          userId: order.userId,
          sourceOrderId: order.id,
          amount: rewardAmount,
          currency: order.currency,
          expiresAt: voucherExpiry,
        },
      });
    }
  }
  return null;
}

/**
 * Revokes an unused reward voucher that was issued for an order when that order
 * is cancelled, expires, or is fully refunded. Preserves the row & unique sourceOrderId
 * so it can never be re-issued or reused.
 */
export async function revokeUnusedIssuedVoucherForOrder(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<boolean> {
  const res = await tx.voucher.updateMany({
    where: {
      sourceOrderId: orderId,
      isUsed: false,
      expiresAt: { gt: new Date(0) },
    },
    data: { expiresAt: new Date(0) },
  });
  return res.count > 0;
}

/**
 * Restores a previously earned voucher that was applied to an unpaid order when
 * that order is cancelled or expires, ONLY if:
 *  - it has not naturally expired,
 *  - it did not originate from the cancelled order itself, AND
 *  - its source order is still eligible for reward vouchers.
 * If the source order is cancelled, unpaid/expired, or fully refunded, the voucher
 * is kept un-restored and marked revoked/expired (expiresAt = epoch 0).
 */
export async function restoreRedeemedVoucherForOrder(
  tx: Prisma.TransactionClient,
  orderId: string,
  now: Date = new Date()
): Promise<number> {
  const candidates = await tx.voucher.findMany({
    where: {
      usedOrderId: orderId,
      isUsed: true,
      expiresAt: { gt: now },
      OR: [{ sourceOrderId: null }, { sourceOrderId: { not: orderId } }],
    },
    select: { id: true, sourceOrderId: true },
  });

  let restored = 0;
  for (const candidate of candidates) {
    const eligible = await isVoucherSourceOrderEligible(tx, candidate.sourceOrderId);
    if (!eligible) {
      await tx.voucher.updateMany({
        where: { id: candidate.id, usedOrderId: orderId, isUsed: true },
        data: { expiresAt: new Date(0) },
      });
      continue;
    }

    const updated = await tx.voucher.updateMany({
      where: {
        id: candidate.id,
        usedOrderId: orderId,
        isUsed: true,
        expiresAt: { gt: now },
      },
      data: {
        isUsed: false,
        usedAt: null,
        usedOrderId: null,
      },
    });
    restored += updated.count;
  }

  return restored;
}
