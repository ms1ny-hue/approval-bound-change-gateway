# Approval-bound Change Gateway

Turn an application suggestion into a reviewed business-record change, without silently overwriting work someone else did while it was waiting.

**A runnable Node.js + SQLite reference implementation with a browser demo, HTTP API and a separate CloudEvents-shaped receipt consumer.** No dependencies, external calls, credentials, model inference or real business data.

[Open the interactive public demo on Agentic Finance HQ](https://agenticfinancehq.com/work/approval-bound-change-gateway). The demo runs in browser memory; the Node.js HTTP API and SQLite consumer run locally. No live API service or external provider integration is implied.

[![Approval-bound change gateway architecture: propose a change, review exact values and commit with a receipt](docs/visuals/project-cover.webp)](https://agenticfinancehq.com/work/approval-bound-change-gateway)

## Try it in two minutes

1. Use Node.js 24 or later. The current reference was tested on Node.js 26.8.1 with SQLite 3.53.4. The [GitHub Actions run](https://github.com/ms1ny-hue/approval-bound-change-gateway/actions/runs/51850181775) also passed the 33-test suite, example, demo build and generated-file diff on Node.js 24 and 26.
2. Run `npm test` and `npm run example`.
3. Run `npm run build`, then open `approval-bound-change-gateway.html` directly in a browser. There is no install step, server or network needed.

Choose one of four synthetic business scenarios. Submit a proposed change, review the exact before/after values, and apply it. Retry the application and notice there is still one receipt. Alternatively, after approval, simulate an intervening edit, then try applying: the gateway preserves the newer record and rejects the stale proposal. Submit a fresh proposal for the new revision.

**A real run of the browser simulation:** a coordinator proposes changing a workshop room, approves revision 1, and then another edit changes the capacity to 20. The proposal becomes stale at revision 2, the record remains in Studio A, and no change receipt is issued. The screenshot below uses synthetic records, not a customer deployment.

![Browser simulation showing revision 2, stale proposal from revision 1, preserved room Studio A and 20 seats, and zero receipts](docs/visuals/stale-approval.webp)

## What is being integrated?

```text
 App/AI suggestion     Human reviewer       Executor
       |                    |                   |
       +-- propose -------> |                   |
              stored proposal bound to revision |
                            +-- approve ------->|
                                       BEGIN IMMEDIATE
                                          revision check
                                          record + receipt
                                       COMMIT
                                             |
                                       SQLite outbox
                                             |
                                   independent consumer
                                  (separate SQLite database)
```

The same pure transition engine drives the static browser experience and a local Node HTTP server. The backend locks before reading the current revision and commits the updated record and receipt together. It keeps a simple snapshot row for clarity, plus a separate SQL outbox. The downstream consumer reads a structured event, checks its revision and prior state, deduplicates by source/event ID, and updates its own separate SQLite projection. A duplicate delivery is a no-op; an out-of-order or missed update requires a refresh. This is a small-scale teaching implementation, not an event broker or delivery guarantee.

## External provider adapter: reviewed calendar changes

The [Google Calendar-shaped conditional update adapter](src/adapters/README.md) adds a synthetic localhost HTTP provider, ETag-bound approval, 412 stale rejection and read-back reconciliation with a private operation marker after a lost successful response. It records dispatch intent durably and does not blindly retry. Run `node src/adapters/calendar-example.mjs`. Four scenarios and 14 additional tests; no Google account access or live provider writes were performed.

## Applications

| Business problem | What changes | Why review matters |
|---|---|---|
| Education workshop | Room assignment, maximum seats | A pending room change must not erase a newer capacity change. |
| Logistics dispatch | Dock, urgency | A dispatcher may change urgency while routing is awaiting review. |
| Clinic administration | Facilities desk, administrative queue | Ticket handoff should not undo a new queue assignment. No patient data or clinical decisions. |
| Legal operations | Template review team, stage | An earlier handoff should not undo newly recorded review status. No legal decisions or advice. |

## Run the HTTP API

`npm start` starts a synthetic API, bound to **127.0.0.1 only** (default port 8789). It prints four random, ephemeral role-specific demo tokens. These are intentionally local substitutes for real authentication, not production credentials. Optional `DEMO_DB` sets a database path; default is `gateway-local.sqlite`. The server does not serve the static browser demo. Open it separately.

For commands below, copy the corresponding token from the terminal into a shell variable: `PROPOSER`, `REVIEWER`, `EXECUTOR`, or `EDITOR`. Never publish bearer tokens.

```bash
curl -s http://127.0.0.1:8789/commands \
  -H "Authorization: Bearer $PROPOSER" -H "Content-Type: application/json" \
  -d '{"type":"propose","recordId":"EDU-104","changes":{"room":"Studio B"},"requestId":"example-001"}'
```

The response includes the proposal ID. For a fresh database it is `CHG-0001`. Substitute the actual returned ID when using an existing database.

```bash
curl -s http://127.0.0.1:8789/commands \
  -H "Authorization: Bearer $REVIEWER" -H "Content-Type: application/json" \
  -d '{"type":"approve","proposalId":"CHG-0001"}'

curl -s http://127.0.0.1:8789/commands \
  -H "Authorization: Bearer $EXECUTOR" -H "Content-Type: application/json" \
  -d '{"type":"apply","proposalId":"CHG-0001"}'

curl -s http://127.0.0.1:8789/receipts \
  -H "Authorization: Bearer $EXECUTOR"
```

For a stale version, the API returns HTTP 409 and persists the stale terminal status. For an invalid operation such as a proposer attempting to approve, it returns a typed error, with no state change. All mutation commands bind roles to the server token, not to JSON fields supplied by the caller. The consumer example intentionally runs in a separate in-memory SQLite database.

## Scope and limitations

- The browser engine uses memory only. Local HTTP API persistence and atomicity are exercised separately through the store tests.
- A person playing different roles in the demonstration is not genuine multi-person authorization. Production needs corporate identity/SSO, tenant and record authorization, separate identities, expiry and revocation policy, controlled administrator changes, audit retention, and accessible actual reviewer UI.
- No live cloud database, AI model, workflow product or partner service was run. Receipts follow a CloudEvents-shaped structure; no conformance certification is claimed. For production, configure a globally unique event source/ID, authentic transport, validation, restricted outbox reads, downstream dedupe and recovery. The synthetic consumer rejects a missing prior record revision; it does not implement automatic refresh, retry scheduling or message-broker delivery.
- Snapshot storage and one SQLite write transaction provide clarity, not scale. Production may use normalized domain tables, per-record concurrency, migrations, backups and a dedicated transactional outbox. A database administrator can alter this demonstration's database; the audit history is not tamper-proof.
- The demo is limited to explicit fields and permitted values. Never auto-approve generated proposals; use human authorization for the actual consequences. No financial, legal, clinical, safety-critical or compliance conclusion is implied.

## What is verified?

The original 33 locally passing gateway tests exercise separated role checks, input allowlists, approval binding, stale revisions, duplicate requests, two proposals for the same revision, transactional rollback if outbox insertion fails, persistence across reopening, two independent SQLite connections, an actual localhost HTTP server, and an independent event consumer that rejects duplicate/conflicting or out-of-order deliveries. The Chrome browser check (`npm run test:browser`; set `CHROME_PATH` if needed) exercised 16 scenario paths at 1440px and 390px, with no exceptions or horizontal overflow. Re-run tests in your environment; there is no claimed production performance or customer result.

## Files

- `src/core.mjs`: shared rules and transitions
- `src/store.mjs`: transactional SQLite gateway/outbox
- `src/server.mjs`: localhost HTTP API adapter
- `src/consumer.mjs`: independent SQLite projection and receipt handling
- `src/example.mjs`: repeatable working example
- `docs/`: static deployment-ready HTML, CSS and JS generated by `npm run build`
- `approval-bound-change-gateway.html`: single-file offline demo
- `templates/change-contract.json`: starter commands and receipt-contract template
- `templates/SKILL.md`: reusable implementation instructions, independent of AI vendor

## Primary references

- [Node.js SQLite documentation](https://nodejs.org/api/sqlite.html): built-in database adapter and statement binding
- [SQLite transaction documentation](https://sqlite.org/lang_transaction.html): transaction acquisition and concurrency
- [CloudEvents specification](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md): event context fields and source/ID uniqueness
- [OWASP Transaction Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html): authorize significant transaction data and enforce a final application gate
- [HTTP Semantics RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html#name-if-match): version preconditions and the lost-update problem (this demonstration uses application-level revision checks, not the If-Match header)

Independent educational reference by Agentic Finance HQ. No endorsement or affiliation with any named specification, vendor or organization is implied.
