## ADDED Requirements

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
