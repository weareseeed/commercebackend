-- Opt-in spending-limit enforcement on PurchasePolicy.
--
-- The new column defaults to false, so every existing policy keeps today's
-- behavior: the spending limit stays a read-only signal. When a policy sets
-- enforceSpendingLimit = true and a checkout would exceed the limit, checkout
-- creation moves the intent to human_approval_required. It never rejects.
ALTER TABLE "PurchasePolicy" ADD COLUMN "enforceSpendingLimit" BOOLEAN NOT NULL DEFAULT false;
