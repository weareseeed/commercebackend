## ADDED Requirements

### Requirement: Approval expiry
A `human_approval_required` intent SHALL expire after its approval window,
becoming terminal `approval_expired`, reverting any linked offer to
`accepted`, and creating no Stripe session.

#### Scenario: Approve after expiry
- **WHEN** an operator approves an expired intent
- **THEN** the request fails with `APPROVAL_EXPIRED`

#### Scenario: Expiry reverts the offer
- **WHEN** an intent linked to an offer expires
- **THEN** the offer returns to `accepted` and no Stripe session exists
