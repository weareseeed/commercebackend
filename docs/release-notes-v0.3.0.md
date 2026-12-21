# CommerceBackend v0.3.0 — Protocols, Connectors, and a Controlled Checkout

CommerceBackend v0.3.0 lets agents reach CommerceBackend over MCP, ACP, and UCP,
lets operators import merchant catalogs, and makes checkout safer to retry and to
limit. It adds eight additive database migrations and no breaking API change.

## Highlights

- **MCP server.** `packages/mcp` (`@commercebackend/mcp`) exposes 16 tools: search,
  listings, the full offer negotiation set (create, accept, reject, counter,
  accept-counter, cancel), checkout, checkout preview, orders, fulfillment, agent
  profiles, and an operator-gated checkout event ledger. Spec:
  `docs/api/mcp-tool-spec.md`. The package is still private (not on npm).
- **ACP and UCP adapters** for a documented subset of each. The ACP adapter does not
  claim full or certified spec conformance, and "UCP" is CommerceBackend's own
  vendor-neutral mapping layer.
- **Catalog connectors.** Read-only, operator-triggered imports for Square, Shopify,
  BigCommerce, and WooCommerce. They run from fixtures by default and have an
  optional live mode against your own store. There is no automatic or scheduled sync.
- **Operator visibility.** A read-only dashboard with metrics (including
  `pendingApprovals`), a checkout event ledger lookup, and a connector sync log view.
- **Spending limit.** A purchase policy can carry a spending limit. By default it is a
  read-only `spendingLimitSignal`. With `enforceSpendingLimit: true`, an over-limit
  checkout goes to `human_approval_required` with reason `SPENDING_LIMIT_EXCEEDED`.
  Enforcement only adds human review: it never rejects a checkout and never approves
  one. `policyDecisionReasons` explains every human-approval decision.
- **Retry-safe checkout.** An optional `Idempotency-Key` header on
  `POST /v1/checkout-intents`. A retry with the same key and body returns the original
  intent (HTTP 200, `Idempotent-Replayed: true`) instead of creating a second intent
  that counts twice against the spending limit. The same key with a different body
  returns `422 IDEMPOTENCY_KEY_REUSED`.
- **Checkout preview.** `POST /v1/checkout-intents/preview` reports the policy
  decision, reasons, amount, and spending-limit signal that creation would produce. It
  creates nothing, takes no locks, and calls no Stripe API. The result is a snapshot
  (`binding: false`).
- **Reputation.** A read-only per-agent reputation signal, with opt-in
  reputation-aware search ranking (`rank_by_reputation`).
- **Concurrency fix.** Checkout creation read the purchase policy through the root
  database client inside its transaction, so each request needed two pool connections.
  With 12 or more concurrent checkouts on one listing, the default pool (about 9
  connections on a 4-CPU host) ran out and requests failed with HTTP 500
  ("Transaction already closed"). The policy is now read through the transaction
  client (#224).
- **Other.** Listing search runs in PostgreSQL. API keys use a per-record salt (legacy
  keys keep working). A `PAYMENT_INVENTORY_CONFLICT` critical event fires when a payment
  completes after inventory is exhausted; no refund is issued.

## Upgrade notes

- **Migrations.** Eight migrations apply, all additive (no drops, deletes, or updates):
  trigram search index, critical events, API-key salt, catalog connector tables,
  spending-limit signal, policy decision reasons, `enforceSpendingLimit`, and the
  nullable `CheckoutIntent.idempotencyKey` column with a unique index per buyer agent.
  The container image applies pending migrations on boot (`docs/deploy/`).
- **No breaking API change.** Without an `Idempotency-Key` header and with
  `enforceSpendingLimit` off, checkout behaves as in v0.2.2.
- **`/health` version** reports `0.3.0`.

## Known limits

- A replay that arrives while the first request is still creating its Stripe session
  can return `open` without a `checkoutUrl`. Retrying the same request shortly
  afterward returns the URL.
- Creating a checkout against an expired `pending` offer returns `OFFER_EXPIRED` but
  leaves the offer `pending`: the expiry write is rolled back with the transaction.
  This predates v0.3.0 and is unchanged.
- A very large burst of concurrent checkouts can still exhaust a small database pool.
  Size `connection_limit` on `DATABASE_URL` for your expected concurrency.

## Unchanged boundaries

- The hosted sandbox is Stripe test mode only.
- No Stripe Connect seller payouts.
- No refunds, disputes, tax calculation, shipping labels, auctions, or multi-seller
  carts.
- No automatic or scheduled connector sync, and no human-first marketplace UI.

## Verification

`pnpm verify` (lint, typecheck, build, and `NODE_ENV=test pnpm test`) passes with 384
tests. Against a real PostgreSQL 16 with the default pool, 8, 12, 20, and 40 concurrent
checkouts all returned `201` (three runs each), and an enforced spending limit
auto-approved exactly one of 12 concurrent requests.

CommerceBackend is owned and maintained by Seeed LLC. Seeed LLC is unrelated to
Seeed Studio.
