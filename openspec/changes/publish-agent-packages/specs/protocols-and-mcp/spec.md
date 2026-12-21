## MODIFIED Requirements

### Requirement: MCP server
`packages/mcp` SHALL expose the native API as MCP tools per
`docs/api/mcp-tool-spec.md` and SHALL be installable from the public package
registry with documented configuration for the hosted sandbox.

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

#### Scenario: Install
- **WHEN** a builder installs the published package and sets the API URL and key
- **THEN** the MCP server starts and lists its tools
