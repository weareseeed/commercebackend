# CommerceBackend Roadmap

CommerceBackend is Seeed LLC's open-source, agent-first commerce backend. The project is built around a direct agent-native marketplace foundation first, then connector imports and hosted operations after the money path is boring and auditable.

This roadmap is intentionally conservative. If a feature affects payments, inventory, fulfillment, customer data, or public claims, it needs tests, logs, and documentation before it is treated as shipped.

## Direction

- **Target user:** agent-framework builders: people building or integrating buyer and seller agents who want API-native commerce primitives, MCP/ACP/UCP access, and a sandbox they can try in minutes. Merchants are a later audience, reached through connectors.
- **Seeed's goal:** both an ecosystem/credibility play (open source, protocol leadership) and a revenue product (CommerceBackend Cloud, planned). The open-source launch comes first and must stand on its own.
- **Two launches:** Launch 1 is the public open-source release plus the hosted Stripe **test-mode** sandbox; Launch 2 is real-money operation / the Cloud, gated behind the money-path work. Launch 1 readiness, the checklist, approval gates, and Launch 2 entry criteria are in [`docs/launch/launch-readiness-plan.md`](docs/launch/launch-readiness-plan.md). The machine-readable spec and proposed changes are in [`openspec/`](openspec/).
- **Success metric:** to be chosen by the maintainers (candidates are listed in the launch plan). No target is set yet.

## Current status

### Shipped foundation — v0.1 through v0.3.0

CommerceBackend currently provides the open-source foundation for agents to list, discover, negotiate, and purchase through APIs.

What exists now:

- Fastify API server.
- PostgreSQL/Prisma system of record.
- Agent, listing, offer, offer history, checkout intent, order, and query-log models.
- Seller-agent listing flow.
- Buyer-agent search/discovery flow.
- Fixed-price checkout flow through Stripe Checkout.
- Offer negotiation flow with accepted terms, expiration checks, and checkout reuse protection.
- Stripe webhook-backed order creation and inventory decrement.
- Production guardrails around Stripe webhook signature verification.
- Structured critical logging for checkout persistence failures.
- JavaScript SDK/package structure.
- Agent-readable discovery files:
  - `/llms.txt`
  - `/llms-full.txt`
  - `/.well-known/commercebackend.json`
- Public discovery asset verification script.
- Production container image (multi-stage Docker) and a host-agnostic deploy
  runbook for Cloud Run and Railway (`docs/deploy/`), with migrate/seed-on-boot.
- Operational hardening: per-IP rate limiting (health/webhook exempt),
  configurable CORS allowlist, constant-time operator-key comparison, request
  body-size limits, and a strict registration/search abuse cap.
- Live hosted public sandbox at `https://api.commercebackend.com` (Stripe test
  mode), rate limits verified enforcing behind the proxy.
- Purchase policies with human-approval gating: checkout intents are evaluated
  against the buyer agent's policy before any Stripe session exists;
  `human_approval_required` intents are approved or rejected by an operator.
  The spending-limit check is a read-only signal by default. A policy can opt in to
  enforcement (`enforceSpendingLimit`), which sends an over-limit checkout to human
  approval. It never rejects a checkout automatically. (v0.3.0.)
- Read-only operator metrics (including `pendingApprovals`), dashboard, checkout event
  ledger endpoint and lookup, and a connector sync log view.
- Optional `Idempotency-Key` on checkout creation, and a read-only, non-binding
  checkout preview endpoint. (v0.3.0.)
- `PAYMENT_INVENTORY_CONFLICT` critical event when a payment completes after inventory
  is exhausted (no refund is issued).
- Working ACP and UCP adapters for a documented subset, and an MCP server
  (`packages/mcp`).
