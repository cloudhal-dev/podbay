# ADR-0030: Inbound mail is filed from a queue, and the mailbox keeps the record of what waits

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#16](https://github.com/cloudhal-dev/podbay/issues/16)
- Builds on: [ADR-0015](0015-the-original-message-is-kept.md) (the arrival's row, the line, the rescue of decision 9) and [ADR-0029](0029-where-mail-rests-and-how-storage-is-named.md) (the place and the names), both of which it leaves as they are.
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. Every platform fact was read that day in the platform's current pages, or in the types the installed tools ship, and is proposed for the [ledger](../cloudflare/ledger.json) under the id named here; what could not be read is marked **needs verification**. Nothing of this record is built.

## Context

The `email` handler stores a message's original and then parses and files it, while the sending server waits for an answer. A slow parse or a busy mailbox is then a failed delivery, and on the Free plan a costly message can stop the handler. The [architecture](../architecture.md) plans a queue between arrival and filing, and the security skill's boundary B8 says "parsing happens only in the inbound consumer". Nothing of it is built: `wrangler.jsonc` binds no queue.

ADR-0015 drew the line this record keeps: before the original is stored a failure throws and Podbay has not taken the message; after it the handler neither throws nor rejects. It also left "inbound through a queue" to a record of its own: "the queue changes who runs steps e to g and nothing above".

It is a decision because it adds a binding and a queue (sticky names), a message format other code consumes, a column in the mailbox's database and a route, and it moves the one place that parses mail.

## Findings

### What Podbay does today (at 55dcb3a)

- **Arrival** (`modules/mail/worker/arrival.ts`, `receiveEmail`): (a) the mailbox is picked by the envelope recipient; (b) a declared size outside 1 byte to 25 MiB is refused; (c) the arrival's row is written in the mailbox (`beginArrival`); (d) the bytes are read exactly and stored under a random key; then, in the same handler, (e) parse, (f) one transaction files the message, runs the mailbox's rules and removes the arrival's row (`fileArrival`), (g) the files' bytes are written; the assistant is woken; and `ctx.waitUntil(pickUp(…))` takes up to three arrivals older than fifteen minutes, each by `claimArrival`, which counts the attempt.
- **Filing happens once per arrival id already.** `fileArrival` reads the arrival's row inside its transaction and answers `gone` when it is not there, writing nothing. So a second attempt at the same arrival cannot make a second message, run the rules twice or owe a second automatic reply. A second attempt does parse again.
- **What cannot be read is still a message**: the parser's refusal and a text too large for a row are filed as `unparsed` with the original; a second attempt at a stale arrival files it as `interrupted`.
- **The mailbox object has one alarm** (`durableObject/alarm.ts`), with one entry for each kind of thing it waits for: snoozed mail, then outgoing mail, then deeds left by their page. `set` is the only function that sets it.
- **The assistant** is woken only for mail filed in the Inbox, by `ctx.waitUntil`, when it is switched on.

### The platform

| Fact | Ledger id (proposed, or in the ledger) |
|---|---|
| A queue message is at most 128 KB | `limit.queues.message_size` (in the ledger) |
| Delivery is **at least once**: a message may be delivered more than once | `runtime.queues.at_least_once` |
| A message that fails is retried three times by default (`max_retries`); then it is deleted, or written to a dead-letter queue if one is configured | `runtime.queues.retries_default`, `runtime.queues.dlq_or_delete` |
| `ack()` on a message keeps it from being delivered again even if the handler fails later; `retry()` asks for it again, with an optional `delaySeconds` up to 24 hours | `runtime.queues.ack` |
| A handler that throws, or whose `waitUntil` promises reject, fails the whole batch | `runtime.queues.batch_failure` |
| `attempts` counts the consumer's attempts at a message, starting at 1 | `runtime.queues.message.attempts` |
| A batch holds 10 messages by default (1 to 100) and waits up to 5 seconds by default (0 to 60) | `runtime.queues.batching` |
| A consumer invocation may run 15 minutes of wall time; its CPU time is 30 seconds by default and can be raised to 5 minutes with `limits.cpu_ms`, which is a setting of the whole Worker | `limit.queues.consumer_time` |
| A Durable Object can produce to a queue | `runtime.queues.producer_in_durable_object` |
| A message in the default `json` format can be previewed from the dashboard | `runtime.queues.dashboard_preview` |
| On Workers Free: 10,000 operations a day, and a message usually costs three (a write, a read, a delete), each retry one more read; retention is 24 hours and cannot be changed. On Workers Paid: a million a month included, retention 4 days by default and up to 14 | `plan.queues.free_operations`, `limit.queues.retention` |
| A queue has a jurisdiction chosen when it is made; a dead-letter queue must have the same | `runtime.queues.jurisdiction`, `runtime.queues.dlq_jurisdiction` (with ADR-0029) |
| Local development simulates queues ("Wrangler runs the same version of Queues as Cloudflare runs globally") | `tooling.queues.local` |
| The test pool gives `createMessageBatch` and `getQueueResult` to call a `queue()` handler and read what it acknowledged and retried; the installed `@cloudflare/vitest-plugin` 1.9.2 ships both | `tooling.vitest.queue_batch` |
| Delivery, bounce and complaint events of the sending service are published to a queue by the platform, and their payload carries the sender, the recipient and the subject | `runtime.email_sending.events` |
| What happens to `send()` on Workers Free when the day's operations are used | **Needs verification** |
| Whether a queue consumer on Workers Free has the Free plan's CPU time per invocation | **Needs verification**: the limits page says consumers "share the same per invocation CPU limits as any Workers do" |
| Whether the test pool and the Vite plugin run a consumer when a test or the dev server sends to a queue | **Needs verification**, by a test in the Workers-runtime tier and one in the browser tier |

## Options

Who rings the queue:

| | Option | For | Against |
|---|---|---|---|
| A | The `email` handler sends the message after step d | Simple | When `send()` fails, the handler has a stored original and nobody to tell; it either parses itself (two places that parse) or leaves the arrival for whoever comes next |
| B | **The mailbox object sends it, when it is told the original is stored, and its alarm sends it again when that fails or nothing filed it** | One producer; what waits is a row with a time in the object that holds the mail, so it is exported and deleted with it; the alarm already exists for this kind of thing | One call more on arrival; the alarm gets one more kind |

When the queue refuses:

| | Option | For | Against |
|---|---|---|---|
| C | The handler parses and files, as today | Mail is filed at once | Parsing is in two places; the case that most needs the queue (a costly message) is the one that falls back to the handler |
| D | **The arrival waits in the mailbox and its alarm rings again** | Parsing stays in one place; nothing is lost, because the original and its row are stored | Mail can be late while the queue refuses: for a day, if the Free plan's operations are what ran out |

Where mail that cannot be filed is kept:

| | Option | For | Against |
|---|---|---|---|
| E | A dead-letter queue | The platform's own mechanism | It holds a pointer, not mail; it is seen by whoever has the account's dashboard, not by the mailbox's people; it outlives a deleted mailbox; one more name for every installation |
| F | **The arrival's row in the mailbox, counted for the people of the mailbox, and filed as `interrupted` when the rules of ADR-0015 say so** | The record is where the mail is; it is deleted and exported with the mailbox; nothing depends on the queue keeping anything | A queue message that runs out of retries is simply deleted, and the alarm rings again |

Delivery events (#33):

| | Option | For | Against |
|---|---|---|---|
| G | One queue for both | One binding | The platform writes the events, with addresses and subjects; inbound pointers carry neither. A flood of one would hold up the other |
| H | **Two queues, one `queue()` handler that tells them apart by the shape of the message** | Each has its own producer, schema and retention; a Worker has one `queue()` handler, so the split is in code | Two queues to make |

## Decision

Options B, D, F and H. Every point is proposed; the questions below are the lead's.

**The queue**

1. **One queue for inbound mail**, bound as `INBOUND`. The queue's name is the deployer's, `podbay-inbound` in the repository's configuration, made in the instance's place (ADR-0029, decision 1). The Worker is its only consumer. No dead-letter queue is configured.
2. **A message is a pointer and nothing else**: `{ "v": 1, "kind": "arrival", "mailbox": "mbx_…", "arrival": "<uuid>" }`, in the default `json` format. The mailbox is named by its id in the index, never by its address, because a message can be read in the dashboard. No address, subject, size, key or byte of mail is in it.
3. **The consumer takes one message at a time**: `max_batch_size` 1 and `max_batch_timeout` 0. A message costs the same whatever the batch, and alone each parse has a whole invocation's time and memory to itself; mail is filed without waiting for a batch to fill. `max_retries` stays at its default, 3.

**Arrival**

4. **Steps a to d are unchanged, and so is the line.** After the bytes are stored the handler calls the mailbox object once, `arrived(id)`. The object marks the arrival `ring_at` = now + 15 minutes and sends the pointer to `INBOUND`. If the send fails, the row keeps its `ring_at`, the alarm is set (by `set` in `alarm.ts`), and the call still answers. The handler answers the sending server when that call returns, never before the original is stored, and it no longer parses, files, writes files or takes up stale arrivals. After step d it neither throws nor rejects, as ADR-0015 decided.
5. **The mailbox object is the only producer.** The architecture's B8 rule, "every consumer declares who may produce for it", is held by a static check: `INBOUND.send` appears in one function of the mailbox object and nowhere else.

**Filing**

6. **The consumer files** with today's steps e to g, moved out of `arrival.ts` into the consumer: it checks the message against a strict schema; finds the mailbox's row in the index by its id (none: the mailbox was deleted, and the message is acknowledged); reaches the object by that row (ADR-0029, decision 3); reads the original from the bucket by the key in the arrival's row; then claims the arrival, which counts the attempt, so that only an attempt that reached the parser counts; parses; files with `fileArrival`; writes the files; wakes the assistant when it is on and the message is in the Inbox; and acknowledges.
7. **Exactly once from the mailbox's point of view** is the arrival's id, as today: only a call that finds the arrival's row files it, in one transaction that removes the row; any later delivery of the same pointer finds `gone`, is acknowledged, and does nothing else. The rules, the automatic reply and waking the assistant follow only a filing that wrote the row.
8. **What can go wrong, and what follows.**

   | Case | What the consumer does |
   |---|---|
   | The message does not match the schema | Acknowledged, logged by count (`inbound.queue_refused`), nothing else |
   | The arrival's row is not there | Acknowledged: it was filed or removed |
   | The original is not in the bucket | The row is removed (`dropArrival`), as today |
   | The parser refuses the message, or its text is too large for a row | Filed as `unparsed`, as today |
   | Its second attempt at parsing (the arrival's own count) | Filed as `interrupted` without parsing, as today: a message that stopped the parser once is not given to it again |
   | The object or the bucket cannot be reached | `retry` with `delaySeconds` of 30 times the message's `attempts`; when the queue gives up, the message is gone and the arrival's row is not: its `ring_at` brings it back |

9. **The alarm rings again.** A new entry of `TIMED` in `alarm.ts`, after deeds: for each arrival whose `ring_at` has passed, up to ten in one run, it moves `ring_at` 15 minutes on and sends the pointer again. An arrival is never removed by the alarm, and nothing but filing or `dropArrival` removes one. This replaces `pickUp` in the handler.
10. **Mail that cannot be filed is visible.** `GET /api/v1/mailboxes/:mailboxId/arrivals` answers `{ waiting, oldest }`: how many arrivals are older than 15 minutes and when the oldest came, nothing of their content. It needs `mailbox.read`, so a person without a membership gets 404, whatever they manage. The app shows one line in the Inbox when `waiting` is above zero: that messages have arrived and are not filed yet, and that nothing is lost. What fails is logged by the arrival's id, never by an address.

**Events and tests**

11. **Delivery events get their own queue.** The record for #33 names it and decides what an event does. This record fixes only that the Worker's one `queue()` handler tells the two apart by the shape of the message, each by its own strict schema, and acknowledges a message that matches neither; it never tells them apart by the queue's name, which is the deployer's.
12. **How it is tested.** The consumer's steps are a function that takes a pointer and the bindings, tested in the Workers runtime by calling `queue()` with `createMessageBatch` and reading `getQueueResult`, and by calling the mailbox object directly. Arrival is tested with a queue binding of the tests that records what was sent and can be made to fail. Whether the local runtime also runs the consumer when the handler sends is recorded by one test and does not decide the design. In the browser tier, a message delivered to the local endpoint must appear in the Inbox; if the local runtime does not run consumers, that test calls the consumer from the server of the tests, and says so.

**Questions for the lead**

- **Q1. When the queue refuses a message, does the handler file it itself (option C)?** Recommended: no; the arrival waits in the mailbox and is rung again (option D), so parsing stays in one place. The cost is mail that is late, never lost, while the queue refuses. *Answered on 2026-11-30: as recommended, no, option D.*
- **Q2. Is there a dead-letter queue (option E)?** Recommended: no; the arrival's row is the record and the app shows what waits (option F). *Answered on 2026-11-30: as recommended, no, option F.*
- **Q3. Do delivery events share the queue (option G)?** Recommended: no; two queues and one handler (option H). *Answered on 2026-11-30: as recommended, no, option H.*
- **Q4. Is filing allowed to be late on Workers Free, where a day has 10,000 queue operations, about 3,300 messages?** Recommended: yes, and the setup guide says so. The other answer is to keep filing in the handler on the Free plan, which keeps today's failure there. *Answered on 2026-11-30: as recommended, yes.*

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B1: inbound mail | A stranger: the bytes, which now wait between two invocations | The line of ADR-0015 is unchanged (decision 4); parsing in one place (decisions 4 and 5) | In the Workers runtime: after step d the handler neither throws nor rejects, also when the queue's `send` fails; then the arrival's row has its `ring_at`, the alarm is set, and nothing was parsed in the handler; the same pointer delivered three times, also at the same time, makes one message, runs a filter once and owes one automatic reply; a message whose parsing throws is filed as `interrupted` at its second attempt. A static check finds no import of the mail parser outside the consumer |
| B8: queues | Anyone who can send to the queue (the account's dashboard, the API) | A strict schema (decision 8); a pointer names only an arrival that must already be in the mailbox, under an id nobody outside it knows | A message with an address, an extra field, another `v`, a mailbox id of the wrong shape or an unknown arrival is acknowledged and changes nothing; a pointer naming an arrival of mailbox A sent as mailbox B files nothing in either. No message the object sends holds `@`, a subject or a key |
| B4: per-mailbox authorisation | A member; a non-member | `GET …/arrivals` under `mailbox.read` | 404 to a non-member and to a manager without a membership; 401 without a session; the answer holds two fields |
| B4 (S13): deletion | Whoever deletes a mailbox | `purge` removes the arrivals with everything else; a pointer to a deleted mailbox is acknowledged (decision 6) | After a mailbox is deleted with an arrival waiting, the consumer and the alarm leave no row and no object behind and write nothing into a mailbox made again at the same address |

## Persisted formats, routes and names (rule D12)

- The binding `INBOUND`; the queue `podbay-inbound` (the deployer's name, in `wrangler.jsonc` under `queues.producers` and `queues.consumers`, with `max_batch_size` 1, `max_batch_timeout` 0).
- The message `{ v: 1, kind: "arrival", mailbox, arrival }`.
- The column `arrivals.ring_at`, by one migration of the mailbox's database with the next free number at build time (today's last is `22_recipient_names`).
- The method `arrived(id)` of the mailbox object, and the alarm's kind `ringing`.
- The route `GET /api/v1/mailboxes/:mailboxId/arrivals` (`mailbox.read`) and its fields `waiting` and `oldest`.
- The log events `inbound.queued`, `inbound.ring_failed`, `inbound.queue_refused`.
- A `queue` handler in `workers/app.ts`, beside `fetch` and `email`.

## What is not decided here

- What a delivery event does to a sent message (#33), and its queue's name.
- Moving outgoing mail to a queue: [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md) decided it leaves from the mailbox's alarm.
- Raising the consumer's CPU time with `limits.cpu_ms`, which would raise it for every request of the Worker.
- Parsing again from the original after a parser is corrected.

## Consequences

- `arrival.ts` keeps steps a to d; steps e to g and the rescue move to the consumer and the alarm. `ctx.waitUntil` is no longer used on arrival.
- `docs/architecture.md`, the row "Inbound", becomes true when this is built; `podbay-security`, B8, gets its first code and proof, and B1 its line about the parser.
- The ledger gains the entries of the findings, and the two facts that need verification are read again or tried before the build.
- The installer contract adds a queue to what is made, in the instance's place.

## Triggers

Look again when one of these is true:

- The platform documents what `send()` does when the Free plan's operations are used, or changes them.
- Mail is seen late for longer than the alarm's interval, or a pointer is seen filed twice.
- The record for #33 is written.
- A queue gains a way to hold messages per mailbox, or the mailbox object a way to parse within its own limits.

## Sources

- Issues [#16](https://github.com/cloudhal-dev/podbay/issues/16) and [#33](https://github.com/cloudhal-dev/podbay/issues/33).
- Platform pages read on 2026-11-30 as `index.md`: `queues/platform/limits` (updated 2026-10-30), `queues/platform/pricing` (2026-10-30), `queues/reference/delivery-guarantees` (2026-04-21), `queues/configuration/batching-retries` (2026-04-21), `queues/configuration/dead-letter-queues` (2026-10-12), `queues/configuration/javascript-apis` (2026-07-06), `queues/configuration/configure-queues` (2026-04-21), `queues/configuration/local-development` (2026-10-12), `queues/configuration/data-location` (2026-10-12), `workers/testing/vitest-integration/test-apis` (2026-11-18), `email-service/reference/event-subscriptions` (2026-10-15), `email-service/api/route-emails/email-handler` (2026-11-17).
- Installed types: `worker-configuration.d.ts` generated with workerd 1.20261123.1 (`Queue`, `MessageBatch`, `Message`); `@cloudflare/vitest-plugin` 1.9.2.
- The repository at 55dcb3a: `modules/mail/worker/arrival.ts`, `modules/mail/worker/durableObject/originals.ts` (`fileArrival`, `claimArrival`), `modules/mail/worker/durableObject/alarm.ts`, `workers/app.ts`, `wrangler.jsonc`, `docs/architecture.md`, `.claude/skills/podbay-security/SKILL.md` (B1, B8).
- [ADR-0015](0015-the-original-message-is-kept.md), decisions 5, 6, 9 and 11; [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md); [ADR-0029](0029-where-mail-rests-and-how-storage-is-named.md).
