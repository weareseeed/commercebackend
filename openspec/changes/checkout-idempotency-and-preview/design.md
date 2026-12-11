## Part A: Idempotency key

### Decisions
- Header `Idempotency-Key`, optional, 1-255 characters of `[A-Za-z0-9_.:-]`.
  Invalid values return 400 `INVALID_IDEMPOTENCY_KEY`.
- Scope is `(buyerAgentId, key)`. Two buyers can use the same key.
- Storage is two nullable columns on `CheckoutIntent`:
  `idempotencyKey` and `idempotencyFingerprint`, with
  `@@unique([buyerAgentId, idempotencyKey])`. PostgreSQL allows many NULLs, so
  intents created without a key are unaffected.
- Fingerprint is SHA-256 of canonical JSON of
  `{listingId, quantity, successUrl, cancelUrl, offerId ?? null}`.
- Flow in `createCheckoutIntent`:
  1. If a key is present, look up `(buyerAgentId, key)` before any write.
  2. Found, fingerprint equal: replay (below). Found, fingerprint differs: 422
     `IDEMPOTENCY_KEY_REUSED`.
  3. Not found: continue. The key and fingerprint are written in the same
     `tx.checkoutIntent.create` as the intent.
  4. If two requests race, the unique index rejects the second (Prisma `P2002`).
     The transaction rolls back, including the offer's move to
     `checkout_pending`. The service re-reads the row and replays.
- Replay returns the stored intent in its **current** state, with HTTP 200 and
  `Idempotent-Replayed: true`. It does not re-evaluate policy, does not
  re-count spend, and does not call Stripe.
- Only created intents bind a key. Validation failures (paused listing, bad
  offer, no stock) store nothing, so a retry re-evaluates.
- A replay of an intent in `failed` returns that failed intent. The agent uses
  a new key to try again.
- Key lifetime equals the row's lifetime. No expiry job in v1.

### Alternatives rejected
- **Heuristic dedupe** (same buyer, listing, quantity, short window). Blocks
  legitimate repeat purchases.
- **Separate idempotency table.** More general, but adds a table and cleanup
  for one endpoint. Revisit if a second endpoint needs it.

## Part B: Checkout preview

### Decisions
- `POST /v1/checkout-intents/preview`, authenticated buyer or `both` agent,
  same 403 as creation for seller-only agents.
- Body: `{listingId, quantity, offerId?}`. No redirect URLs.
- Response 200:
  `{preview: {listingId, quantity, amountSubtotal, amountTotal, currency,
  purchasePolicyId, policyDecision, policyDecisionReasons, requiresHumanApproval,
  spendingLimitSignal, binding: false, evaluatedAt}}`.
- Same validation and error codes as creation (listing status, stock,
  self-purchase, offer ownership, listing match, quantity match, offer status).
  **No writes on any path.** An expired offer returns `OFFER_EXPIRED`
  without marking it `expired`, which creation does today.
- No `FOR UPDATE` lock. Preview reads a snapshot; creation can still decide
  differently if policy, spend, or stock changed in between.
- Shared logic: extract a pure `resolveCheckoutDecision` that both preview and
  creation call. `evaluateSpendingLimitSignal` splits into a read (shared) and
  the policy-row lock (creation only). A parity test asserts preview and
  creation agree on the same state.
- Preview writes no `CheckoutEvent`/ledger entry and returns no token.
- Route rate limit: 60 per minute per agent (open question).

### Alternatives rejected
- **Preview token that pins the decision.** That is a reservation. It needs
  expiry, inventory handling, and a decision on abandoned previews. Not now.
- **`dryRun` flag on the create route.** Easy to send by mistake, and a
  separate route makes "no side effects" reviewable and testable.

## Open questions
- Replay status: 200 (proposed) or 201.
- Mismatch status: 422 (proposed) or 409.
- Key lifetime: row lifetime (proposed) or a 24-hour window.
- Should a replay of an `open` intent with no Stripe session resume session
  creation (the Stripe key is already idempotent)? Proposed: no, return as-is.
- Preview rate limit: 60 per minute per agent, or lower.
- Should the preview response name the thresholds (`maxAutoApproveAmount`
  and similar) so agents can plan, or only the decision and reasons? Proposed:
  decision, reasons, and spend signal only.
