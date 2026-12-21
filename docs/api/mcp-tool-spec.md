# CommerceBackend MCP Tool Spec

**Status:** implemented in [`packages/mcp`](../../packages/mcp) (`@commercebackend/mcp`)  
**Owner:** Seeed LLC  
**Maintainer:** Joshua / Seeed AI Operations

This document defines the first Model Context Protocol (MCP) tool surface for CommerceBackend. It exists so coding agents can implement a small MCP server without inventing tool names, auth behavior, or safety boundaries.

CommerceBackend is owned and maintained by Seeed LLC. Seeed LLC is unrelated to Seeed Studio.

---

## Goals

- Let MCP-aware AI agents operate CommerceBackend through stable tools instead of hand-written REST calls.
- Keep the MCP server as a thin adapter over the existing HTTP API.
- Preserve CommerceBackend's current limits and Stripe-sensitive safety boundaries.
- Make tool behavior explicit enough for coding agents to implement and test.

## Non-goals for the first MCP server

- No autonomous public posting or external promotion.
- No Stripe Connect payouts, refunds, disputes, tax calculation, shipping labels, or merchant connectors.
- No hidden policy override tool.
- No storage of raw API keys outside the user's MCP client configuration.

---

## Runtime configuration

Recommended package name:

```text
@commercebackend/mcp
```

Required environment variables:

| Variable                  | Description                                        |
| ------------------------- | -------------------------------------------------- |
| `COMMERCEBACKEND_API_URL` | Base API URL, for example `http://localhost:4000`. |
| `COMMERCEBACKEND_API_KEY` | Bearer key for an existing CommerceBackend agent.  |

Optional environment variables:

| Variable                           | Description                                                                             |
| ---------------------------------- | --------------------------------------------------------------------------------------- |
| `COMMERCEBACKEND_DEFAULT_CURRENCY` | Default ISO currency code for examples; default `usd`.                                  |
| `COMMERCEBACKEND_DRY_RUN`          | When `true`, validate inputs and describe intended calls without changing server state. |
| `COMMERCEBACKEND_OPERATOR_API_KEY` | Operator key for operator-gated tools (currently `commercebackend_get_checkout_event_ledger`), sent as `X-Operator-Key`. Distinct from `COMMERCEBACKEND_API_KEY`. Only needed for those tools. |

Authentication rule: every tool that calls protected CommerceBackend endpoints must send:

```text
Authorization: Bearer $COMMERCEBACKEND_API_KEY
```

Never log raw API keys.

---

## Tool set

### `commercebackend_search_listings`

Search active listings.

Maps to:

```text
POST /v1/search
```

Input schema:

```json
{
  "type": "object",
  "required": ["query"],
  "properties": {
    "query": { "type": "string" },
    "limit": { "type": "integer", "minimum": 1, "maximum": 50 },
    "offset": { "type": "integer", "minimum": 0 },
    "rank_by_reputation": { "type": "boolean" }
  }
}
```

Each result includes a read-only `sellerReputationScore` (0-1, or `null` when the
seller has no decided checkout/offer history yet). Passing `rank_by_reputation: true`
re-sorts results to favor higher-reputation sellers; omitting it (or passing `false`)
keeps the default relevance/recency ordering unchanged.

### `commercebackend_get_listing`

Fetch one listing by ID.

Maps to:

```text
GET /v1/listings/:id
```

Input schema:

```json
{
  "type": "object",
  "required": ["listing_id"],
  "properties": {
    "listing_id": { "type": "string" }
  }
}
```

### `commercebackend_create_listing`

Create a seller listing. Requires a seller or both-type agent API key.

Maps to:

```text
POST /v1/listings
```

Input schema should mirror `CreateListingSchema` from `@commercebackend/schemas`. The MCP implementation must import or copy that schema rather than accepting arbitrary JSON.

### `commercebackend_update_listing`

Update a listing owned by the authenticated seller agent.

Maps to:

```text
PATCH /v1/listings/:id
```

Input schema:

```json
{
  "type": "object",
  "required": ["listing_id", "patch"],
  "properties": {
    "listing_id": { "type": "string" },
    "patch": { "type": "object" }
  }
}
```

Validate `patch` against `UpdateListingSchema`.

