---
name: approval-bound-record-change
description: Build a proposal, human review, revision-checked commit and idempotent event receipt workflow for business records.
---

# Approval-bound record changes

Use the pattern when an assistant, application or automation suggests updates to an authoritative business record that should be reviewed. Do not grant the proposer write privileges to the record. This is an implementation starter, not a production authentication system.

## Steps

1. Define one real outcome, the authoritative record and its monotonic version. Start with synthetic examples. Allowlist each field and its accepted type/values.
2. Create a proposal that captures full before/after values on the host, current version, unique request ID and authenticated proposer identity. Retrying that request ID with different content must fail.
3. Show the exact proposed changes and expected consequences to a distinct authorized reviewer. Persist the approval against the exact proposal; define expiry and revocation in production.
4. The worker accepts only a proposal ID. In a database transaction, lock or compare the current record version, reject a stale revision, then apply the stored values. Insert the receipt into an outbox in the same transaction.
5. Have an independent downstream consumer authenticate and validate the receipt, deduplicate by source and event ID and compare the prior revision before changing its own projection. Define refresh/replay and reconciliation when a previous update was missed.
6. Verify with disposable records: unapproved apply, payload substitution, stale revision, duplicate request, conflicting event ID, out-of-order event, failed outbox insert and retry. No external system or payment should be changed by tests.

## Copy-ready builder prompt

> Build a reviewed change workflow for [business record and outcome]. Use a synthetic fixture and typed field allowlist. Separate proposer, reviewer and executor identities. Show full before/after values with their base revision. Accept only stored proposal IDs at execution. Atomically persist a revision-checked change and an outbox event. Include a separate downstream consumer that deduplicates and detects missing revisions. Provide runnable tests for the failure cases above, a short quickstart, and a clear statement of what was actually exercised. Leave real authentication, secrets, tenant access, live data and deployment outside the demonstration until explicitly designed and authorized.
