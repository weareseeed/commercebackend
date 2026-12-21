# Change: Checkout idempotency key and read-only checkout preview `[HUMAN-LED]`

## Why
Two gaps affect agents that call the checkout API.

1. **Retries create duplicate intents.** `POST /v1/checkout-intents` has no
   client idempotency key. The Stripe call is idempotent
   (`checkout_intent_stripe_<id>`), but the request that creates the intent is
   not. An agent that retries after a timeout creates a second intent. Spend
   counting includes intents in `open` status, so a retry also counts twice
   toward `spendingLimitSignal` and, with `enforceSpendingLimit`, can
   push the buyer into `SPENDING_LIMIT_EXCEEDED`. For offer checkouts, the retry
   fails with `OFFER_ALREADY_CHECKED_OUT`, which hides that the first request
   succeeded.
   *Status: reproduced on `master` at `b8ccb60` (PostgreSQL 16.15, mock Stripe,
   sandbox mode). Details in `tasks.md`, task 1.*
2. **No way to ask "would this be approved?" without committing.** An agent
   learns the policy decision only after it creates an intent. That creates a
   row, may hold an offer in `checkout_pending`, counts toward spend, and for
   auto-approved checkouts creates a Stripe session. Agents need a side-effect-free
   answer first.

## What Changes
- **Idempotency key.** `POST /v1/checkout-intents` accepts an optional
  `Idempotency-Key` header. Same key and same body from the same buyer returns the
  original intent (HTTP 200, `Idempotent-Replayed: true`). Same key with a different
  body returns 422 `IDEMPOTENCY_KEY_REUSED`. No key means today's behavior.
- **Checkout preview.** New `POST /v1/checkout-intents/preview` returns the policy
  decision, reasons, amounts, and `spendingLimitSignal` that creation would
  produce right now. It writes nothing, takes no locks, and calls no external
  service. The result is a snapshot, not a promise.
- Both appear in the SDK and as MCP tools/parameters, with docs and discovery
  assets updated together.

## Impact
- Affected specs: `checkout-and-approval`, `protocols-and-mcp`.
- Code: `checkout.service.ts` (CODEOWNERS review), `checkout-intents.ts` route,
  `packages/schemas`, `packages/sdk-js`, `packages/mcp`.
- Prisma: one nullable column (`idempotencyKey`) and one unique index on
  `CheckoutIntent` (additive migration, no backfill). Part A only.
- Money path: preview extracts the decision logic that `createCheckoutIntent`
  also uses. The extraction must not change creation behavior.
- Not changed: Stripe flow, approval flow, policy rules, operator routes,
  auth model.
- Ships as two PRs: A (idempotency), then B (preview). They share no schema
  change and can be approved separately.

## Out of scope
- A preview token or reservation that locks the decision. That is a hold with
  expiry and inventory implications; it needs its own design.
- Idempotency on approve, reject, offers, or other endpoints.
- Signed receipts, policy hashes, or any third-party verifier hook.
