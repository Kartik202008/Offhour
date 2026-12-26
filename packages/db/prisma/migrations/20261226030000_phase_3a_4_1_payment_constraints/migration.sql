-- Phase 3A.4.1: Additive payment uniqueness & financial integrity CHECK constraints

-- Ensure partial unique index exists (idempotent; allows multiple PENDING/FAILED attempts,
-- while guaranteeing at most one SUCCESS payment per Order).
CREATE UNIQUE INDEX IF NOT EXISTS "Payment_one_success_per_order_idx"
  ON "Payment"("orderId")
  WHERE "status" = 'SUCCESS';

-- Enforce non-negative physical stock and order totals, and strictly positive payments/refunds.
ALTER TABLE "ProductVariant"
  ADD CONSTRAINT "ProductVariant_stock_nonnegative_check" CHECK ("stock" >= 0);

ALTER TABLE "Order"
  ADD CONSTRAINT "Order_totalAmount_nonnegative_check" CHECK ("totalAmount" >= 0);

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_amount_positive_check" CHECK ("amount" > 0);

ALTER TABLE "Refund"
  ADD CONSTRAINT "Refund_amount_positive_check" CHECK ("amount" > 0);
