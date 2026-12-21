- [x] 1. Reproduce the retry duplicate against real Postgres. **Reproduced.** Setup: `master` at `b8ccb60`, PostgreSQL 16.15, all migrations applied, `pnpm db:seed`, API in sandbox mode. Policy: `enforceSpendingLimit` true, limit 2850 (1.5 x the 1900 listing), always human approval, so no Stripe call. Two identical `POST /v1/checkout-intents` calls returned two distinct intents (both HTTP 201). The second showed `periodSpendBeforeThisCheckout: 1900`, `projectedPeriodSpend: 3800`, `wouldExceedLimit: true`, and reason `SPENDING_LIMIT_EXCEEDED`, though the buyer made one purchase. Not exercised: the auto-approved path, where each duplicate would also create a Stripe session; the mechanism is the same. Also confirmed: the `#215` migration applies cleanly, and the sandbox recipe (inside limit, over limit, operator approval, buyer key rejected) behaves as documented with the mock Stripe client.
- [x] 2. Seeed approval of the design (`[HUMAN-LED]`: Prisma schema and `checkout.service.ts`)

### Part A: idempotency key (PR 1)
- [x] 3. Prisma: `idempotencyKey` with `@@unique([buyerAgentId, idempotencyKey])` (no fingerprint column; see `design.md`); additive migration; applied to PostgreSQL 16 with no schema drift
- [x] 4. Schemas and errors: key validation, `INVALID_IDEMPOTENCY_KEY`, `IDEMPOTENCY_KEY_REUSED`
- [x] 5. Service and route: fingerprint, lookup, `P2002` race handling, 200 plus `Idempotent-Replayed`
- [x] 6. Tests: replay returns one intent; spend counted once; body mismatch; per-buyer scope; concurrent same key; offer checkout retry; no key unchanged; failed intent replay
- [x] 7. SDK and MCP send the header (MCP tool input gains `idempotencyKey`)

### Part B: checkout preview (PR 2)
- [x] 8. Extract `resolveCheckoutDecision`; behavior-preserving; existing tests pass unchanged
- [x] 9. Preview schema, route, service, rate limit
- [x] 10. Tests: no writes and no Stripe call on any path; expired offer not marked; parity with creation; enforced limit reported; 401 and 403
- [x] 11. SDK `previewCheckoutIntent` and MCP tool `commercebackend_preview_checkout_intent` (read-only)

### Both
- [x] 12. Docs and agent-facing assets in the same PRs: `docs/api/native-api.md`, `docs/api/mcp-tool-spec.md`, `docs/sandbox/README.md` (curl recipes), `agent-skill-kit/`, `prompts/`, `llms.txt`, `llms-full.txt`, `.well-known/commercebackend.json` (new capabilities) and the copies under `apps/landing/public/`, `CHANGELOG.md`
- [x] 13. `pnpm verify` and `pnpm verify:discovery`. `pnpm verify:discovery:strict` passed against production on 2026-12-11.
- [x] 14. Deltas are folded into `openspec/specs/` (`checkout-and-approval`: Idempotent checkout-intent creation, Read-only checkout preview; `protocols-and-mcp`: MCP idempotency and preview parity). Shipped in v0.3.0; change archived.
- [x] 15. Found while testing against real PostgreSQL: checkout creation read the purchase policy through the root client inside its transaction, so each request needed two pool connections and 12 or more concurrent checkouts on one listing returned HTTP 500 on the default pool. Fixed in #224; regression test in #226.
