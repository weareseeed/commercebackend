# Checkout and Human Approval

## Purpose
Turn a buyer agent's purchase intent into a Stripe checkout, gated by purchase
policy and human approval.

## Requirements

### Requirement: Persist before payment
A checkout intent SHALL be persisted before a Stripe session is created, using
Stripe idempotency keys.

#### Scenario: Intent exists first
- **WHEN** a checkout is created
- **THEN** the checkout intent row exists before the Stripe session is requested

### Requirement: Policy evaluation before payment
The system SHALL evaluate the buyer agent's enabled `PurchasePolicy` (matching
currency) before any Stripe session exists.

#### Scenario: No policy
- **WHEN** the buyer has no enabled policy for the listing currency
- **THEN** the intent is `human_approval_required` with reason `NO_POLICY`

#### Scenario: Within policy
- **WHEN** listing type and seller are allowed, the amount is within the
  auto-approve and approval thresholds, and no offer-approval rule applies
- **THEN** the intent is auto-approved and a Stripe session is created

#### Scenario: Outside policy
- **WHEN** any rule fails
- **THEN** the intent is `human_approval_required`, has no Stripe session or
  checkout URL, and lists every failing reason in `policyDecisionReasons`

### Requirement: Operator-only approval
Only an operator (`X-Operator-Key`) SHALL approve or reject; buyer agents
SHALL NOT approve their own checkouts or create policies.

#### Scenario: Approve
- **WHEN** an operator approves a `human_approval_required` intent with
  redirect URLs, an active listing, and sufficient stock
- **THEN** a Stripe session is created and status becomes `human_approved`

#### Scenario: Reject
- **WHEN** an operator rejects it
- **THEN** status becomes `human_rejected`, no Stripe session is created, and
  any linked offer reverts to `accepted`

#### Scenario: Agent attempts approval
- **WHEN** a buyer agent calls the approve endpoint
- **THEN** the request is rejected

### Requirement: Spending limit is advisory unless enforced
`spendingLimitSignal` SHALL report whether a checkout would exceed an optional
policy budget. When the policy does not set `enforceSpendingLimit`, it SHALL NOT
change `status` or `policyDecision`.

#### Scenario: Over the limit, not enforced
- **WHEN** a checkout would exceed the configured spending limit
- **AND** the policy has `enforceSpendingLimit` false
- **THEN** `wouldExceedLimit` is true
- **AND** `status` and `policyDecision` are the same as without the limit

### Requirement: Opt-in spending-limit enforcement
A policy with `enforceSpendingLimit` true SHALL require human approval for a
checkout that would exceed its spending limit. Enforcement SHALL only add human
review: it SHALL NOT reject a checkout and SHALL NOT approve one. A policy SHALL
NOT enable enforcement without a spending limit.

#### Scenario: Over the limit, enforced
- **WHEN** a checkout would exceed the spending limit of a policy with `enforceSpendingLimit` true
- **THEN** `status` and `policyDecision` are `human_approval_required`
- **AND** `policyDecisionReasons` includes `SPENDING_LIMIT_EXCEEDED`
- **AND** no Stripe session is created until an operator approves

#### Scenario: Inside the limit, enforced
- **WHEN** a checkout stays within the spending limit and meets the other policy thresholds
- **THEN** the checkout is auto-approved and a Stripe session is created

#### Scenario: Enforcement without a limit
- **WHEN** an operator creates a policy with `enforceSpendingLimit` true and no spending limit
- **THEN** the request is rejected with a validation error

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