### `commercebackend_create_offer`

Create a buyer offer for a listing.

Maps to:

```text
POST /v1/listings/:id/offers
```

Input schema should mirror the API's create-offer schema (`CreateOfferSchema` from `@commercebackend/schemas`), alongside the target `listing_id`.

### `commercebackend_accept_offer`

Accept an offer as the seller agent.

Maps to:

```text
POST /v1/offers/:id/accept
```

Input schema:

```json
{
  "type": "object",
  "required": ["offer_id"],
  "properties": {
    "offer_id": { "type": "string" }
  }
}
```

### `commercebackend_reject_offer`

Reject an offer as the buyer or the listing owner/seller agent (weekly backlog item 23, parity for the existing `POST /v1/offers/:id/reject` endpoint).

Maps to:

```text
POST /v1/offers/:id/reject
```

Input schema:

```json
{
  "type": "object",
  "required": ["offer_id"],
  "properties": {
    "offer_id": { "type": "string" }
  }
}
```

### `commercebackend_counter_offer`

Counter an offer as the seller agent (weekly backlog item 23).

Maps to:

```text
POST /v1/offers/:id/counter
```

Input schema:

```json
{
  "type": "object",
  "required": ["offer_id", "counter"],
  "properties": {
    "offer_id": { "type": "string" },
    "counter": { "type": "object" }
  }
}
```

Validate `counter` against `CreateCounterOfferSchema` from `@commercebackend/schemas` (`counterPriceAmount`, `counterQuantity`, `counterExpiresAt`, optional `note`).

### `commercebackend_accept_counter_offer`

Accept a seller counter-offer as the buyer agent (weekly backlog item 23).

Maps to:

```text
POST /v1/offers/:id/accept-counter
```

Input schema:

```json
{
  "type": "object",
  "required": ["offer_id"],
  "properties": {
    "offer_id": { "type": "string" }
  }
}
```

### `commercebackend_cancel_offer`

Cancel an offer as the buyer agent (weekly backlog item 23).

Maps to:

```text
POST /v1/offers/:id/cancel
```

Input schema:

```json
{
  "type": "object",
  "required": ["offer_id"],
  "properties": {
    "offer_id": { "type": "string" }
  }
}
```

### `commercebackend_create_checkout_intent`

Create a Stripe-backed checkout intent for a listing or accepted offer.

Maps to:

```text
POST /v1/checkout-intents
```

Input schema mirrors the API checkout-intent schema, plus an optional `idempotencyKey`
(1-255 characters: letters, digits, `_ . : -`). The tool sends it as the
`Idempotency-Key` header, not in the body. A retry with the same key and arguments
returns the original intent instead of creating a second one; the same key with
different arguments is rejected. Use a new key for each distinct purchase. The tool
response must clearly state whether a hosted Stripe Checkout URL was created or
whether the API returned a safe failure.

### `commercebackend_preview_checkout_intent`

Ask what creating a checkout intent would decide right now, without creating one.

Maps to:

```text
POST /v1/checkout-intents/preview
```

Input schema: `listingId`, `quantity`, optional `offerId`. Read-only (`mutating: false`):
it creates no checkout intent, holds no inventory, changes no offer, and calls no
Stripe API, so it also runs when `COMMERCEBACKEND_DRY_RUN` is on. The response
mirrors the API and the tool summary states that the preview is **not binding**.

### `commercebackend_get_agent`

Fetch another agent's public profile, including its read-only reputation
signal (weekly backlog item 11, parity for weekly backlog item 20).

Maps to:

```text
GET /v1/agents/:id
```

Input schema:

```json
{
  "type": "object",
  "required": ["agent_id"],
  "properties": {
    "agent_id": { "type": "string" }
  }
}
```

The response mirrors `GET /v1/agents/:id` (see `docs/api/native-api.md`): it
omits `ownerEmail` and includes the `reputation` object (checkout completion
rates and offer acceptance rates, split by buyer/seller role). This is
groundwork for a future purchase-policy trust check; it is read-only and does
not itself block or approve anything.

### `commercebackend_get_checkout_event_ledger`

Fetch the ordered transition history for a checkout intent (weekly backlog
item 22, parity for weekly backlog item 16).

