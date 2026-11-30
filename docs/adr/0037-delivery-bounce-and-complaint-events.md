# ADR-0037: What happened to a sent message is read from the sending service's events, matched by its id, kept for each recipient

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#33](https://github.com/cloudhal-dev/podbay/issues/33)
- Builds on: [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md), decisions 6, 7 and 14 (the service's answer, what cannot be known, a message that left). Beside it: [ADR-0030](0030-inbound-mail-goes-through-a-queue.md), proposed at the same time for #16 (inbound mail through a queue), and [ADR-0036](0036-a-mailbox-answers-to-more-than-one-address.md) (a mailbox with more than one address), both accepted with this record on 2026-11-30.
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. The research comment on #33 (2026-11-20) was read first and every fact it names was read again today at its source, as `index.md` or in the changelog. The facts this record relies on, and two corrections to the [ledger](../cloudflare/ledger.json), are proposed in the report that comes with it; the ledger is not changed here. One fact the whole record turns on **needs verification** by a live check. Nothing of this record is built.

## Context

When the sending service takes a message, Podbay records `sent`, keeps the service's id beside the message (`submissions.service_id`, written by `markSent` in `modules/mail/worker/durableObject/submissions.ts`) and moves it to Sent. Nothing reads that id again. Whether the message reached anyone, came back or was reported as unwanted is never learned, and a message whose answer was lost stays "may have been sent" for ever ([status](../status.md), section 3; ADR-0016, decision 7).

Issue #33 asks for three things: the platform's events in the ledger, a record of how an event settles a message whose outcome is unknown, and a bounce shown on the message it belongs to. The figures of the administration area (#130) wait for the last of these.

It is a decision because it adds an entry point (a queue consumer, boundary B8), a binding of the deployment, tables of the mailbox's database, what a sent message says, and a step for whoever installs Podbay.

## Findings

### The platform, read on 2026-11-30

- **Six events.** "Six event types are published: `message.delivered`, `message.deferred`, `message.bounced`, `message.failed`, `message.rejected`, and `message.complained`" (changelog, 2026-07-15). Delivered is "Triggered when the recipient mail server accepts the message"; deferred when "a temporary delivery failure occurs and delivery retries are still pending"; bounced "when a permanent bounce occurs, or when temporary delivery retries are exhausted"; failed on "an internal or non-SMTP delivery error"; rejected "before delivery by policy, including suppression, validation rejection, or spam rejection"; complained when "a delivered message is marked as spam by the recipient through a feedback loop" ([event subscriptions](https://developers.cloudflare.com/email-service/reference/event-subscriptions/index.md), updated 2026-10-15).
- **What one carries.** The page gives examples and no schema: `type`, `source` (`zoneId`, `domain`), `payload` (`eventId`, `messageId`, `sender`, `recipient`, `subject`, `terminal`, `delivery` with a status and SMTP codes and text, and `bounce`, `rejection`, `failure` or `complaint` by kind) and `metadata` (`accountId`, `eventSubscriptionId`, `eventSchemaVersion` 1, `eventTimestamp`). The complained example has no `subject`. Each event names **one** recipient. `terminal` is false only for deferred.
- **How they arrive.** Published to a queue the deployer chose; "Each subscription is scoped to one sending domain" (same page), made once in the dashboard or with `wrangler queues subscription create` ([manage subscriptions](https://developers.cloudflare.com/queues/event-subscriptions/manage-event-subscriptions/index.md), 2026-04-21). A Worker reads them as a consumer, with no account token: "add a `queue()` function to the default export of the Worker" ([Queues JavaScript APIs](https://developers.cloudflare.com/queues/configuration/javascript-apis/index.md), 2026-07-06).
- **Which sends they are for.** The page says events are published "for messages sent from an enabled sending domain to verified destination addresses" (the last three words a link). Read plainly that is only mail to the account's verified destination addresses; the changelog says nothing of the kind. **Needs verification**: which recipients have events.
- **Delivery of a queue message.** At least once: messages "may be delivered more than once" ([delivery guarantees](https://developers.cloudflare.com/queues/reference/delivery-guarantees/index.md), 2026-04-21). Not in order: "Queues does not guarantee that messages will be delivered to a consumer in the same order in which they are published" ([how Queues works](https://developers.cloudflare.com/queues/reference/how-queues-works/index.md), 2026-04-21). A batch is retried whole "unless you have explicitly acknowledged a message"; after the last retry (three by default) a message is deleted or written to a dead-letter queue ([batching and retries](https://developers.cloudflare.com/queues/configuration/batching-retries/index.md), 2026-04-21).
- **One handler, many queues.** "you can use the same consumer with multiple queues", and a batch says which queue it is from (`batch.queue`; `readonly queue: string;` in the types the installed Wrangler 4.168.0 generates). A Worker has one `queue` handler.
- **Cost.** Queues are on both plans: Workers Free includes "10,000 operations/day", and a message costs about three operations ([Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/index.md), 2026-10-30).
- **Suppression.** The service keeps a list for each sending domain: complaints without end, hard bounces for seven days, or without end when the mailbox or domain does not exist, and "Eligible soft-bounce suppressions last 24 hours by default" ([suppressions](https://developers.cloudflare.com/email-service/concepts/suppressions/index.md), 2026-09-25). With the domain's setting **Drop suppressed recipients** "off by default", a send to a suppressed recipient, or from a suppressed sender, is refused whole with `E_RECIPIENT_SUPPRESSED` ([Workers API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/index.md), 2026-11-24). With it on, the service "Removes suppressed recipients and processes the remaining recipients": the send succeeds, and only an event could say that one recipient was left out. The list is read and changed with an account token only.
- **Needs verification by a live check:** that an event's `messageId` is the `messageId` the send returned (the pages do not say; their examples do not look like the same kind of id); how long an event takes; whether the service's `messageId` is the `Message-ID` field of the message that left.

### What the code does today

- `submissions.service_id` holds the service's id for a message that is `sent`. There is no index on it.
- A message whose handover got no answer is `failed` with `unknown`, has no `service_id`, is in Drafts again and says it may have been sent (ADR-0016, decision 7). A person decides; sending it again may send it twice.
- `wrangler.jsonc` binds no queue; the Worker exports `fetch` and `email` (`workers/app.ts`). B8 (queues) is "Not built yet" in the security skill, with the invariant that every consumer declares who may produce for it and validates each message with a schema, and that "A queue message carries pointers and opaque ids, not mail".
- The open app is told of a change in four counters (`delivery`, `mail`, `labels`, `settings`, `modules/mail/shared/live.ts`, ADR-0013).

## Options

How Podbay learns what happened:

| | Option | For | Against |
|---|---|---|---|
| A | **The events queue and a consumer in the Worker** | Bindings only; the platform's own record of each recipient | One queue and one subscription for each sending domain, made by the deployer; events may not cover every recipient (needs verification) |
| B | The platform's analytics | Nothing to install | Needs an account token |
| C | Bounce messages that arrive as mail | No new binding | The return path is the platform's; nothing documented says a bounce reaches the mailbox, or in which form |

How an event finds its message:

| | Option | For | Against |
|---|---|---|---|
| D | **By the sender to the mailbox, then by `messageId` to the message, then by the recipient to one of its recipients** | Exact once the live check holds; every step reads a value Podbay stored | Settles nothing for a message that has no `service_id` (an `unknown`) |
| E | By sender, recipient, subject and time | Also finds an `unknown` | A guess: two messages with the same subject to the same person within a day are one |

How the consumer stands beside ADR-0030's:

| | Option | For | Against |
|---|---|---|---|
| F | **Two queues, one `queue` handler that sends each batch by `batch.queue` to its own consumer** | Each queue keeps its own producer, schema, retries and dead-letter rule; inbound mail is Podbay's own pointer, an event is the platform's text | A dispatch to test |
| G | One queue for both | One binding less | Two producers on one queue, a schema that is a union of two, and a retry rule that fits neither |

## Decision

Options A, D and F. Everything here is proposed.

1. **Events come through a queue the deployer makes**, with a consumer in Podbay's one Worker, and a subscription for each sending domain that the setup guide and the installer (#44) describe. Podbay has no producer binding for this queue: it never writes to it.
2. **One `queue` handler, two consumers.** The handler compares `batch.queue` with the names the configuration gives and hands the batch to the events consumer or to ADR-0030's inbound consumer. A batch of a queue it does not know is not acknowledged and is logged by its name alone. The two share the handler and nothing else: each has its own schema, retries and dead-letter rule. If ADR-0030 is not accepted the handler has one consumer, and nothing below changes.
3. **Every event is held to a strict schema** before anything is read from it: `type` one of the six, `source.type` `email.sending`, `metadata.eventSchemaVersion` 1, `eventId` and `messageId` strings of bounded length, `sender` and `recipient` that `mailboxAddressFor` takes, `terminal` a boolean, `eventTimestamp` a time, and a bounce type `hard` or `soft` when there is one. Anything else is acknowledged and dropped, and the log says which rule it failed, never what it held.
4. **Matching (option D).** The sender, through `mailboxAddressFor`, picks the mailbox in the index (every address of a mailbox, once ADR-0036 is built); no mailbox, nothing more. In the mailbox's object the `messageId` picks the row of `submissions` whose `service_id` it is (a new index on that column); no row, nothing more. The recipient must be one of that message's To, Cc or Bcc; otherwise nothing more. An event that matches nothing is acknowledged and changes nothing: it never makes a row.
5. **The live check comes first.** Until the ledger records that an event's `messageId` is the send's, the consumer is not switched on (its configuration is not in the deployment) and nothing is shown. If the ids turn out to differ, this record is looked at again, not bent to option E.
6. **A state for each recipient.** A table `deliveries` in the mailbox's database: the message, the recipient, the state (`deferred`, `delivered`, `bounced`, `failed`, `rejected`, `complained`), for a bounce whether hard or soft, the enhanced status code when it is three numbers separated by dots, the event's time, and the event's id. Nothing else of the event is kept: not its subject, not the remote server's text, not the provider. A row goes with its message.
7. **Repeated and late events.** An event whose `eventId` was seen in the last 30 days changes nothing (`delivery_events_seen`: the id and when, pruned as rows are written, never by the alarm). States are ranked, `deferred` < `delivered` < `bounced`, `failed`, `rejected` < `complained`; a state is replaced only by one of a higher rank, so an event that arrives late never takes a message back to an earlier state, and one of the same rank keeps what came first. Each message of a batch is acknowledged on its own once its write is done; a failure of the index or the object retries that message with a growing delay; after the queue's last retry it is dropped. No dead-letter queue: a lost event loses a mark, never mail.
8. **An `unknown` is not settled from events.** Such a message has no `service_id`, so option D cannot reach it, and option E is a guess about whether mail left. It stays as ADR-0016 left it: a person decides. Settling it is the lead's question 2.
9. **What the person sees.** A sent message's details say for each recipient, once an event came: delivered; delayed, still being tried; came back, for good or for now; not sent by the service; refused before sending (with the reason the service gave, in Podbay's words: held back after an earlier bounce or complaint, refused as spam, or not valid); reported as unwanted by the recipient. A line of Sent with a recipient that came back, was refused, failed or complained is marked, and `is:bounced` finds them. Nothing is shown for a message with no event: silence is not "delivered". The words are the app's, never the event's text.
10. **The open app is told** by the `mail` counter of ADR-0013 when a state changes. No fifth counter.
11. **Suppression is said plainly.** A send refused with `E_RECIPIENT_SUPPRESSED` stays final for that send (ADR-0016, decision 6), and the app's words for it change: the recipient, or the sender, is held back by the sending service after an earlier bounce or complaint, which may last a day or for good. Today's words say the recipient "does not take mail from this domain any more", which is wrong for a soft bounce.
12. **Figures.** The counts of #130 (bounced, complained, by day) are read from `deliveries`, under the rules of [ADR-0019](0019-figures-in-the-administration-area.md). Which figures is #130's.

### Questions for the lead

1. **Is the events queue part of every installation?** (a) **Recommended:** yes, made by the installer with its subscription for each sending domain; without it a sent message says nothing more than today. (b) Optional, off by default, named in the guide. *Answered on 2026-11-30: as recommended, (a), yes.*
2. **May an event settle an `unknown`?** (a) **Recommended:** no (decision 8): a guess about whether mail left is not shown as a fact. (b) Yes, when exactly one `unknown` of the mailbox has the event's sender, recipient and subject and failed within the day before the event, and was not changed since; it then becomes `sent`, with the event's `messageId`. *Answered on 2026-11-30: as recommended, (a), no.*
3. **Does a queue message that carries a recipient and a subject fit B8?** The invariant says a queue message carries pointers, not mail; these events are the platform's, about mail the mailbox sent. (a) **Recommended:** accept it for this queue only: Podbay does not produce it, keeps nothing of it but the state (decision 6), and logs nothing of it. (b) Do not build this until the platform offers events without the subject. *Answered on 2026-11-30: as recommended, (a), accepted for this queue only.*
4. **Is a bounce brought to the person, as a failure is (#34)?** (a) **Recommended:** yes, with a note when the mailbox is opened, told once in each browser as `UnsentNotifier.tsx` does. (b) Only the mark on the line and in the details. *Answered on 2026-11-30: as recommended, (a), yes.*

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B8: queues | Whoever can write to the queue (anyone with that right in the deployer's account), and the platform: every field of an event | No producer binding in Podbay (decision 1); the strict schema (decision 3); matching that reads stored values only (decision 4); only the state is kept (decision 6) | In the Workers runtime, with events made for the test: an event of an unknown type, version or shape, an address that `mailboxAddressFor` refuses, a sender that is no mailbox's, a `messageId` that is no message's, a recipient that is not one of the message's, each changes no row and writes nothing to the log but its rule; a valid event marks exactly its recipient; a test that greps the code holds that nothing writes to the events queue |
| B4: per-mailbox authorisation | An event that names one mailbox's sender and another's `messageId` | The `messageId` is looked up only inside the mailbox the sender picked | An event with mailbox A's sender and a `messageId` of mailbox B changes nothing in either |
| B8: repeats and order | The queue: the same event twice, events out of order | `delivery_events_seen` and the ranks (decision 7) | The same event twice is one change; `bounced` then `delivered` stays `bounced`; `delivered` then `complained` becomes `complained`; a batch with one failing message acknowledges the others |
| B2: what is drawn | The remote server: the SMTP text, which an event carries | The text is never kept or drawn (decisions 6 and 9) | A `smtpResponse` and a `reason` holding markup are nowhere in the mailbox's rows or the answer of a message |
| B6: the outbound sender | Nobody: an event never sends | Nothing in the consumer reaches the send binding | `pnpm static sender` still passes; the consumer's files read no send binding |

## Persisted formats, routes and names (rule D12)

- A queue consumer in `wrangler.jsonc` and a variable that names the queue for the dispatch (decision 2); the names are chosen when built and are the deployer's to change.
- The tables `deliveries` and `delivery_events_seen` and an index on `submissions(service_id)`, in one migration of the mailbox's database (the next free number at build time; today's last is `22_recipient_names`).
- The delivery states for each recipient in the answer of a sent message, and the search word `is:bounced`.
- The codes and words of the app for the six states and the reasons of a refusal.

## What is not decided here

- Settling an `unknown` (question 2).
- Reading or changing the platform's suppression list, which needs a token.
- Joining a reply to sent mail by the service's `messageId`, if the live check shows it is the `Message-ID` that left.
- What the assistant or MCP may read of a delivery state.
- Which figures of #130 use the states.

## Consequences

- `docs/status.md`: the line "nothing uses it: no delivery, bounce or complaint event is read" closes when this is built, and B8 in the security skill gets its first consumer.
- The live check is planned with the lead and may share a day with ADR-0015's (decision 19): one message from a real domain of the test zone to an address that bounces and one that takes it, to see the ids, the time an event takes and which recipients have events.
- The work comes in the usual order: the ledger entries; the schema with unit tests; the consumer, the matching and the tables, with tests in the Workers runtime; the app's words and marks; a browser test; the setup guide and the installer contract; the documents.

## Triggers

Look again when one of these is true:

- The live check finds that the ids differ, or that events come only for verified destination addresses.
- The platform publishes a schema for the events, a version 2, or an event that names several recipients.
- ADR-0030 is decided otherwise (decision 2).
- A delivery state is found on the wrong message or the wrong recipient.

## Sources

- Issue [#33](https://github.com/cloudhal-dev/podbay/issues/33) and its research comment of 2026-11-20; issues #16, #34, #44 and #130.
- Platform pages read on 2026-11-30 as `index.md`: [event subscriptions](https://developers.cloudflare.com/email-service/reference/event-subscriptions/index.md) (2026-10-15), [events and schemas](https://developers.cloudflare.com/queues/event-subscriptions/events-schemas/index.md) (2026-09-25), [manage subscriptions](https://developers.cloudflare.com/queues/event-subscriptions/manage-event-subscriptions/index.md) (2026-04-21), [delivery guarantees](https://developers.cloudflare.com/queues/reference/delivery-guarantees/index.md) (2026-04-21), [how Queues works](https://developers.cloudflare.com/queues/reference/how-queues-works/index.md) (2026-04-21), [batching and retries](https://developers.cloudflare.com/queues/configuration/batching-retries/index.md) (2026-04-21), [JavaScript APIs](https://developers.cloudflare.com/queues/configuration/javascript-apis/index.md) (2026-07-06), [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/index.md) (2026-10-30), [suppressions](https://developers.cloudflare.com/email-service/concepts/suppressions/index.md) (2026-09-25), [Workers API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/index.md) (2026-11-24); the changelog post [Subscribe to Email Sending events with Queues](https://developers.cloudflare.com/changelog/post/2026-07-15-event-subscriptions/) (2026-07-15); `MessageBatch` in the types generated by Wrangler 4.168.0 (`worker-configuration.d.ts`).
- The ledger: `runtime.send_email.result`, `runtime.send_email.no_idempotency_key`, `runtime.send_email.error_codes`, `limit.queues.message_size`.
- The repository at 55dcb3a: `modules/mail/worker/durableObject/submissions.ts`, `modules/mail/worker/durableObject/leaving.ts`, `modules/mail/worker/durableObject/migrations.ts`, `modules/mail/shared/sending.ts`, `modules/mail/shared/live.ts`, `app/lib/sending-words.ts`, `workers/app.ts`, `wrangler.jsonc`, `.claude/skills/podbay-security/SKILL.md` (B8).
- [ADR-0013](0013-the-mailbox-tells-the-open-app.md), [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md), [ADR-0019](0019-figures-in-the-administration-area.md), [ADR-0036](0036-a-mailbox-answers-to-more-than-one-address.md).
