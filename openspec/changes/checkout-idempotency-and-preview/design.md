## Part A: Idempotency key

### Decisions
- Header `Idempotency-Key`, optional, 1-255 characters of `[A-Za-z0-9_.:-]`.
  Invalid values return 400 `INVALID_IDEMPOTENCY_KEY`.
- Scope is `(buyerAgentId, key)`. Two buyers can use the same key.
- Storage is one nullable column on `CheckoutIntent`, `idempotencyKey`, with
  `@@unique([buyerAgentId, idempotencyKey])`. PostgreSQL allows many NULLs, so
  intents created without a key are unaffected.
- No fingerprint column. The intent row already stores every field of the request
  (`listingId`, `quantity`, `successUrl`, `cancelUrl`, `offerId`), so a replay
  compares the stored row with the new body directly. (The first draft of this
  design proposed a fingerprint column; it was dropped as redundant.)
- Flow in `createCheckoutIntent`:
  1. If a key is present, look up `(buyerAgentId, key)` before any write.
  2. Found, fingerprint equal: replay (below). Found, fingerprint differs: 422
     `IDEMPOTENCY_KEY_REUSED`.
  3. Not found: continue. The key and fingerprint are written in the same
     `tx.checkoutIntent.create` as the intent.
  4. If two requests race, the unique index rejects the second (Prisma `P2002`),
     or the second sees the offer already in `checkout_pending`. Either way the
     transaction rolls back, including the offer's move to `checkout_pending`. When
     a key was sent, the service re-reads the key after any failure of the
     transaction and replays if an intent now exists.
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
  **No writes on any path.** An expired offer returns `OFFER_EXPIRED` and the
  offer is left as it is. Creation also leaves it as it is: it tries to record
  the expiry before throwing, but the throw rolls the transaction back, so the
  write never persists (verified on PostgreSQL 16; see `tasks.md`, task 1). That
  is existing behavior, outside this change.
- No `FOR UPDATE` lock. Preview reads a snapshot; creation can still decide
  differently if policy, spend, or stock changed in between.
- Shared logic: extract a pure `resolveCheckoutDecision` that both preview and
  creation call. `evaluateSpendingLimitSignal` splits into a read (shared) and
  the policy-row lock (creation only). A parity test asserts preview and
  creation agree on the same state.
- Preview writes no `CheckoutEvent`/ledger entry and returns no token.
- Route rate limit: 60 per minute per client IP, the same key the global limiter
  uses (`keyGenerator: request.ip`).

### Alternatives rejected
- **Preview token that pins the decision.** That is a reservation. It needs
  expiry, inventory handling, and a decision on abandoned previews. Not now.
- **`dryRun` flag on the create route.** Easy to send by mistake, and a
  separate route makes "no side effects" reviewable and testable.

## Resolved questions
Approved by Seeed with the proposed defaults:
- Replay status: 200 (not 201).
- Mismatch status: 422 (not 409).
- Key lifetime: the row's lifetime; no expiry job.
- A replay does not resume Stripe session creation; it returns the intent as stored.
- Preview rate limit: 60 per minute per client IP.
- Preview returns the decision, reasons, and spend signal, not the policy thresholds.

## Known limits
- A replay of a `failed` intent returns that failed intent. The agent needs a new
  key to try again.
- An intent that stays `open` with no Stripe session (a crash between commit and
  the Stripe call) is returned as stored on replay.
