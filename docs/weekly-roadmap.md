# CommerceBackend Weekly Roadmap

A Friday-cadence backlog so development keeps moving. Each item is scoped to
roughly one focused day. The automated Friday routine (and any contributor)
should **take the top unchecked, non–human-led item**, implement it on a branch
with tests, and open a PR for review. Nothing merges without a code-owner
review (branch protection stays in force).

This complements the phase-level [`ROADMAP.md`](../ROADMAP.md); this file is the
executable, ordered version.

## North Star

**Goal: make CommerceBackend the most advanced agent-first commerce backend in
existence** — the default place autonomous agents discover products, negotiate,
transact, and fulfill, with primitives no human-first store retrofits well.

Two principles keep that a real target and not a slogan:

1. **Earned, not claimed.** "Most advanced" is proven by shipped, tested,
   verifiable capabilities — never by marketing copy ahead of the code. Public
   claims must match shipped behavior (this is why we verify limits actually
   enforce, not just that they deploy).
2. **The money path is human-led.** Refunds, disputes, payouts, tax, and
   real-money processing get deliberate design and explicit owner approval —
   never an autonomous change. "Advanced" there means correct and auditable.

Every weekly item should ladder up to one of these long-horizon epics:

- **Protocol leadership** — production ACP and UCP adapters and a first-class
  MCP server, so any agent framework can plug in natively.
- **Merchant reach** — connector imports (Shopify, Square, BigCommerce,
  WooCommerce) that turn real catalogs into agent-shoppable listings via a
  canonical model.
- **Agent-native primitives** — purchase policies and budgets, negotiation,
  human-approval and delegation guardrails, provenance and audit trails, agent
  identity and reputation.
- **Search & discovery at scale** — DB, then semantic/vector search and ranking
  so agents find the right offer, not just a matching string.
- **Operational credibility** — observability, metrics, abuse controls, a
  checkout event ledger, an operator dashboard, and incident runbooks.
- **Proven reliability** — SDKs, skill kit, runnable examples, and evaluation
  fixtures that demonstrate agents completing discovery → negotiate → checkout →
  fulfill → failure-handling end to end.
- **Trustworthy money path** `[HUMAN-LED]` — refunds, disputes, Stripe Connect
  payouts, and tax, designed carefully and auditable.
- **Marketplace maturity** — multi-seller, multi-currency, and platform
  economics as the model hardens.

## Working rules for the Friday routine

1. Pick the **topmost unchecked item that is not tagged `[HUMAN-LED]`**.
2. Small, reviewable PR. Include a test plan and run `pnpm lint`, `pnpm
   typecheck`, `pnpm build`, and `NODE_ENV=test pnpm test` before handoff.
3. **Do not** implement `[HUMAN-LED]` items autonomously. They touch the money
   path or need a human design decision (see AGENTS.md money-path guardrails).
   If the top item is `[HUMAN-LED]`, skip to the next buildable one and leave a
   note that the human-led item is blocking.
4. Never merge; never change branch protection, DNS, secrets, or production
   settings. Open the PR and request review.
5. If an item is bigger than a day, ship a coherent first slice and check off a
   sub-task, leaving the rest.
6. When agent-facing behavior changes, update `agent-skill-kit/`, `prompts/`,
   `llms.txt`, `llms-full.txt`, and `.well-known/commercebackend.json` in the
   same PR.
7. After opening the PR, check the box here (in the same PR) and add the PR
   link.
8. **Keep the backlog full.** If fewer than 3 unchecked, buildable items remain,
   propose new ones drawn from the North Star epics (with a one-line _DoD_) and
   append them to the backlog in the same PR — the pipeline should never run dry.
9. **Ping when blocked.** If work can't proceed — the buildable backlog is
   exhausted, checks can't be made to pass, the top item needs a human decision,
   or the next priority is `[HUMAN-LED]` — do not fail silently. Open (or update)
   a GitHub issue titled `[weekly-routine] needs input: …` that mentions
   `@rsaer` with the specific decision or help needed, and stop.

## Backlog (ordered)

