-- Phase 3A.4.3.1: Prevent duplicate OPEN PaymentReconciliation rows across distinct webhook event IDs
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentReconciliation_open_dedupe_idx"
  ON "PaymentReconciliation" (
    "orderId",
    COALESCE("paymentId", ''),
    COALESCE("providerPaymentId", ''),
    "reason"
  )
  WHERE "status" = 'OPEN';
