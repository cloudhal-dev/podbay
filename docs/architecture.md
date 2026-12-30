# Podbay: architecture

- Status: **Accepted** (2026-11-17, [ADR-0001](adr/0001-founding-decisions.md)). Describes the target. The [roadmap](#7-roadmap) says what exists today.
- Companion documents: [feature scope](feature-scope.md), [sign-in and access](auth-and-access.md), [engineering rules](engineering-rules.md).
- Cloudflare facts below were read from the cited pages on 2026-11-16 (UTC) and are recorded, with the quote that supports each, in the [ledger](cloudflare/README.md). They are re-checked whenever the code that depends on them changes (rule V5).

## 1. What Podbay is

Podbay is a self-hosted mail product that runs entirely in your own Cloudflare account. Email Routing brings mail in, the `send_email` binding sends it out, each mailbox is a Durable Object, and raw messages and attachments live in R2. Nobody else sees a message: there is no hosted service behind it.

It is for a person or a small team with a domain on Cloudflare who wants real addresses at that domain and a modern web inbox, and for developers who want agents to work with mail under per-mailbox permissions.

## 2. Non-goals

- **No hosted mail service.** Podbay never relays or stores mail outside the user's account.
- **No IMAP, POP or SMTP server.** Podbay is a web inbox. Mail apps connect through JMAP, planned for phase B.
- **No marketing or bulk mail.** Cloudflare Email Sending is a transactional service ([deliverability](https://developers.cloudflare.com/email-service/concepts/deliverability/)). Podbay has no lists or campaigns.
- **Cloudflare only.** No other mail provider, database, object store or host.
- **No Cloudflare account credential inside the Worker.**

## 3. Requirements on the account

| Need | Why | Source |
|---|---|---|
| A domain on Cloudflare DNS | Email Routing and Email Sending are onboarded per domain | [Domain configuration](https://developers.cloudflare.com/email-service/configuration/domains/) |
| Workers Paid, to send to anyone | Sending to arbitrary recipients needs it: 3,000 mails a month included, then $0.35 per 1,000. On Workers Free, Podbay can receive, and send only to verified destination addresses | [Pricing](https://developers.cloudflare.com/email-service/platform/pricing/) |
| Email Sending, which Cloudflare documents as beta | Outbound mail | [Email Service](https://developers.cloudflare.com/email-service/) |
| The plan, said once in the administration area | One mailbox's database holds at most 1 GB on Workers Free and 10 GB on Workers Paid, and a Worker cannot read which plan it runs on: an owner or administrator chooses it, and until then every mailbox is weighed against 1 GB ([ADR-0027](adr/0027-a-mailbox-that-fills-up.md)). On the Workers Free plan your account writes at most 100,000 rows a day to all its mailboxes together, and deleting counts. When they are used, no mailbox takes new mail and nothing can be deleted until 00:00 UTC ([ADR-0040](adr/0040-a-full-mailbox-what-the-platform-allows.md), decision 9; in the local runtime one plain message wrote 22 rows to arrive and be filed, and 4 to be deleted for good, `test/workerd/full-mailbox.test.ts`) | [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) |

## 4. Components

```
                 Internet mail
                      │
          Email Routing (catch-all)            Email Sending
                      │                              ▲
                      ▼                              │
 Browser ──► podbay Worker (Hono) ───────────────────┤
 MCP client     fetch · email · queue · scheduled    │
                      │                              │
        ┌─────────────┼──────────────┬───────────────┤
        ▼             ▼              ▼               │
   D1 index      MailboxDO      Queue: inbound (delivery events: #33)
   users,        per mailbox:        R2: raw messages, attachments, exports
   domains,      messages, threads,
   mailboxes,    labels, FTS index,
   memberships,  mail on its way out
   audit         (one alarm)
```

| Part | Design | Why |
|---|---|---|
| Worker | One Worker, four handlers: `fetch` (UI assets, API, MCP, agent WebSocket), `email` (inbound; it writes no log line itself, since the platform would add the sender and the recipient, and hands each to the Worker's own entrypoint `ArrivalLines`), `queue` (consumers), `scheduled` (cleanup; an export is made by its mailbox's own alarm, [ADR-0032](adr/0032-exports-and-deletion-an-owner-can-verify.md)) | One deployable unit; simple to install by hand |
| Central index | D1: users, sessions, mailboxes, every address of every mailbox (its own and its aliases), memberships, audit. Batches only, compare-and-set on a revision column | Listing and authorisation need one queryable place; Durable Objects cannot be listed or joined |
| Mailbox | One `MailboxDO` per mailbox: message metadata, threads, folders, labels, mail on its way out and snoozed conversations, with the one alarm that brings snoozed mail back and then lets outgoing mail leave ([ADR-0010](adr/0010-snooze-and-mute.md)) (and that finishes a deed on many conversations its page left), (and that rings the inbound queue again for an arrival that was not filed, and indexes mail from before the search index, and last of all takes one step of an export of the whole mailbox, [ADR-0032](adr/0032-exports-and-deletion-an-owner-can-verify.md)), and an FTS5 index of every message's words, folded the same way as a search, written with the message's row and removed with it by a trigger ([ADR-0031](adr/0031-full-text-search-in-the-mailbox.md); [SQLite storage API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)). It reads its own size, which the Worker weighs against the instance's limit: new mail is refused from 95 percent, a person's new drafts and messages from 98, and at the limit only deleting for good, which writes nothing but `DELETE` in its call ([ADR-0027](adr/0027-a-mailbox-that-fills-up.md), [ADR-0040](adr/0040-a-full-mailbox-what-the-platform-allows.md)) | A mailbox is the unit of isolation, export and deletion |
| Storage | R2 holds the raw message, attachments and exports under a per-mailbox prefix: the mailbox's id in the index, then a random key written whole into the row that names it, so a key says nothing of an address, a sender or a file's name ([ADR-0029](adr/0029-where-mail-rests-and-how-storage-is-named.md)). A mailbox's Durable Object is named by the same id, inside the instance's place, and keeps which mailbox it is in its own database. The Durable Object holds each message's row: its metadata, its parsed body (the HTML or the text, the row at most 8 MB, `MAX_ROW_BYTES`) and its words in the search index. It never holds an original or a file's bytes, and the Worker itself keeps no mail | A Durable Object stores at most 10 GB on Workers Paid (1 GB on the Free plan) and a row at most 8 MB ([limits](https://developers.cloudflare.com/durable-objects/platform/limits/)); inbound mail can be 25 MiB ([limits](https://developers.cloudflare.com/email-service/platform/limits/)) |
| Inbound | The `email` handler resolves the **envelope** recipient in D1, through the table of every address of every mailbox, its own and its aliases ([ADR-0036](adr/0036-a-mailbox-answers-to-more-than-one-address.md)), rejects unknown addresses, keeps the address a message came to with its arrival, writes the arrival's row in the mailbox, stores the raw message in R2 and tells the mailbox, which sends a pointer to the inbound queue: the mailbox's id in the index and the arrival's id, nothing of the message ([ADR-0030](adr/0030-inbound-mail-goes-through-a-queue.md)). The Worker's consumer, the only code that parses mail, files the message, applies rules and wakes the agent, once for each arrival however often the pointer comes. What the queue does not file, the mailbox's alarm rings for again; the arrival's row is the record, and the app says how many wait. No dead-letter queue | A queue message is at most 128 KB ([Queues limits](https://developers.cloudflare.com/queues/platform/limits/)); an isolate has 128 MB ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)) |
| Rules for incoming mail | A mailbox has an ordered list of filters, blocked senders, trusted senders ([ADR-0035](adr/0035-an-allow-list-of-senders.md)) and one automatic reply, kept as data in its own database ([ADR-0008](adr/0008-rules-for-incoming-mail.md)). They run once, when a message arrives: after it is parsed and before its row is written. One pure function goes from the rules and the facts of a message to an outcome (the place, read, a star, labels); a condition is plain text compared without regard to case, never a pattern. A rule that cannot be evaluated is skipped and counted, and nothing about a rule can fail a delivery. The automatic reply follows RFC 3834 and leaves by the one function that lets mail leave, as mail of the kind `auto` | Nothing is interpreted on the path of every incoming message; the screens and the store cannot disagree; a flood of incoming mail cannot make the mailbox send without bound |
| Outbound | A send is a row and a time, and no queue ([ADR-0016](adr/0016-outgoing-mail-waits-before-it-leaves.md)). The send route stores the message in the place Scheduled with a state in the mailbox's own database (`waiting`, `sending`, `sent`, `failed`) and answers; the mailbox object's alarm lets it leave at its time, from one function that is the only caller of `send_email`. The handover is a compare-and-set written before the call, so a message leaves at most once by Podbay's doing; "not now" is tried again on a schedule, any other refusal brings the message back to Drafts with the reason, and no answer is never a resend: the service takes no idempotency key, so a person decides | No duplicate sends; a visible state in the unit that is exported and deleted; taking a message back and letting it leave cannot both win; no binding more for an installation to make |
| Delivery events | Email Sending publishes delivered, bounced and complained events to a Queue ([event subscriptions](https://developers.cloudflare.com/email-service/reference/event-subscriptions/)); a consumer attaches them to the message | Delivery status without a webhook endpoint |
| Sign-in and access | Better Auth on D1 for identity; Podbay's own `authorize` for access ([sign-in and access](auth-and-access.md)) | Managing is not reading |
| Sender check | `From` must be an address of a mailbox the caller may send as: its own or one of its aliases, read from the index at the press and again when the message leaves ([ADR-0036](adr/0036-a-mailbox-answers-to-more-than-one-address.md)); per-mailbox and per-instance caps | Mailboxes are created at runtime, so the binding cannot be locked to fixed addresses ([send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/)) |
| Authentication results | The first `Authentication-Results` header written by `mx.cloudflare.net` is read and shown; DMARC failures go to Spam ([email handler](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/)) | Cloudflare validates before the Worker runs |
| Agent and MCP | Optional, off by default. They act with the caller's mailbox rights or less, and cannot send: they leave a draft, and a person sends it. The MCP endpoint is stateless and takes its own keys | Mail content is untrusted input to a model |
| Mail HTML | One renderer: sanitised, in a sandboxed frame, under a strict content policy, remote content blocked until allowed | The one place a stranger's bytes are shown in a signed-in session |
| Domains and addresses | The domains an instance takes mail for are the deployment's `DOMAINS`; a mailbox and an alias are made only at one of them. An address, a mailbox's own or an alias, is a row of the index that someone who manages the instance gives; a row alone receives nothing: the platform must send the address to the Worker, by a catch-all of the domain (apex only) or a rule for the address ([ADR-0036](adr/0036-a-mailbox-answers-to-more-than-one-address.md)) | The Worker has no credential to configure Cloudflare |
| Export and deletion | An owner of a mailbox asks for an export, with fresh proof, and only they reach it: one zip archive of every message as a standard `.eml` file (an original as its exact bytes, the rest rebuilt from their rows) and a `manifest.json` of places, labels and marks, made by the mailbox's alarm a part of 16 MiB at a time into a multipart upload under the mailbox's prefix, downloaded as a file from a form the app posts, and deleted after 72 hours ([ADR-0032](adr/0032-exports-and-deletion-an-owner-can-verify.md)). Deleting a mailbox deletes its objects before its rows, checks that its object holds no row and that nothing is listed under its prefix, and answers what it removed by table, kind and index row; what is left keeps the index row, so deleting again finishes. A scheduled backup is not decided; Durable Objects also offer point-in-time recovery for 30 days | A Durable Object's data cannot be exported from outside; an isolate has 128 MB, so an archive is never held whole ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)) |

## 5. The installer contract

Podbay can be installed by hand from the docs or by an installer acting for the account's owner. Both end in the same state.

| Promise | Detail |
|---|---|
| Signed release | Each version ships a bundle, a manifest and a signed statement. The manifest lists the Worker, its bindings, Durable Object migrations, queues and assets |
| Health | `GET /api/health` without a credential: version and schema state, no mail counts, no addresses. It answers `ok`, `version`, `setUp` (whether the first owner exists), `schema` (`d1`, the last D1 migration applied, `null` before the first; `mailbox`, the last mailbox migration the code carries) and `place` (the place the instance was set up in, `mismatch` when the configuration now names another, `unset` before the first owner) and nothing else |
| Where the data rests | Asked before the first deployment, once: `none`, `eu`, `us` or `fedramp` ([ADR-0029](adr/0029-where-mail-rests-and-how-storage-is-named.md)). The installer, or the person following this page, makes the index database, the bucket and the queues in that place, names it as `jurisdiction` on the bucket binding when it is not `none`, sets the Worker variable `DATA_PLACE` to it, and reads it back from health. The first owner's setup records it, and it cannot be changed: a configuration that names another place afterwards stops mail (health says `mismatch`) instead of showing empty mailboxes, because the platform makes a Durable Object in another place for the same name and does not move one. Moving an instance is an export into a new one. The default is `none`. R2's FedRAMP jurisdiction is for Enterprise customers on request; which plan the other places need is not stated in a page Podbay has read |
| Guarded first owner | A new instance is closed. The first owner is created only by `POST /api/setup/owner` with the setup token the deployer set as the Worker secret `SETUP_TOKEN`; it works once. The same token lets the deployer issue a recovery link for an owner (`POST /api/setup/recovery`). `AUTH_SECRET`, a second secret, signs session cookies |
| Narrow operator surface | A deploy token authorises a short, documented set of calls. It never returns message content |
| Names from the deployer | No hard-coded Worker, database, bucket or queue name |
| No credential, no call home | No Cloudflare token in the Worker and no request to any vendor. Removing the installer leaves Podbay running |
| Domain setup | Email Routing enabled on the zone, a catch-all rule to the Worker, the domain onboarded for Email Sending, the domain added to the Worker variable `DOMAINS` and deployed. Done from the setup guide, or by the installer over Cloudflare's API. Podbay never makes a routing rule or onboards a domain |
| Addresses and aliases | A mailbox's alias is given in the administration area ([ADR-0036](adr/0036-a-mailbox-answers-to-more-than-one-address.md)); it receives mail only once the platform sends that address to the Worker. At the apex a catch-all does; on a subdomain, or without a catch-all, the deployer adds a rule for each alias (the `addresses` list of the Wrangler configuration, or the dashboard). Podbay's screen says what the instance was told and has seen of each address, never that one works |

**What may be said about where an instance's data is** ([ADR-0029](adr/0029-where-mail-rests-and-how-storage-is-named.md), decision 8), and nothing more: "This instance was set up to keep its data in *place*. Mailbox objects are made there by Podbay, which checks it; the index database, the bucket and the queues are where the deployer made them, which Podbay cannot check." For the index, the platform's own pages disagree on whether a database's place holds, so it is "as the deployer chose it, not confirmed by the platform's own pages". Nothing is said about where mail travels on its way in and out, where the Worker runs or where its logs are kept: no page read holds Email Routing, the sending service or the Worker's logs to a place. The ids of mailbox objects are logged outside the place by the platform, and switching the assistant on gives the text of mail to Workers AI, which the regional controls do not cover.

## 6. Where Podbay is hosted by the project

The project's own site, demos and trial instances live under `cloudhal.dev`, with the home at `podbay.cloudhal.dev`: the documentation, built from `docs/` and served by a Worker of its own that holds only files ([ADR-0050](adr/0050-the-documentation-site.md), proposed; published on 2026-12-31). **No running Podbay instance is served from `cloudhal.com` or a subdomain of it** ([ADR-0003](adr/0003-project-home-on-cloudhal-dev.md)): Podbay renders mail written by strangers, and a browser treats all subdomains of one domain as the same site. The same reasoning applies to anyone who deploys Podbay: give it a hostname on a domain that does not also host services whose sessions you care about, or accept that they share a site.

## 7. Roadmap

| # | Milestone | Done when |
|---|---|---|
| 1 | Repository bootstrap | The seed is imported and credited; every dependency is latest and pinned; the app is a single-page app on the latest Kumo; every check in the [engineering rules](engineering-rules.md) runs in CI; inbound mail routes by the envelope recipient |
| 2 | Accounts and roles | D1 index, Better Auth sign-in, the guarded first owner, memberships on every route and tool, deletion that deletes, the audit log, a security review |
| 3 | Standalone v0.1 | Every phase A row of the [feature matrix](feature-scope.md#3-feature-matrix) works; queues, raw messages in R2, search, exports, a signed release and the health endpoint; a full security audit record |
| 4 | Installer support | A one-click installer can install, update, back up and remove Podbay |
| 5 | Complete mail (phase B) | Each phase B row ships as its own slice with its tests |

The state of each milestone and what comes next is in the [roadmap](roadmap.md); what each rule is held by today is in the [status](status.md).
