-- Phase 3B.2: Additive ProductVariant soft-deactivation & InventoryAdjustment audit log

CREATE TYPE "InventoryAdjustmentReason" AS ENUM (
  'MANUAL_ADJUSTMENT',
  'RESTOCK_REFUND',
  'DAMAGE',
  'RETURN',
  'INITIAL_STOCK'
);

ALTER TABLE "ProductVariant"
  ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "InventoryAdjustment" (
  "id" TEXT NOT NULL,
  "variantId" TEXT NOT NULL,
  "actorId" TEXT,
  "delta" INTEGER NOT NULL,
  "previousStock" INTEGER NOT NULL,
  "newStock" INTEGER NOT NULL,
  "reason" "InventoryAdjustmentReason" NOT NULL,
  "note" TEXT,
  "refundId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "InventoryAdjustment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryAdjustment_newStock_nonnegative_check" CHECK ("newStock" >= 0),
  CONSTRAINT "InventoryAdjustment_variantId_fkey"
    FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "InventoryAdjustment_refundId_variantId_key"
  ON "InventoryAdjustment"("refundId", "variantId");
CREATE INDEX "InventoryAdjustment_variantId_createdAt_idx"
  ON "InventoryAdjustment"("variantId", "createdAt");
CREATE INDEX "InventoryAdjustment_refundId_idx"
  ON "InventoryAdjustment"("refundId");