- [x] **1. Rate-limit & proxy hardening polish.** Gate the rate limiter off for
  any vitest run (check `VITEST` as well as `NODE_ENV==='test'`); make proxy
  trust configurable via a `TRUST_PROXY` env (default on) instead of a hardcoded
  `true`; document both. _DoD:_ tests green with and without `NODE_ENV`; env
  documented in README + `.env.example`. — [#147](https://github.com/weareseeed/commercebackend/pull/147)
- [x] **2. DB-level listing search.** Replace the in-memory 1000-row scan
  (`search.service.ts`) with a PostgreSQL query (trigram/`ILIKE` or `tsvector`),
  keeping the pluggable provider interface and current scoring semantics; add
  the needed index via a Prisma migration. _DoD:_ existing search tests pass,
  new tests for ranking/pagination, no full-table in-memory load. — [#148](https://github.com/weareseeed/commercebackend/pull/148)
- [x] **3. MCP server.** Implement a minimal MCP server exposing search /
  listing / offer / checkout tools that map to the native API, matching
  `docs/api/mcp-tool-spec.md`. New workspace package + tests + usage docs; wire
  it into discovery assets. _DoD:_ an MCP client can list tools and run a search
  against the sandbox. — [#151](https://github.com/weareseeed/commercebackend/pull/151)
- [x] **4. Operator visibility endpoint.** Add a read-only, operator-gated
  counts/metrics endpoint (agents, listings, offers, checkout intents, orders,
  query logs, `CHECKOUT_PERSISTENCE_FAILED` events) as groundwork for the v0.4
  dashboard. _DoD:_ endpoint returns live counts; operator-auth enforced; tests. — [#153](https://github.com/weareseeed/commercebackend/pull/153)
- [x] **5. Per-record salt for API-key hashing.** Add a per-key salt column +
  migration; keep verifying existing keys (backward compatible). _DoD:_ old and
  new keys both authenticate; tests cover both paths. (Security, non-Stripe.) — [#155](https://github.com/weareseeed/commercebackend/pull/155)
- [x] **6. Real ACP adapter.** Turn the `protocol-acp` stub into a working
  inbound/outbound mapping with an API entry point; document supported subset.
  _DoD:_ round-trip mapping tests; clearly-labeled unsupported fields. — [#157](https://github.com/weareseeed/commercebackend/pull/157)
- [x] **7. Real UCP adapter.** Same treatment for `protocol-ucp`. — [#158](https://github.com/weareseeed/commercebackend/pull/158)
- [x] **8. Connector abstraction + Shopify import spike (read-only).** Canonical
  imported-catalog model + a read-only Shopify catalog import that maps into
  agent-facing listings, with a sync log and failure states. May span two
  Fridays — ship the model + import first. _DoD:_ a Shopify catalog fixture
  imports into listings; sync log records outcome. — [#165](https://github.com/weareseeed/commercebackend/pull/165)
- [x] **9. Square connector spike (read-only).** As above, for Square catalog.
- [x] **10. Read-only operator dashboard.** Minimal admin views over the counts
  from item 4 (agents, listings, offers, orders, query logs, critical events).
  _DoD:_ operator can inspect sandbox state in a browser. — [#156](https://github.com/weareseeed/commercebackend/pull/156)
- [x] **11. Agent reputation signal (read-only).** Compute a per-agent
  reputation summary (completed vs. failed checkouts, offer acceptance rate)
  surfaced on the existing agent lookup path, groundwork for future
  purchase-policy trust checks. _DoD:_ endpoint/response returns the computed
  signal for a seeded agent; tests cover the calculation. — [#167](https://github.com/weareseeed/commercebackend/pull/167)
- [x] **12. Incident runbook doc.** Write a first incident-response runbook
  covering `CHECKOUT_PERSISTENCE_FAILED` and other critical events surfaced by
  the operator metrics endpoint: what to check, who to page, and rollback
  steps. _DoD:_ `docs/operations/incident-runbook.md` exists and is linked from
  `AGENTS.md`. — [#168](https://github.com/weareseeed/commercebackend/pull/168)
- [x] **13. BigCommerce connector spike (read-only).** Same treatment as the
  Square (item 9) and Shopify (item 8) spikes: map a BigCommerce-shaped
  catalog product onto the existing canonical imported-catalog shape and
  import it via the existing sync-log endpoints. _DoD:_ a BigCommerce catalog
  fixture imports into listings using the same `/v1/connectors/*/sync`
  pattern; sync log records outcome. — [#173](https://github.com/weareseeed/commercebackend/pull/173)
- [x] **14. Purchase-policy & budget primitive (read-only enforcement scaffold).**
  Groundwork for the agent-native primitives epic: a `PurchasePolicy` read
  path (already modeled in Prisma) gains a computed "would this checkout
  violate the buyer's spending limit?" check, surfaced read-only on the
  checkout-intent creation path without blocking checkout yet. _DoD:_ endpoint
  or response field reports a policy violation signal for a seeded buyer
  policy + checkout amount; tests cover under/at/over-limit cases. — [#179](https://github.com/weareseeed/commercebackend/pull/179)
- [x] **15. WooCommerce connector spike (read-only).** Completes the
  Merchant reach epic's initial connector set: same treatment as the Square
  (item 9), Shopify (item 8), and BigCommerce (item 13) spikes, mapping a
  WooCommerce REST API (`wp-json/wc/v3/products`) product onto the existing
  canonical imported-catalog shape. _DoD:_ a WooCommerce catalog fixture
  imports into listings using the same `/v1/connectors/*/sync` pattern; sync
  log records outcome. — [#184](https://github.com/weareseeed/commercebackend/pull/184)
- [x] **16. Checkout event ledger endpoint (read-only).** Groundwork for the
  Operational credibility epic's "checkout event ledger": an append-only,
  operator-gated endpoint listing checkout-intent state transitions (created,
  paid, fulfillment updated, `CHECKOUT_PERSISTENCE_FAILED`) already producible
  from existing tables, exposed for audit without changing checkout behavior.
  _DoD:_ endpoint returns an ordered transition history for a seeded checkout
  intent; operator-auth enforced; tests. — [#188](https://github.com/weareseeed/commercebackend/pull/188)
- [x] **17. Agent-to-agent negotiation example.** Groundwork for the Proven
  reliability epic: a runnable `examples/agent-negotiation-flow` walking a
  buyer and seller agent through offer → counteroffer → accept using the
  existing offers API end to end, mirroring `examples/agent-buyer-flow`.
  _DoD:_ the example runs against the sandbox and completes a checkout from a
  negotiated (non-listed-price) offer; documented in the example's own
  README. — [#193](https://github.com/weareseeed/commercebackend/pull/193)
- [x] **18. Reputation-aware search ranking signal (read-only, groundwork).**
  Groundwork for the Search & discovery at scale epic: extend the DB-level
  search (item 2) to surface each result's existing per-agent reputation
  signal (item 11, `GET /v1/agents/:id`) alongside it, and support an
  opt-in query parameter that re-ranks results to favor higher-reputation
  sellers without changing default ordering. _DoD:_ search results include a
  `sellerReputationScore` field; an opt-in ranking parameter changes result
  order in a seeded test case with mixed-reputation sellers; default
  (no-parameter) ordering is unchanged; tests cover both modes. — [#199](https://github.com/weareseeed/commercebackend/pull/199)
- [x] **19. Operator dashboard: checkout event ledger view (read-only).**
  Groundwork for the Operational credibility epic: extend the read-only
  operator dashboard (item 10) with a page that looks up a checkout intent
  by id and renders the ordered event list from the new ledger endpoint
  (item 16), for support/audit workflows without a raw API call. _DoD:_ the
  operator dashboard can look up a seeded checkout intent by id and display
  its transition history; tests cover the lookup. — [#203](https://github.com/weareseeed/commercebackend/pull/203)
- [x] **20. Agent reputation signal exposed via MCP (read-only).** Groundwork
  for the Protocol leadership epic: expose the existing per-agent reputation
  signal (item 11, `GET /v1/agents/:id`) as an MCP resource/tool in
  `packages/mcp` so MCP clients have parity with the native API, matching
  `docs/api/mcp-tool-spec.md` conventions. _DoD:_ an MCP client can fetch the
  reputation signal for a seeded agent id; tests cover the tool. — [#210](https://github.com/weareseeed/commercebackend/pull/210)
- [x] **21. Operator dashboard: connector sync log view (read-only).**
  Groundwork for the Operational credibility and Merchant reach epics:
  extend the read-only operator dashboard (item 10) with a page listing
  `CatalogSyncLog` rows (status, connector, seller, timestamps) across the
  Square/Shopify/BigCommerce/WooCommerce connectors (items 8, 9, 13, 15), so
  an operator can audit import outcomes without a raw API call. _DoD:_ the
  operator dashboard lists seeded sync logs across at least two connectors,
  newest first; tests cover the view. — [#212](https://github.com/weareseeed/commercebackend/pull/212)
- [x] **22. Checkout event ledger exposed via MCP (read-only).** Groundwork
  for the Protocol leadership epic: expose the existing checkout event
  ledger endpoint (item 16, operator-gated) as an MCP resource/tool in
  `packages/mcp` so MCP clients have parity with the native API, matching
  `docs/api/mcp-tool-spec.md` conventions. _DoD:_ an MCP client can fetch the
  ordered transition history for a seeded checkout intent id; tests cover
  the tool. — [#216](https://github.com/weareseeed/commercebackend/pull/216)
- [x] **23. MCP negotiation tool parity (counter, reject, cancel, accept-counter).**
  Groundwork for the Protocol leadership epic: `packages/mcp` exposes
  `create_offer` and `accept_offer` but not the rest of the negotiation
  surface (`/v1/offers/:id/counter`, `/reject`, `/cancel`,
  `/accept-counter`), so an MCP-only client cannot complete the flow
  `examples/agent-negotiation-flow` demonstrates over raw HTTP. Add the
  missing MCP tools mapping to those existing endpoints. _DoD:_ an MCP
  client can run offer → counter → accept-counter → checkout entirely
  through MCP tools; tests cover each new tool. — [#221](https://github.com/weareseeed/commercebackend/pull/221)
- [ ] **24. Multi-currency search availability signal (read-only).** Groundwork
  for the Marketplace maturity epic: `POST /v1/search` with a
  `filters.currency` that doesn't match any active listing silently returns
  zero results, giving a buyer agent no signal to try a different currency.
  Add a read-only `availableCurrencies` field to the search response
  listing the distinct currencies among listings matching the query/other
  filters before the currency filter is applied. _DoD:_ search response
  includes `availableCurrencies` reflecting matched listings' currencies;
  tests cover single- and multi-currency catalogs.

- [x] **25. Contributor and release docs.** Launch readiness (see
  `docs/launch/launch-readiness-plan.md`): add `CONTRIBUTING.md`,
  `CODE_OF_CONDUCT.md`, and `CHANGELOG.md` matching the repo's actual workflow
  (checks, CODEOWNERS, approval boundaries). _DoD:_ files exist, are linked
  from the README, and describe only behavior that exists. — #209
- [ ] **26. Agent evaluation fixtures.** Proven reliability epic: fixtures that
  let an agent framework verify discovery, approval-required checkout, and
  failure handling against the sandbox or mock mode. _DoD:_ runnable fixtures
  plus docs; tests cover each scenario.
- [ ] **27. Sandbox success-metric counters (read-only).** After the
  maintainers pick the Launch 1 metric (`openspec/changes/sandbox-success-metric`),
  expose the needed counters on operator metrics. Blocked on that decision;
  skip until it is recorded.
- [ ] **28. Draft v0.3 release notes (docs only; do not publish or tag).**
  _DoD:_ `docs/release-notes-v0.3.0.md` summarizing shipped behavior since
  v0.2.2, with explicit limitations, verified against code.

## Human-led (design + human review first — do NOT auto-build)

These are fenced off from the Friday routine because they touch payments,
compliance, or irreversible product decisions.

- **`[HUMAN-LED]` `payment_inventory_conflict` policy.** Funds can be captured
  when inventory is exhausted at webhook time (`orders.service.ts`), with no
  auto-refund today. Decide: auto-refund via Stripe vs. manual review queue.
  Refunds are a Stripe money-path feature and need a dedicated plan + review.
  **Decided:** detect first (done: `PAYMENT_INVENTORY_CONFLICT` critical event,
  counted on operator metrics), then an operator-triggered refund before any
  real-money step (`openspec/changes/inventory-conflict-operator-refund`).
  Unattended auto-refund is not planned; refunds stay human-triggered.
- **`[HUMAN-LED]` Approval hardening** (spending-limit enforcement, approval
  expiry, append-only `CheckoutEvent` table, operator notification). Design in
  `docs/product/policy-approval-design.md`; change in
  `openspec/changes/approval-hardening`.
- **`[HUMAN-LED]` Publish `@commercebackend/sdk-js` and `@commercebackend/mcp`**
  (`openspec/changes/publish-agent-packages`). External and hard to reverse.
- **`[HUMAN-LED]` Stripe Connect payouts** feasibility + compliance review.
- **`[HUMAN-LED]` Tax calculation** engine.
- **`[HUMAN-LED]` Major dependency migrations** (Stripe, Prisma, Fastify, Zod,
  TypeScript) — per AGENTS.md, never routine.
- **`[HUMAN-LED]` Promoting real-money processing** or unrestricted public
  write access — requires explicit owner approval and DNS/secret changes.

## Done

Completed items move here with their PR link (newest first).

- Public sandbox live at `https://api.commercebackend.com` (TLS, per-IP rate
  limiting verified enforcing) — #135–#139.
