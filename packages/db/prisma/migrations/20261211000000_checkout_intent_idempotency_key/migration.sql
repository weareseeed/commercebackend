-- Optional client-supplied idempotency key for checkout-intent creation.
-- Additive: existing rows keep a NULL key, and PostgreSQL treats NULLs as
-- distinct in a unique index, so keyless intents are unaffected.
ALTER TABLE "CheckoutIntent" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "CheckoutIntent_buyerAgentId_idempotencyKey_key" ON "CheckoutIntent"("buyerAgentId", "idempotencyKey");
