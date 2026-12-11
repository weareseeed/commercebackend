# Change: Launch 1 readiness (public OSS + test-mode sandbox)

## Why
The sandbox is live but the project has no agreed definition of "launch", no
success metric, and several gaps between shipped behavior and what an outside
agent-framework builder needs (unpublished packages, no contributor docs, no
evaluation fixtures, unverified production parity). See
`docs/launch/launch-readiness-plan.md`.

## What Changes
- Track Launch 1 readiness as the umbrella over the changes below.
- Add contributor/release docs and a v0.3 release-notes draft.
- Add agent evaluation fixtures.
- Verify production discovery parity and sandbox migration state before any
  announcement.

## Out of scope
Real-money processing, refunds, disputes, tax, payouts, the Cloud.

## Impact
- Affected specs: adds `release-governance` (approval before external actions; claims match shipped behavior); depends on
  `approval-hardening`, `inventory-conflict-operator-refund`,
  `publish-agent-packages`, `sandbox-success-metric`.
- Approval: public announcement, tags, and releases need Seeed approval.

## Status (2026-12-11)
v0.3.0 is tagged and released. The hosted sandbox has not been redeployed from it:
the v0.3.0 `Dockerfile` failed to build (fixed in #230) and the hosted API
hostname is not serving a valid certificate. Remaining work is `tasks.md` section 5.
