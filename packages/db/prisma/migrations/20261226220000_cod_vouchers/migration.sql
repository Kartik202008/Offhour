-- Additive migration: Cash on Delivery (COD) & 7% Next-Order Reward Vouchers

CREATE TYPE "PaymentMethod" AS ENUM ('ONLINE', 'COD');

ALTER TABLE "Order"
  ADD COLUMN "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'ONLINE',
  ADD COLUMN "subtotalAmount" INTEGER,
  ADD COLUMN "discountAmount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "appliedVoucherCode" TEXT;

CREATE TABLE "Voucher" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "sourceOrderId" TEXT,
  "amount" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "isUsed" BOOLEAN NOT NULL DEFAULT false,
  "usedAt" TIMESTAMP(3),
  "usedOrderId" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "Voucher_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Voucher_amount_nonnegative_check" CHECK ("amount" >= 0),
  CONSTRAINT "Voucher_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "Voucher_code_key" ON "Voucher"("code");
CREATE UNIQUE INDEX "Voucher_sourceOrderId_key" ON "Voucher"("sourceOrderId");
CREATE INDEX "Voucher_userId_isUsed_idx" ON "Voucher"("userId", "isUsed");
CREATE INDEX "Voucher_code_idx" ON "Voucher"("code");
