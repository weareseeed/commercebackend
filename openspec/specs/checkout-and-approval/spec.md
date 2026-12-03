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
