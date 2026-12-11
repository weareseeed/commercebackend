- [ ] 1. Reproduce the retry duplicate against real Postgres (docker compose, `pnpm db:migrate`, sandbox): two identical `POST /v1/checkout-intents` create two `open` intents and `periodSpendBeforeThisCheckout` doubles. Record the result here. If it does not reproduce, revise the proposal.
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
