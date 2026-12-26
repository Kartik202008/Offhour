-- Additive migration: Add optional mrpPrice (in paise) to Product for automatic discount display

ALTER TABLE "Product"
  ADD COLUMN "mrpPrice" INTEGER;

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_mrpPrice_nonnegative_check"
  CHECK ("mrpPrice" IS NULL OR "mrpPrice" >= 0);
