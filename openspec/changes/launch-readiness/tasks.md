## 1. Docs and process (no extra approval beyond review)
- [x] 1.1 Add `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `CHANGELOG.md` (weekly backlog 25)
- [x] 1.2 v0.3.0 release notes: `docs/release-notes-v0.3.0.md` (backlog 28). Published with the v0.3.0 release on 2026-12-11 (#228).
- [ ] 1.3 Add agent evaluation fixtures: discovery, approval, failure handling (backlog 26)
- [x] 1.4 MCP parity: negotiation tools, reputation, and the checkout event ledger (backlog 20, 22, 23; #216, #221, #222)

## 2. Verification (needs network access to production)
- [x] 2.1 Run `pnpm verify:discovery:strict` against production after deploy. Passed 2026-12-11 against `www.commercebackend.com` after the landing site redeploy. Rerun after every landing or release deploy (the v0.3.0 release target changed the expected files).
- [ ] 2.2 Confirm all pending migrations applied on the hosted sandbox (v0.3.0 adds eight, ending with the `idempotencyKey` column). **Not verified**: the hosted API is not reachable with a valid certificate yet. See section 5.
- [x] 2.3a Document backup/restore and migration rollback (`docs/operations/backup-restore.md`)
- [ ] 2.3b Run the restore drill and record the result

## 3. Decisions (maintainers)
- [ ] 3.1 Pick the Launch 1 success metric and target (see `sandbox-success-metric`)
- [ ] 3.2 Name the on-call owner and alert channel for critical events
- [ ] 3.3 Scope and owner of a threat model / security review
- [ ] 3.4 Channels and timing for announcement

## 4. Release `[HUMAN-LED]`
- [ ] 4.1 Claims review against `docs/launch/public-announcement-copy.md` "What not to claim"
- [ ] 4.2 Seeed go/no-go (Rowland Saer or Maria King)
- [x] 4.3 Tag v0.3.0 and publish release notes. Done 2026-12-11 by a maintainer on `5da4c7f`. That tag contains a `Dockerfile` that cannot build the API; section 5 covers the v0.3.1 fix.
- [ ] 4.4 Announce

## 5. Hosted sandbox redeploy and v0.3.1 (status 2026-12-11)
Handover: `docs/launch/handover-2026-12-11.md`.

- [x] 5.1 Fix the production `Dockerfile`: it did not build the four connector packages, so the v0.3.0 image failed at `tsc` (`TS2307`). Fixed in #230 and checked by replaying the build steps in a clean checkout.
- [x] 5.2 Add a CI job that builds the Docker image on pull requests and pushes to `master`, so a missing workspace package fails before release. Job `docker-image` in `.github/workflows/ci.yml` runs `docker build` for the production Dockerfile and does not push the image or read secrets. It also runs on manual dispatch and skips the nightly schedule. Checked by replaying the Dockerfile builder and runner steps in a clean worktree (no Docker daemon in the sandbox).
- [ ] 5.3 `[HUMAN]` Railway API service: add `STRIPE_SECRET_KEY` (an `sk_test_` key), `STRIPE_WEBHOOK_SECRET`, and `OPERATOR_API_KEY`. Production boot rejects live Stripe keys while `SANDBOX_MODE=true`.
- [ ] 5.4 `[HUMAN]` Point the `api` DNS record at the CNAME target Railway shows for the custom domain, and confirm no `api` record points at a service the team does not own.
- [ ] 5.5 Deploy the API from `master` at or after `e8cc62a`. Confirm migrations applied, `/health` reports the release version, `/ready` returns 200, and `scripts/smoke-sandbox.mjs` passes. Set `RUN_SEED=false` after the first boot.
- [ ] 5.6 Register the Stripe test-mode webhook endpoint (`checkout.session.completed`, `checkout.session.expired`) at the hosted API and confirm one end-to-end test payment.
- [ ] 5.7 `[HUMAN-LED]` Release v0.3.1: version bump, CHANGELOG, release notes, tag, GitHub release. Release creation is blocked for agent sessions; a maintainer runs `gh release create`.
- [ ] 5.8 Run the idempotency and spending-limit flows against Stripe **test mode** (`sk_test_`). Only a live-mode key was available in earlier runs.
- [ ] 5.9 Check the Vercel Production Branch setting. Merges to `master` built as previews and needed a manual promotion.
- [ ] 5.10 Follow-ups from the v0.3.0 work: creating a checkout against an expired `pending` offer rolls back the expiry write; log the Stripe error when session creation fails (done: structured `CHECKOUT_SESSION_CREATION_FAILED` log with type, code, message, and request id; HTTP 500 `CHECKOUT_CREATION_FAILED` is unchanged); the unshipped remainder of `approval-hardening` (approval expiry, `CheckoutEvent` table, operator notification). The logging item is the only part addressed. The checkbox stays open.
