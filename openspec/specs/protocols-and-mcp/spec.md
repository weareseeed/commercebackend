# Protocol Adapters and MCP

## Purpose
Expose the native API through agent protocols and MCP tools.

## Requirements

### Requirement: ACP subset
The system SHALL provide an ACP product feed and checkout-session mapping for
the documented subset (`docs/api/protocol-acp.md`).

#### Scenario: Product feed
- **WHEN** a client requests `GET /v1/protocols/acp/product-feed`
- **THEN** listings are returned in the ACP feed mapping

### Requirement: UCP mapping layer
The system SHALL provide CommerceBackend's own schema.org-inspired UCP mapping
(`/v1/protocols/ucp/*`) and SHALL NOT claim conformance to an external
standard.

#### Scenario: Conformance wording
- **WHEN** documentation describes UCP
- **THEN** it states that this is not a conformance claim to an external standard

### Requirement: MCP server
`packages/mcp` SHALL expose the native API as MCP tools per
`docs/api/mcp-tool-spec.md`. The package is private (unpublished).

#### Scenario: Tool call
- **WHEN** an MCP client calls `commercebackend_search_listings`
- **THEN** the server calls `POST /v1/search` with the configured agent key

#### Scenario: Agent reputation parity
- **WHEN** an MCP client calls `commercebackend_get_agent` with an `agent_id`
- **THEN** the server calls `GET /v1/agents/:id` and returns that agent's
  public profile, including its read-only reputation signal

#### Scenario: Checkout event ledger parity
- **WHEN** an MCP client calls `commercebackend_get_checkout_event_ledger`
  with a `checkout_intent_id` and `COMMERCEBACKEND_OPERATOR_API_KEY` is
  configured
- **THEN** the server calls `GET /v1/operator/checkout-intents/:id/events`
  with an `X-Operator-Key` header and returns the ordered transition history
- **WHEN** `COMMERCEBACKEND_OPERATOR_API_KEY` is not configured
- **THEN** the tool fails with a configuration error instead of calling the
  API with the agent bearer key

### Requirement: MCP idempotency and preview parity
The MCP server SHALL let a client send an idempotency key with
`commercebackend_create_checkout_intent` and SHALL expose the checkout preview
as a read-only tool, `commercebackend_preview_checkout_intent`.

#### Scenario: Idempotency key passthrough
- **WHEN** an MCP client calls `commercebackend_create_checkout_intent` with an `idempotencyKey`
- **THEN** the server sends it as the `Idempotency-Key` header on `POST /v1/checkout-intents`

#### Scenario: Preview tool
- **WHEN** an MCP client calls `commercebackend_preview_checkout_intent`
- **THEN** the server calls `POST /v1/checkout-intents/preview` with the configured agent key
- **AND** the tool is not marked mutating
- **AND** the result states that the preview is not binding
