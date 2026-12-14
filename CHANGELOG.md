# Changelog

All notable changes to CommerceBackend are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions below have
git tags; release notes live in `docs/release-notes-*.md`.

CommerceBackend is owned and maintained by Seeed LLC. Seeed LLC is unrelated to
Seeed Studio.

## [Unreleased]

### Fixed

- Stripe Checkout Session creation failures are logged as structured
  `CHECKOUT_SESSION_CREATION_FAILED` records (error type, code, message, and
  request id). The log omits Stripe payloads, headers, and payment objects, and
  redacts API keys and customer payment data. The API still returns HTTP 500
  `CHECKOUT_CREATION_FAILED`.
- The production `Dockerfile` now builds the four catalog connector packages
  (`connector-square`, `-shopify`, `-bigcommerce`, `-woocommerce`) before the
  API. v0.3.0's API imports them, so the image build for v0.3.0 failed at
  `tsc` with `TS2307: Cannot find module '@commercebackend/connector-*'`.

## [0.3.0] - 2026-12-11

Agent protocols, merchant catalog imports, and a controlled checkout. Adds the MCP
server, ACP and UCP adapters, read-only catalog connectors, the operator dashboard,
spending-limit signal and opt-in enforcement, an `Idempotency-Key` for checkout
creation, a read-only checkout preview, and a fix for connection-pool exhaustion
under concurrent checkouts. Includes eight additive database migrations; the
container image applies them on boot. See
[`docs/release-notes-v0.3.0.md`](docs/release-notes-v0.3.0.md). PR numbers refer to
`weareseeed/commercebackend`.

### Added
- Optional `Idempotency-Key` header on `POST /v1/checkout-intents`. A retry with the
  same key and body returns the original intent (HTTP 200,
  `Idempotent-Replayed: true`) instead of creating a second one, so a retry is not
  counted twice toward the spending limit. The same key with a different body
  returns 422 `IDEMPOTENCY_KEY_REUSED`. Adds a nullable `CheckoutIntent.idempotencyKey`
  column with a unique index per buyer agent (additive migration). Without the
  header, behavior is unchanged.
- `POST /v1/checkout-intents/preview`: a read-only, non-binding preview of the policy
  decision, reasons, amount, and spending-limit signal that creation would produce.
  It creates nothing, takes no locks, and calls no Stripe API. SDK
  `previewCheckoutIntent` and MCP tool `commercebackend_preview_checkout_intent`
  (read-only); the MCP create tool and SDK `createCheckoutIntent` accept an idempotency key.
- Opt-in spending-limit enforcement: a purchase policy with `enforceSpendingLimit: true`
  sends an over-limit checkout to `human_approval_required` (reason
  `SPENDING_LIMIT_EXCEEDED`). It defaults to off, never auto-rejects, and
  requires a spending limit on the policy.
- Purchase-policy spending-limit signal on checkout intents (read-only, does not
  block checkout) (#179).
- `policyDecisionReasons` on checkout intents, explaining why human approval was
  required (informational) (#207).
- `PAYMENT_INVENTORY_CONFLICT` critical event and structured log when a payment
  completes after inventory is exhausted. No refund is issued (#207).
- `pendingApprovals` on `GET /v1/operator/metrics` and the operator dashboard
  (#207).
- Operator metrics endpoint and read-only operator dashboard (#153, #156).
- Checkout event ledger endpoint and dashboard lookup (#188, #203).
- Per-agent reputation signal and opt-in reputation-aware search ranking (#167,
  #199).
- MCP server (`packages/mcp`), ACP and UCP adapters for a documented subset
  (#151, #157, #158).
- Read-only catalog connectors for Square, Shopify, BigCommerce, and
  WooCommerce (#160, #165, #173, #184).
- Agent-to-agent negotiation example (#193) and an incident runbook (#168).
- Connector sync log view on the read-only operator dashboard (#212).
- MCP negotiation tool parity: `commercebackend_reject_offer`,
  `commercebackend_counter_offer`, `commercebackend_accept_counter_offer`, and
  `commercebackend_cancel_offer`, matching the existing `/v1/offers/:id/*`
  negotiation endpoints (#221).

### Changed
- Checkout creation reads the purchase policy through its transaction client. It
  previously used the root client inside the transaction, which took a second
  database connection per request; with 12 or more concurrent checkouts on one
  listing the connection pool ran out and requests failed with HTTP 500
  ("Transaction already closed"). No API or schema change.
- Listing search runs in PostgreSQL instead of an in-memory scan (#148).
- API keys use a per-record salt; legacy keys keep working (#155).
- Rate limiting is skipped under Vitest, and proxy trust is configurable through
  `TRUST_PROXY` (#147).

## [0.2.2] - 2026-08-10

Public sandbox live at `https://api.commercebackend.com` (Stripe test mode
only), containerized deploy path, and operational hardening: per-IP rate
limiting, configurable CORS allowlist, constant-time operator-key comparison,
request body-size limits, and a strict cap on registration and search. See
[`docs/release-notes-v0.2.2.md`](docs/release-notes-v0.2.2.md).

## [0.2.1] - 2026-05-26

Post-v0.2 hardening and discovery verification.

## [0.2.0] - 2026-05-24

Offers API for agent-native negotiation (offer, counteroffer, accept, reject,
cancel), checkout failure hardening, and agent discovery metadata. See
[`docs/release-notes-v0.2.0.md`](docs/release-notes-v0.2.0.md).

## [0.1.1] - 2026-05-24

Initial tagged release of the agent-commerce loop. No release notes were
written for this tag.