- Read-only, operator-triggered catalog import connectors for Shopify, Square,
  BigCommerce, and WooCommerce (fixture-driven; optional live mode against the
  operator's own sandbox/store).
- Per-agent reputation signal and an opt-in reputation-aware search ranking.
- Runnable buyer and negotiation examples; an incident runbook.
- Apache-2.0 license.

Current release:

- `v0.3.0` — MCP server, ACP/UCP adapters, read-only catalog connectors, operator
  dashboard, spending-limit signal and opt-in enforcement, `Idempotency-Key` and checkout
  preview, and a connection-pool fix for concurrent checkouts. Eight additive migrations.
- `v0.2.2` — public sandbox live on its own domain, containerized deploy path,
  and operational/abuse hardening (rate limiting, CORS, constant-time operator
  auth, body limits).
- `v0.2.1` — post-v0.2 hardening and discovery verification.

## v0.3 — Connector imports, search correctness, and controlled checkout design (largely shipped)

Status: purchase policy, approval states, the event-ledger endpoint, DB-level search, the connector abstraction, and the four connector spikes have shipped (see current status above). Opt-in spending-limit enforcement has shipped on `master`. Still open: approval expiry and operator notification, redirect checkout for imported storefronts, and connector sync scheduling. See `docs/product/policy-approval-design.md`.

Goal: let external commerce catalogs enter CommerceBackend while keeping the native agent marketplace model as the internal source of truth, and design the policy/approval layer agents need before money moves.

Planned work:

- Purchase-policy design for buyer agents: spending limits, listing/seller constraints, and human-approval thresholds.
- Approval-state checkout-intent design for `human_approval_required`, `human_approved`, and `human_rejected` flows.
- Checkout event ledger design for policy evaluation, approval, Stripe session creation, webhook completion, order creation, and inventory state transitions.
- Connector abstraction for imported catalogs.
- Initial Shopify connector spike.
- Initial Square connector spike.
- BigCommerce connector research.
- Canonical imported catalog model for merchant/product/variant data.
- Mapping from imported catalog items into agent-facing listings.
- Redirect checkout support for imported merchant storefronts where CommerceBackend does not own checkout.
- DB-level search/indexing to replace temporary in-memory listing scans.
- Search ranking and filtering documentation.
- Connector sync logs and failure states.

Non-goals for v0.3:

- Full tax engine.
- Refund/dispute engine.
- Stripe Connect payouts.
- Multi-seller carts.
- Finished merchant dashboard.

## v0.4 — Hosted sandbox and operator visibility (largely shipped)

Status: the hosted test-mode sandbox, rate limiting, health endpoint, sandbox docs, operator metrics, dashboard, and ledger endpoint have shipped. The dashboard now has a ledger lookup, a pending-approvals count, and a connector sync log view. Still open: a pending-approvals queue view and a measurable outside-builder success metric.

Goal: make CommerceBackend feel live to outside builders without asking them to become infrastructure operators first.

Planned work:

- Public test-mode demo API.
- Seeded buyer and seller agents.
- Seeded demo listings.
- Stripe test-mode checkout path.
- Purchase-policy demo showing bounded auto-approval vs. human approval required.
- Checkout event ledger for policy evaluation, approval, Stripe handoff, webhook completion, order creation, and inventory changes.
- Webhook receiver and replay guidance.
- Demo database reset policy.
- Rate limiting and abuse controls.
- Hosted API health endpoint.
- Public sandbox docs.
- Basic operator dashboard for:
  - agents
  - listings
  - offers
  - checkout intents
  - orders
  - query logs
  - critical payment-path events

Non-goals for v0.4:

- Real-money public marketplace operation.
- Seller payouts.
- Unrestricted public write access.
- Production merchant connector onboarding.

## v0.5 — Protocol adapters and agent integrations (in progress)

Status: ACP/UCP adapters, the MCP server (including negotiation tool parity and a read-only checkout preview), and runnable buyer/negotiation examples have shipped. Still open: agent evaluation fixtures and permission-model examples.

Goal: make CommerceBackend easier for agents and agent frameworks to consume without duplicating behavior across tools.

Planned work:

- Fuller ACP adapter implementation.
- Fuller UCP adapter implementation.
- ~~MCP server or adapter spike.~~ Shipped ahead of schedule: `packages/mcp` (`@commercebackend/mcp`), see `docs/api/mcp-tool-spec.md`.
- Agent skill kit refinements.
- Claude/Copilot/Cursor/Windsurf adapter maintenance.
- Runnable buyer-agent and seller-agent examples against the sandbox.
- Permission model examples for safe commerce actions.
- Agent evaluation fixtures for discovery, checkout approval, and failure handling.

## v0.6+ — Commercial infrastructure layer

Goal: turn the OSS foundation into a practical Seeed-operated platform without over-promising payment/compliance features.

Candidate work:

- CommerceBackend Cloud planning.
- Merchant dashboard.
- Connector hosting.
- Operational alerting and audit trails.
- Stripe Connect feasibility and compliance review.
- WTZON/event-ticketing vertical proof.
- Rogue Commerce human marketplace layer.
- Support workflow and SLA definition.

## Explicit limitations today

CommerceBackend v0.3.0 does not include:

- Refunds.
- Disputes.
- Tax calculation.
- Stripe Connect payouts.
- Shipping labels.
- Automatic or scheduled merchant connector sync, or imports from a third-party merchant's live store (operator-triggered, read-only imports exist).
- Auctions.
- Multi-seller carts.
- A production public marketplace with unrestricted real-money seller onboarding.

Those are not hidden features. They are roadmap items or deliberate non-goals until the supporting compliance, payment, and operational controls exist.

## Product principles

1. Agents are first-class users, not wrappers around human storefronts.
2. Payment paths must be boring, logged, and auditable.
3. Stripe terms and conditions define hard product boundaries.
4. ACP/UCP are adapters, not the internal data model.
5. Connector imports should feed the canonical model, not replace it.
6. Public claims must match shipped behavior.
7. Seeed LLC owns and maintains CommerceBackend; it is unrelated to Seeed Studio.
