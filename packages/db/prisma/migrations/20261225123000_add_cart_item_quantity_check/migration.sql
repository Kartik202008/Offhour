-- Phase 3A.2 hardening: Add CHECK constraint on CartItem.quantity
-- Ensures quantity is between 1 and 10 inclusive at the database level.
-- Additive only: no existing tables or columns modified.

ALTER TABLE "CartItem"
ADD CONSTRAINT "CartItem_quantity_check"
CHECK ("quantity" >= 1 AND "quantity" <= 10);
