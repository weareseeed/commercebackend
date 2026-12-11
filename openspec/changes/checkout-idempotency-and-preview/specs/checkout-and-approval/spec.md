## ADDED Requirements

### Requirement: Idempotent checkout-intent creation
`POST /v1/checkout-intents` SHALL accept an optional `Idempotency-Key` header.
For a given buyer agent, a repeated key with an identical request body SHALL
return the originally created checkout intent and SHALL NOT create another
intent, count its amount toward spend a second time, or call Stripe again. A
repeated key with a different body SHALL be rejected. A request without the
header SHALL behave as before.

#### Scenario: Retry with the same key
- **WHEN** a buyer sends the same body and `Idempotency-Key` twice
- **THEN** the second response is HTTP 200 with `Idempotent-Replayed: true` and
  the same checkout intent `id`
- **AND** only one checkout intent exists
- **AND** `periodSpendBeforeThisCheckout` for a later checkout counts it once

#### Scenario: Same key, different body
- **WHEN** a buyer reuses a key with a different `listingId`, `quantity`,
  redirect URL, or `offerId`
- **THEN** the request is rejected with 422 `IDEMPOTENCY_KEY_REUSED`
- **AND** no checkout intent is created

#### Scenario: Key scope
- **WHEN** two different buyer agents send the same key
- **THEN** each receives its own checkout intent

#### Scenario: Concurrent requests
- **WHEN** two requests with the same buyer and key arrive at the same time
- **THEN** one checkout intent exists and both responses return it

#### Scenario: Offer checkout retry
- **WHEN** a buyer retries an offer checkout with the same key
- **THEN** the original checkout intent is returned
- **AND** the request is not rejected with `OFFER_ALREADY_CHECKED_OUT`

#### Scenario: Invalid key
- **WHEN** the key is empty, longer than 255 characters, or contains characters outside `[A-Za-z0-9_.:-]`
- **THEN** the request is rejected with 400 `INVALID_IDEMPOTENCY_KEY`

#### Scenario: No key
- **WHEN** a request omits the header
- **THEN** creation behaves as it did before this requirement

### Requirement: Read-only checkout preview
`POST /v1/checkout-intents/preview` SHALL return the policy decision,
`policyDecisionReasons`, amounts, and `spendingLimitSignal` that creating a
checkout intent for the same input would produce, without side effects. It SHALL
NOT create or update any record, hold inventory, change an offer's status, or call
Stripe. Its result SHALL be marked `binding: false`.

#### Scenario: No side effects
- **WHEN** a buyer previews a checkout
- **THEN** no checkout intent, offer, offer history, or event is created or changed
- **AND** no Stripe session is requested

#### Scenario: Matches creation
- **WHEN** a preview and a creation run against the same state and input
- **THEN** both report the same `policyDecision`, `policyDecisionReasons`, and `spendingLimitSignal`

#### Scenario: Enforced spending limit
- **WHEN** a checkout would exceed the limit of a policy with `enforceSpendingLimit` true
- **THEN** the preview reports `human_approval_required` with `SPENDING_LIMIT_EXCEEDED`
- **AND** `wouldExceedLimit` is true

#### Scenario: Expired offer
- **WHEN** the offer has expired
- **THEN** the preview returns `OFFER_EXPIRED`
- **AND** the offer's stored status is not changed

#### Scenario: Preview is not a promise
- **WHEN** policy, spend, or stock changes between a preview and a creation
- **THEN** creation applies the state at creation time

#### Scenario: Seller-only agent
- **WHEN** a seller-only agent calls the preview
- **THEN** the request is rejected with 403
