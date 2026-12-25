# Google Calendar-shaped conditional update adapter

This extension of the approval-bound change gateway handles an external record whose version is controlled by its provider. The example moves a synthetic internal photography workshop to another room. Similar patterns can support training schedules, shared resources or other reviewed event changes.

**What actually runs:** Node localhost HTTP fixture mimicking the relevant Google Calendar event operations and SQLite journal that persists dispatch intent before sending a conditional PATCH. No Google calls or real calendars. Four example scenarios and 14 adapter tests use actual loopback HTTP, including a socket closing after a successful provider write.

## Run it

With Node.js 24 or later:

```bash
npm test
node src/adapters/calendar-example.mjs
```

The original 33 gateway tests remain unchanged; 14 adapter tests are added (47 total at release-candidate verification).

| Synthetic scenario | Outcome | PATCH attempts | Fixture commits |
| --- | --- | ---: | ---: |
| Normal approval | applied | 1 | 1 |
| Intervening edit | stale | 1 | 0 |
| Lost successful response | applied_reconciled | 1 | 1 |
| Coincidental matching field, missing marker | manual_review | 1 | 0 |

## Why it differs from the original gateway

The original gateway can update the authoritative record and insert its outbox receipt inside one SQLite transaction. An external provider is not part of that transaction. Even when a provider successfully changes a record, the connection can fail before your application gets a response or saves its status. Do not claim atomicity across the network. This extension adds an explicit uncertainty state and read-back instead of re-execution.

## Flow

1. Read the exact allowed synthetic event via a fixed target. Save the provider ETag, current and requested room, proposer identity and a unique operation ID. No write.
2. A distinct trusted reviewer approves the stored proposal. An executor cannot substitute a replacement value.
3. Exclusively claim dispatch in the durable local journal before network I/O. Recheck event eligibility. PATCH only the room plus one application-private operation marker; set the **original** ETag in If-Match and sendUpdates=none. Never adopt a newer ETag without a fresh review.
4. A documented HTTP 412 means the prior ETag did not match. Record stale, preserve the newer provider record and require a new reviewed proposal. No automatic PATCH retry.
5. If the provider response is lost, ambiguous or unverified, perform a read-back. The same operation marker, requested room, and changed ETag support reconciliation for this controlled fixture. Matching room alone cannot establish which request caused the update. Missing or conflicting evidence requires manual review, not another write.
6. A process interrupted between dispatch and local finalization leaves the journal in dispatching. Repeated execution returns that state and does not dispatch again. An operator who has actually stopped the original worker may explicitly invoke recover to read back once.

The localhost HTTP fixture deliberately closes the TCP response before or after a write, updates ETags on manual and application changes, and returns actual HTTP 412 on stale preconditions. Its write count distinguishes a returned status from an actual simulated provider write.

## Reuse

Read calendar-example.mjs for a complete working example. The trusted host supplies synthetic proposer, reviewer and executor identities; CalendarWorkflow.propose records the provider ETag and exact target; approve requires a distinct reviewer; execute accepts a proposal ID only. For durable local storage supply a disposable database path to CalendarJournal, not the default in-memory path. Bind real actors through your server-side authentication before adapting the pattern. Never grant a suggesting model access to OAuth tokens.

## Optional isolated Google provider adaptation (off by default, not tested)

No real Google credentials, account or calendar was accessed or used. A developer who deliberately validates Google API compatibility must create their **own isolated, app-created secondary test calendar** using a separate app identity and disposable synthetic event. Never use an existing personal/business calendar, a primary calendar, shared guests, recurrence, or real event content.

The optional constructor createIsolatedGoogleTestClient requires:
- exact acknowledgment string "I own this isolated app-created synthetic calendar";
- caller-attested scope list containing only https://www.googleapis.com/auth/calendar.app.created;
- explicit @group.calendar.google.com calendar ID and event ID, never primary;
- host-provided token callback from the owner's own authorized OAuth flow, no raw secrets in source/chat/files.

The supplied scope list is an assertion, **not token introspection**. The app owner must verify the OAuth grant. The constructor only configures the client, and does not access Google. An explicit later workflow call would make a request. The real client uses the fixed Google endpoint, refuses redirects and requests a limited partial representation. It validates the allowlisted synthetic event title, marker, status/type, location, ETag, absence of attendees/recurrence, and unlocked state. The test event should have summary "AFHQ synthetic photography workshop", location "Studio A", and extendedProperties.private.afhq_fixture set to "yes"; no attendees or recurrence. The sample does not create it.

The dispatch uses sendUpdates=none, but that parameter is not a guarantee of no email or downstream effect. Never use the sample for events involving other people, or safety-critical schedules. Keep tokens and actual Google access out of the demo. No provider write or calendar creation has been performed.

## Limits

- The private operation marker is not cryptographic proof. Production requires authenticated sender/worker roles, immutable authorization evidence, proper token lifecycle, tenant and calendar isolation, expiry/revocation and monitoring. This reference is not exactly-once remote delivery.
- A later edit may overwrite the marker or room. If read-back does not establish the expected result, stop and review. Old values after a timeout still do not justify blindly retrying.
- The journal stores selected synthetic room/version and target information, not whole Calendar responses, OAuth tokens, descriptions or attendee identities. The adapter is trusted host-side code. Do not expose workflow methods publicly as an unauthenticated service.
- The original worker must actually be stopped before explicit recovery. The journal prevents repeated dispatch claims, not distributed task delivery or lease management.
- Google behavior is implemented from documentation and verified against a localhost fixture, **not Google's actual service**. The Events.patch documentation states that PATCH consumes three quota units; evaluate operation and quota guidance for a real integration.

## Primary references

- [Google Calendar resource versions](https://developers.google.com/workspace/calendar/api/guides/version-resources): earlier ETag in If-Match and HTTP 412 on mismatch.
- [Google Calendar Events.patch](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch): partial updates, endpoint, authorization scopes, notification options and array replacement.
- [Google Calendar extended properties](https://developers.google.com/workspace/calendar/api/guides/extended-properties): private metadata and updating selected properties without replacing unrelated ones.
- [Google Calendar OAuth scopes](https://developers.google.com/workspace/calendar/api/auth): app-created secondary calendar scope and minimizing authorization.
- [Google Calendar errors](https://developers.google.com/workspace/calendar/api/guides/errors): 412 and provider error handling.

Independent educational reference, no Google affiliation or endorsement.
