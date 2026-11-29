# ADR-0027: A mailbox that fills up is seen, warns at 80 percent, and refuses new mail before it is full

- Status: **Accepted**
- Date: 2026-11-29
- Decided by: Halil (@madraka), project lead, on 2026-11-29, as proposed ("Accept all", in the session where these records were written). The lead decided what to build on 2026-11-19 ([#119](https://github.com/cloudhal-dev/podbay/issues/119), comment 7017855190); this record proposes how, and what that decision left open.
- Proposed by: the coding agent, for issue [#119](https://github.com/cloudhal-dev/podbay/issues/119)
- Sources: read on 2026-11-29 on `main` at 32b968b and listed at the end. Every Cloudflare fact is either an entry of the [ledger](../cloudflare/ledger.json), named by its id, or marked **needs verification**: the issue quotes several pages read on 2026-11-19 that are not in the ledger yet, and this record does not fetch them. Nothing of this record is built.

## Context

A mailbox's database has a hard size. Nothing reads it, nothing shows it, and what happens to mail when it is reached is nobody's decision. On the Free plan it is 1 GB. The first a person hears of it is someone saying their mail came back, or nothing at all.

The project lead decided three things on 2026-11-19, asked in these words and answered "accepted":

1. "**How full a mailbox is can be seen**: in the mailbox's settings and at the foot of the rail."
2. "**A warning at 80 percent** of the limit, to the people of the mailbox, in the app."
3. "**Near the limit new mail is refused with an error that says so** (a permanent rejection with a reason), before a write fails; **deleting always works**."

Left open, in the lead's words: "where the limit comes from, since a Worker cannot read its plan (point 1 of the issue); how near 'near the limit' is, and what reserve keeps a person able to delete and to be told; whether deleting from Trash and Spam after thirty days comes with it (point 4); and the live check of what a sender sees (point 5), which needs the lead's leave on its own day. This touches arrival (boundary B1) and a persisted setting, so it needs its record before any code."

[ADR-0019](0019-figures-in-the-administration-area.md), accepted, leaves "how full the mailbox is" to join a mailbox's figures "when #119's record decides how it is read".

## Findings

### The platform

| Fact | Where it stands |
|---|---|
| One mailbox's database is one SQLite-backed Durable Object: "10 GB on Workers Paid, or 1 GB on the Free plan"; on the Free plan the account has 5 GB for all of them | Ledger, `limit.durable_objects.storage` (the 5 GB is in its note) |
| A row or a string is at most 8 MB; Podbay treats more than 8,000,000 bytes of text as too large | Ledger, `limit.durable_objects.row_size` |
| An inbound message is at most 25 MiB | Ledger, `limit.email.inbound_size` |
| `message.setReject(reason)` refuses a message with a permanent SMTP error | Ledger, `runtime.email.message.setReject` |
| What the sending server is told when the `email` handler throws | Ledger, `runtime.email.handler.throws`: **needs verification** |
| Over the limit a write fails with `SQLITE_FULL`; reads and deletes go on working | Quoted in the issue; **needs verification** and a ledger entry |
| The object reads its own size as `ctx.storage.sql.databaseSize`; whether reading it costs anything | Quoted in the issue; **needs verification** and a ledger entry |
| Whether "GB" in the limit means 10⁹ or 2³⁰ bytes | Not said in the ledger's quote; **needs verification** |
| The bucket has no size limit, and the binding has no call that says how much is in it | Quoted in the issue; **needs verification** |

### What Podbay does today

- Nothing reads the database's size, and nothing names the full error (searched at 32b968b).
- **Arrival** (`modules/mail/worker/arrival.ts`): the mailbox is picked by the envelope, a declared size outside the limits is refused with `setReject`, then the arrival's row is the first write. If it fails, the handler throws before "the line", so Podbay has not taken the message; what the sender sees then is the unverified case above.
- **A person's writes** (a draft, a send, a label, a filter, a read mark) would fail with an error that says nothing about room. **Emptying** Trash and Spam (ADR-0009) and deleting for good are deletes.
- The message text is in the database; originals and files are in the bucket and do not count towards the database's limit.
- The instance has no settings of its own in the accounts database: its tables are people, roles, mailboxes, memberships, invitations, keys, recovery, choices, limits and the audit log.

## Options

Where the limit comes from:

| | Option | For | Against |
|---|---|---|---|
| A | Show the size alone, with no limit | Nothing assumed | The lead decided a warning at 80 percent of the limit and a refusal near it; neither can be computed |
| B | A variable of the Worker's configuration, set by the deployer | The installer can set it | Changing plan needs a new deployment; one more name in the installer contract |
| C | **An instance setting in the accounts database, chosen by an owner from the plans the ledger names** | Chosen in the app by the person who knows the plan; changed without a deployment; recorded in the audit log | One table and two routes; a wrong choice is possible |
| D | Learn it from the first full error | Exact | The limit is learned by losing mail |

What happens before no write is possible:

| | Option | For | Against |
|---|---|---|---|
| E | Refuse at the limit only, when a write fails | Nothing assumed | A refusal after a failed write is what the lead ruled out; the person's own writes fail at the same moment |
| F | **Two steps: new mail is refused first, a person's own writes later, deletes never** | Mail is refused with a true reason while the person can still move, file, write and be told | A share of the room is held back |

## Decision

Options C and F. Decisions 1 to 3 are the lead's; the rest is proposed.

1. **Decided:** how full a mailbox is can be seen, in the mailbox's settings and at the foot of the rail.
2. **Decided:** a warning at 80 percent of the limit, to the people of the mailbox, in the app.
3. **Decided:** near the limit new mail is refused with a permanent rejection with a reason, before a write fails; deleting always works.
4. **Proposed: the limit is an instance setting.** An owner or administrator of the instance chooses it in the administration area from the two values of `limit.durable_objects.storage`: "Workers Free: 1 GB" and "Workers Paid: 10 GB". Until one is chosen the instance reads as 1 GB, and every screen that shows the limit says it was assumed and who can change it. A wrong guess in this direction warns early and is seen; the other direction would fail without a word. Changing it needs `instance.manage` and fresh proof, and is written to the audit log.
5. **Proposed: bytes, counted down.** Until the ledger says what "GB" means, 1 GB is read as 1,000,000,000 bytes and 10 GB as 10,000,000,000, the smaller reading.
6. **Proposed: the size the mailbox has is what its object reads**, `databaseSize` (needs verification), through one function of the mailbox object. It is read at the start of every arrival and of every write of a person that adds data (a draft, a send, a filter, a label), and for the route of decision 10. If its reading is found to cost something, the function keeps the last reading for 60 seconds.
7. **Proposed: the steps.**

   | Used | New mail | A person's own writes | Deleting, emptying, moving to Trash | The app says |
   |---|---|---|---|---|
   | below 80 % | Taken | Taken | Taken | The size, at the foot of the rail and in the settings |
   | 80 % | Taken | Taken | Taken | A note to every member when the mailbox opens: it is filling up, and what gives room |
   | 95 % | **Refused**, before the arrival's row, with `setReject` | Taken | Taken | The mailbox is refusing new mail |
   | 98 % | Refused | **Refused** when they add data: 409, code `MAILBOX_FULL`, "This mailbox is full" | Taken | The same, and what is refused |

   Podbay never refuses a delete, emptying Trash or Spam, or a move to Trash. The 5 percent between the two steps (50 MB of 1 GB) holds more than six of the largest rows a message makes, so mail already past the check while the size crosses 95 percent cannot reach the limit; the last 2 percent keeps moves, read marks and the person's small changes possible.
8. **Proposed: the reason a sender is given** is one fixed English sentence, "Mailbox full", passed to `setReject`; nothing of the message is in it. What the sending server then shows its user is recorded by the live check (decision 13).
9. **Proposed: when the database refuses anyway.** If a write fails as full although the steps allowed it (an estimate off, or a limit chosen too high): at arrival before the line the message is refused with the same `setReject` and the handler does not throw; for a person's write the answer is `MAILBOX_FULL`. How the full error is told apart (its code or text) needs verification and goes into the ledger with the build. After the line, the original is stored and nothing changes: ADR-0015's arrival row finishes the message later or files it as `interrupted`.
10. **Proposed: one route says how full.** `GET …/storage`, right `mailbox.read`, answers `{ used, limit, assumed, state }`, `state` one of `ok`, `warn`, `refusing`, `full` by the steps of decision 7. The rail's foot and the settings read it when a mailbox opens and when the mailbox says new mail arrived ([ADR-0013](0013-the-mailbox-tells-the-open-app.md)), at most once a minute. ADR-0019's mailbox figures (`GET …/figures`, not built yet) carry the same object. Someone who manages the instance and is not a member is told nothing of a mailbox's size: managing is not reading.
11. **Proposed: the bucket is neither counted nor shown.** Originals and files do not count towards the database's limit, and the binding has no call for the bucket's size (needs verification). The words of the warning say so: what gives room is deleting messages for good and emptying Trash and Spam; it is the text of a message that fills the mailbox.
12. **Proposed: deleting from Trash and Spam after thirty days does not come with this record.** It is mail deleted with nobody pressing anything, one more kind of work for the mailbox's alarm, and ADR-0009 left it for a record of its own. The warning offers emptying Trash and Spam instead, with the question ADR-0009 already asks.
13. **Proposed: the live check** is made on the day the lead gives leave, with the one ADR-0015's decision 19 waits for, on a real domain of the test zone, by hand: send one message to an address the instance does not have, which is refused by `setReject` today, and record in the ledger what the sending side was told. It needs no full mailbox: the refusal of decision 7 is the same call. The case of a throwing handler stays "needs verification"; this design does not rely on it.
14. **Proposed: not by mail.** No warning is written into the mailbox as a message: a notice in the Inbox is something a stranger can imitate (ADR-0016).

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B1: inbound mail | Anyone who can send mail: how much and how large | The step before the arrival's row (decisions 7, 9); one fixed reason (decision 8) | In the Workers runtime, with the size function made to report a given size: at 94.9 % a message is taken; at 95 % it is refused with `setReject` and the reason, no arrival row and no object are left, and the handler does not throw; a database made to fail as full at the arrival's row gives the same refusal; nothing of the message is in the reason or the log |
| B4: per-mailbox authorisation | A member; a non-member; someone who manages the instance | `GET …/storage` under `mailbox.read`; the setting under `instance.manage` with fresh proof | 404 to a non-member and to a manager without a membership on `GET …/storage`; the setting refused to a member without `instance.manage` and without fresh proof; its change in the audit log |
| B4 (S13): deleting always works | A person at a full mailbox | Podbay refuses no delete (decision 7) | At 100 %: deleting for good, emptying Trash and Spam and moving to Trash succeed; at 98 % a draft save is refused with `MAILBOX_FULL` and changes nothing; the size the route answers is the one the object read |

The issue asks for the same proof, and these rows are it.

## Persisted formats, routes and names (rule D12)

- The table `instance_settings` in the accounts database (`key` primary key, `value`, `updated_at`, `updated_by`), with the key `mailbox_storage_limit` and the values `1000000000` and `10000000000`, by one D1 migration with the next free number at build time (today's last is `0010_manager_changes_seen.sql`).
- The routes `GET …/storage` and `GET` and `PUT /api/v1/instance/storage-limit`.
- The states `ok`, `warn`, `refusing`, `full`; the code `MAILBOX_FULL`; the reason "Mailbox full"; the audit action for the setting.
- No migration of the mailbox's database.

## What is not decided here

- Deleting from Trash and Spam after thirty days (decision 12).
- The 5 GB an account on the Free plan has for all mailboxes together: no mailbox can see it, so a mailbox can be refused by the platform before it reaches its own 1 GB. Telling an owner the sum needs every mailbox's size in one place, which managing the instance does not read.
- A quota an owner sets for each mailbox (administration, #87).
- What a mail app is told (#116); the quota a mail app asks for is for the JMAP record.
- Counting the bucket.

## Consequences

- Four Cloudflare facts are read from the current pages and entered in the ledger before the build: the full error, that deletes go on, `databaseSize` and its cost, and the meaning of "GB".
- The rail gets a meter at its foot, the mailbox's settings a line, the administration area one choice.
- The arrival path gets one step before the line; a person's writes get one check.
- The work comes in the usual order: the size function and the steps as pure code with unit tests; the arrival step and the route, with tests in the Workers runtime; the setting; the app; [status](../status.md) and section 2 of `podbay-security` (B1).

## Triggers

Look again when one of these is true:

- The live check is recorded, or the throwing handler's case is verified.
- A mailbox is refused by the platform before its own steps (the account's 5 GB, or a wrong setting).
- A plan with another limit appears in the ledger.
- Full-text search (#18) adds an index to the same database: the steps may need more room.

## Sources

- Issue [#119](https://github.com/cloudhal-dev/podbay/issues/119) and the lead's comment of 2026-11-19.
- The ledger: `limit.durable_objects.storage`, `limit.durable_objects.row_size`, `limit.email.inbound_size`, `runtime.email.message.setReject`, `runtime.email.handler.throws`.
- The repository at 32b968b: `modules/mail/worker/arrival.ts`, `modules/mail/worker/durableObject/originals.ts`, `modules/mail/worker/durableObject/index.ts`, `migrations/` (the accounts database's tables), `workers/auth/route-table.ts`.
- [ADR-0009](0009-emptying-trash-and-spam.md); [ADR-0013](0013-the-mailbox-tells-the-open-app.md); [ADR-0015](0015-the-original-message-is-kept.md), decision 19; [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md); [ADR-0019](0019-figures-in-the-administration-area.md), decision 2.