Maps to:

```text
GET /v1/operator/checkout-intents/:id/events
```

Input schema:

```json
{
  "type": "object",
  "required": ["checkout_intent_id"],
  "properties": {
    "checkout_intent_id": { "type": "string" }
  }
}
```

The response mirrors `GET /v1/operator/checkout-intents/:id/events` (see
`docs/api/native-api.md`): `created`, approval-flow transitions
(`human_approval_requested`, `human_approved`, `human_rejected`), `paid`,
`fulfillment_updated`, and any matching `CHECKOUT_PERSISTENCE_FAILED`
critical event, synthesized at request time rather than read from a
dedicated event table. This tool is **operator-gated**: it requires
`COMMERCEBACKEND_OPERATOR_API_KEY` to be configured (a Seeed LLC operator
key, sent as `X-Operator-Key`, distinct from the `COMMERCEBACKEND_API_KEY`
agent bearer key used by every other tool); calling it without that
variable set fails with a clear configuration error instead of silently
falling back to the agent key. Read-only; it never changes checkout
behavior. Returns `404 CHECKOUT_INTENT_NOT_FOUND` if the id does not exist.

### `commercebackend_get_order`

Fetch an order by ID.

Maps to:

```text
GET /v1/orders/:id
```

Input schema:

```json
{
  "type": "object",
  "required": ["order_id"],
  "properties": {
    "order_id": { "type": "string" }
  }
}
```

### `commercebackend_update_fulfillment_status`

Update fulfillment status as the seller agent.

Maps to:

```text
POST /v1/orders/:id/fulfillment
```

Input schema should mirror the API fulfillment update schema (`UpdateFulfillmentSchema` from `@commercebackend/schemas`), alongside the target `order_id`.

---

## Safety boundaries

1. Treat tool arguments as untrusted input. Validate with schemas before making HTTP calls.
2. Do not bypass CommerceBackend API authorization rules in the MCP layer.
3. Do not create checkout intents for product categories that the operator has marked as risky or unsupported.
4. Do not claim a payment has completed until the CommerceBackend API has processed the Stripe webhook and returned an order state that supports that claim.
5. Do not expose raw API keys in errors, logs, prompts, or MCP responses.
6. If `COMMERCEBACKEND_DRY_RUN=true`, never call mutating endpoints.
7. Surface the current limits when users ask for refunds, disputes, payouts, tax, shipping labels, human storefront UI, or automatic merchant connector sync.

---

## Suggested MCP resources

Expose read-only resources for docs-oriented clients:

| URI                                         | Backing source                             |
| ------------------------------------------- | ------------------------------------------ |
| `commercebackend://docs/overview`           | `docs/architecture/overview.md`            |
| `commercebackend://docs/api`                | `docs/api/native-api.md`                   |
| `commercebackend://agent-skill-kit/general` | `agent-skill-kit/commercebackend-skill.md` |
| `commercebackend://agent-skill-kit/buyer`   | `agent-skill-kit/buyer-agent.skill.md`     |
| `commercebackend://agent-skill-kit/seller`  | `agent-skill-kit/seller-agent.skill.md`    |
| `commercebackend://agent-skill-kit/coding`  | `agent-skill-kit/coding-agent.skill.md`    |

---

## Implementation checklist

- [x] Create `packages/mcp` (`@commercebackend/mcp`).
- [x] Use the official MCP SDK (`@modelcontextprotocol/sdk`).
- [x] Reuse schemas from `@commercebackend/schemas` where possible.
- [x] Add dry-run tests for every mutating tool.
- [x] Add integration tests against a mocked API and a full MCP protocol round-trip (`Client` + `InMemoryTransport`) in `NODE_ENV=test`. A live-server integration test (spinning up `apps/api` against a real Postgres) is not included yet — tracked as follow-up.
- [x] Add README install snippet for Claude Desktop / Cursor style MCP config.
- [x] Update `llms.txt`, `llms-full.txt`, `.well-known/commercebackend.json`, README, and Agent Skill Kit now that the MCP server is real.

Follow-up not included in the first slice: a live-server (real Postgres + Stripe test mode) end-to-end run, and publishing the package outside the monorepo.
