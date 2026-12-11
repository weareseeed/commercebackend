- [x] 1. Reproduce the retry duplicate against real Postgres. **Reproduced.** Setup: `master` at `b8ccb60`, PostgreSQL 16.15, all migrations applied, `pnpm db:seed`, API in sandbox mode. Policy: `enforceSpendingLimit` true, limit 2850 (1.5 x the 1900 listing), always human approval, so no Stripe call. Two identical `POST /v1/checkout-intents` calls returned two distinct intents (both HTTP 201). The second showed `periodSpendBeforeThisCheckout: 1900`, `projectedPeriodSpend: 3800`, `wouldExceedLimit: true`, and reason `SPENDING_LIMIT_EXCEEDED`, though the buyer made one purchase. Not exercised: the auto-approved path, where each duplicate would also create a Stripe session; the mechanism is the same. Also confirmed: the `#215` migration applies cleanly, and the sandbox recipe (inside limit, over limit, operator approval, buyer key rejected) behaves as documented with the mock Stripe client.
- [ ] 2. Seeed approval of the design (`[HUMAN-LED]`: Prisma schema and `checkout.service.ts`)

### Part A: idempotency key (PR 1)
- [ ] 3. Prisma: `idempotencyKey`, `idempotencyFingerprint`, `@@unique([buyerAgentId, idempotencyKey])`; additive migration; run it against real Postgres
- [ ] 4. Schemas and errors: key validation, `INVALID_IDEMPOTENCY_KEY`, `IDEMPOTENCY_KEY_REUSED`
- [ ] 5. Service and route: fingerprint, lookup, `P2002` race handling, 200 plus `Idempotent-Replayed`
- [ ] 6. Tests: replay returns one intent; spend counted once; body mismatch; per-buyer scope; concurrent same key; offer checkout retry; no key unchanged; failed intent replay
- [ ] 7. SDK and MCP send the header (MCP tool input gains `idempotencyKey`)

### Part B: checkout preview (PR 2)
- [ ] 8. Extract `resolveCheckoutDecision`; behavior-preserving; existing tests pass unchanged
- [ ] 9. Preview schema, route, service, rate limit
- [ ] 10. Tests: no writes and no Stripe call on any path; expired offer not marked; parity with creation; enforced limit reported; 401 and 403
- [ ] 11. SDK `previewCheckoutIntent` and MCP tool `commercebackend_preview_checkout_intent` (read-only)

### Both
- [ ] 12. Docs and agent-facing assets in the same PRs: `docs/api/native-api.md`, `docs/api/mcp-tool-spec.md`, `docs/sandbox/README.md` (curl recipes), `agent-skill-kit/`, `prompts/`, `llms.txt`, `llms-full.txt`, `.well-known/commercebackend.json` (new capabilities) and the copies under `apps/landing/public/`, `CHANGELOG.md`
- [ ] 13. `pnpm verify` and `pnpm verify:discovery`; `pnpm verify:discovery:strict` after deploy
- [ ] 14. When shipped: fold the deltas into `openspec/specs/` and archive this change
