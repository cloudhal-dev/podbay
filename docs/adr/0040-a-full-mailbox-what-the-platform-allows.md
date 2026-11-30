# ADR-0040: A full mailbox, as far as the platform allows: only deleting for good is promised at 100 percent (amends ADR-0027, decisions 3, 7, 9 and 11)

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#119](https://github.com/cloudhal-dev/podbay/issues/119)
- Amends: [ADR-0027](0027-a-mailbox-that-fills-up.md), decisions 3 (how its last words are read, which only the lead can decide), 7 (the table of steps and the sentence after it), 9 (how the full error is told apart) and 11 (the words of the warning), and the rows "B4 (S13): deleting always works" and "B1: inbound mail" of its security table. ADR-0027 is accepted and is not edited; everything else of it stands.
- Sources: read on 2026-11-30 on `main` at a51d239 and listed at the end. Every Cloudflare fact is an entry of the [ledger](../cloudflare/ledger.json), named by its id and read today, or is marked **needs verification**. Nothing of this record or of ADR-0027 is built.

## Context

ADR-0027 decides how a mailbox that fills up is seen, warned about and protected. It rests on the lead's decision that "deleting always works", and it promises more: its decision 7 says "Podbay never refuses a delete, emptying Trash or Spam, or a move to Trash", and its test row expects that at 100 percent "deleting for good, emptying Trash and Spam and moving to Trash succeed". It marked the platform's behaviour at the limit as needing verification.

A fact check on 2026-11-29 read the platform's pages and found two things ADR-0027 relies on that the platform does not give:

1. Over its limit a mailbox's database refuses every `INSERT` and `UPDATE`; only reads and `DELETE` go on. A move to Trash is an `UPDATE`. So is the counter that tells the open app (ADR-0013), which today is written after every method that changed a row, a delete among them.
2. On the Workers Free plan the account has a daily allowance of rows written to its Durable Objects, deletes included. When it is used, writes fail until the next day, and deleting with them.

This record reads the pages again today, reads the code ADR-0027 touches, and proposes what is promised at 100 percent, what the app offers then, and what Podbay says about the daily allowance.

## Findings

### The platform

| Fact | Where it stands |
|---|---|
| At the limit, writes "such as `INSERT`, `UPDATE`, or calls to the `put()` and `sql.exec()` storage APIs" fail with `database or disk is full: SQLITE_FULL` | Ledger, `runtime.durable_objects.sqlite_full` |
| Reads go on, and "`DELETE` operations will also succeed so that you can remove data to free up space" | Ledger, `runtime.durable_objects.sqlite_full.deletes` |
| The page's own sample tells the error apart by `e.message.includes("SQLITE_FULL")` | Ledger, `runtime.durable_objects.sqlite_full.match` |
| A full error inside a transaction can make SQLite roll back the whole transaction; the runtime then treats it as a critical error and breaks the object's output gate | Ledger, `runtime.durable_objects.sqlite_full.transaction` (the runtime's source at a pinned commit; no documentation page says it) |
| Writes with no `await` of I/O between them are one transaction, stored together or not at all | Ledger, `runtime.durable_objects.write_coalescing` |
| What a caller across RPC sees when the object was broken that way, and whether the text `SQLITE_FULL` reaches it | **Needs verification** |
| `ctx.storage.sql.databaseSize` is "The current SQLite database size in bytes." | Ledger, `runtime.durable_objects.sql.databaseSize` |
| Whether `databaseSize` goes down after a `DELETE`, and whether reading it costs anything | Not said on the page; **needs verification** |
| No allowed pragma counts free pages (`freelist_count` and `page_count` are not on the runtime's list), so `databaseSize` is the only reading of the size | Ledger, `runtime.durable_objects.sql.pragmas` |
| Storage is measured in gigabytes of 1,000,000,000 bytes | Ledger, `limit.durable_objects.gigabyte`; ADR-0027's decision 5 is now the page's reading |
| The page's table gives "Storage per Durable Object" as 10 GB, its answer to "What happens when a Durable Object exceeds its storage limit?" says 1 GB on the Free plan | Ledger, note of `runtime.durable_objects.sqlite_full`; ADR-0027's decision 4 already builds for the smaller |
| On the Workers Free plan, 100,000 rows written a day | Ledger, `plan.durable_objects.rows_written_free` |
| Over a free allowance, "further operations of that type will fail with an error"; the daily allowances reset at 00:00 UTC | Ledger, `plan.durable_objects.free_limit_exceeded` |
| Deletes are counted as rows written; each `setAlarm()` is one row | Ledger, `plan.durable_objects.deletes_written` |
| An index adds a row written when a write includes its column | Ledger, `plan.durable_objects.rows_written_indexes` (D1's page, which the Durable Objects page points at for its allowances) |
| Whether the 100,000 are the account's or each object's, and the text of the error when they are used | Not said on the pages; **needs verification**. This record builds for the narrower reading: the whole account's |
| A Worker can read how much of the day's allowance is left | No page read today names a way |

### What Podbay does today (at a51d239)

- **Three paths delete for good and write nothing but `DELETE`.** `deleteEmail` (one message: its rows of `email_labels`, `deed_changes`, `attachments` and `emails`, in one `transactionSync`), `emptyBatch` (the same four tables for a batch of up to 50 of Trash or Spam, `modules/mail/worker/durableObject/emptying.ts`) and `purge` (the whole mailbox, `deleteAll`, then the schema applied again to an empty database). The foreign keys cascade only as deletes, and the mailbox's schema has no trigger. What they read first (`messageKeys`, `batchToEmpty`, `countToEmpty`) writes nothing. The bucket's objects are deleted by the Worker (`modules/mail/worker/lib/messages.ts`, `modules/mail/worker/routes/places.ts`); the bucket is not the database.
- **But every method is wrapped** (`watch` in `modules/mail/worker/durableObject/live.ts`). When a call changed a row, the wrapper runs `UPDATE states SET value = value + 1` in the same turn, so that the counter is stored with the change. After a delete for good at 100 percent that `UPDATE` can fail as full. The wrapper catches the error and logs it, but by the runtime's code the failure can have rolled back the delete with it and broken the object; catching it then does not help.
- **Moving to Trash writes.** One message is moved by an `UPDATE` (`moveEmail`); many by a deed (`deeds.ts`, `deed-steps.ts`), which updates the messages and inserts what it changed into `deed_changes`. Opening a message marks it read, an `UPDATE`.
- **The alarm writes.** Setting it is one row written (`alarm.ts`, `set`); `repair`, run when the object wakes, catches its own errors. Claiming a half-done arrival counts the attempt (an `UPDATE`).
- **A migration of the mailbox's database runs when the object wakes** (`applyMigrations` in the constructor). At 100 percent a pending one fails there, and the object cannot be opened for anything: not to read and not to delete.
- **The audit log, memberships and sessions are in the accounts database** (D1), another database, which a mailbox's full database does not stop.
- **The app deletes for good only in Trash** (and a draft it throws away); `DELETE …/emails/:id` deletes from any place. Emptying takes Trash and Spam only (ADR-0009), and a deed never deletes for good (ADR-0014).
- **How many rows a message writes is not measured.** `emails` has seven indexes, so by the counting rule one stored message is eight rows before its arrival row, its files, its labels and the counters; deleting it counts its rows again. Every cursor reports `rowsWritten`, so the build can measure it exactly.

## Options

What is promised at 100 percent:

| | Option | For | Against |
|---|---|---|---|
| A | ADR-0027 as written: deleting, emptying and moving to Trash | What the lead was told | The platform refuses the move; the promise cannot be kept |
| B | **Deleting for good, from any place, by paths that write nothing but `DELETE`** | Exactly what the page says succeeds | Moving to Trash, the step people use first, is refused at 100 percent |
| C | Nothing: the steps keep a mailbox from 100 percent | Nothing to build | A person who reaches it anyway (a limit chosen too high, an estimate off) cannot get out |

The counter that tells the open app, on a path that deletes for good:

| | Option | For | Against |
|---|---|---|---|
| D | As today: in the same turn, its error caught | Nothing changes | At 100 percent the counter's failure can undo the delete and restart the object |
| E | Skipped when the object thinks it is full | No extra call | Needs the object to know the limit; a wrong belief either brings back D's risk or leaves the open app silent |
| F | **The delete in a call that writes nothing else; the counter moved by a second call after the first has answered** | The delete is stored before anything that can fail; a failed second call costs only the signal | One more request to the mailbox for each message deleted alone and each batch emptied |

What the app offers a person whose mailbox is full:

| | Option | For | Against |
|---|---|---|---|
| G | What exists: emptying Trash and Spam, deleting ticked lines there for good | Nothing new | Mail in the Inbox cannot be moved to Trash at 100 percent, so it cannot be reached |
| H | **G, and deleting one message for good from any place while the mailbox is full or refusing** | The route exists; the app only offers it | One at a time outside Trash and Spam |
| I | H, and deleting ticked lines or a search for good in any place | A person frees room quickly | Changes ADR-0009 (only Trash and Spam are emptied) and ADR-0014 (a deed never deletes for good): its own decision |

The steps of ADR-0027 (80, 95 and 98 percent):

| | Option | For | Against |
|---|---|---|---|
| J | **They stay, with a row for 100 percent** | 100 percent stays rare; the 2 percent between the last step and the limit keeps moves and small changes possible | Rests on `databaseSize` going down when mail is deleted, which is not verified |
| K | Lower them (90 and 95) | More room for an estimate that is off | Mail is refused earlier, for a risk the 100 percent row already covers |
| L | Drop the 98 percent step and let the database refuse | Nothing held back | A person's writes would meet the full error, and with it the risk to the object |

Telling the full error apart:

| | Option | For | Against |
|---|---|---|---|
| M | **The page's own test: the message includes `SQLITE_FULL`** | What the page shows; the code name is stabler than the sentence | Text, not a code |
| N | The whole sentence, `database or disk is full: SQLITE_FULL` | Narrower | Fails without a word if the wording moves |
| O | Any failed write near the limit | Nothing to match | Calls other failures full, the daily allowance among them, and answers them with a permanent refusal |

The Free plan's daily allowance of rows written:

| | Option | For | Against |
|---|---|---|---|
| P | Say nothing | Nothing to build | A person learns of it when mail stops and nothing can be deleted |
| Q | **Say it where the plan is chosen and before a large deletion; never answer it with a permanent refusal** | True, and costs nothing | Podbay cannot say how much is left |
| R | Q, and pace Podbay's own large deletions by the rows it counts | Leaves part of the day for arrivals | A mailbox sees only its own writes; counting all of them in one place is itself writing |
| S | Run on Workers Paid only | The allowance goes away | ADR-0027's decision 4 offers the Free plan; a decision for the lead |

## Decision

Options B, F, H, J, M and Q. All of it is proposed; decision 1 changes how a decision of the lead's is read, which only the lead can do.

1. **Proposed, for the lead: what "deleting always works" means.** Deleting a message for good always works where the platform allows it: at any fill, 100 percent included, by paths that write nothing but `DELETE`. On the Workers Free plan it does not work once the account's rows written for the day are used, until 00:00 UTC, and nothing Podbay does changes that. Moving to Trash is not deleting for good and is not promised at 100 percent. *Answered on 2026-11-30: as proposed; ADR-0027's decision 3 is read this way.*
2. **Proposed: at 100 percent only deleting for good is promised (option B).** The paths are `deleteEmail`, `emptyBatch` and `purge`, as they are today. Any path added later that deletes for good keeps their form: in the same call no `INSERT`, no `UPDATE`, no alarm set and no counter moved.
3. **Proposed: the signal comes after, in a call of its own (option F).** The three methods are about nothing in `ABOUT`, so the wrapper moves no counter in their turn. `deleteMessage` and the emptying route, once the mailbox has answered the delete, make one more call to it that moves the `mail` counter and tells the open app. If that call fails, the Worker logs it by the mailbox's id and answers the delete as done: the open app that asked reads its own answer, and the others find the change by their slow looking (ADR-0013). `purge` needs no second call: a mailbox that is gone tells nobody.
4. **Proposed: the object remembers that it is full, in memory only.** When one of its writes fails as full (decision 7), the mailbox object keeps the time in memory, never in its database. Until a delete for good succeeds, or a minute has passed, every method that would write anything but `DELETE` answers `MAILBOX_FULL` without trying, so one full error is not followed by another that would restart the object. An object woken fresh knows nothing and learns at its first failure.
5. **Proposed: what the app offers when the state is `full` (option H).** One notice: "This mailbox is full. Mail can be read and deleted for good. New mail is refused and nothing else can be changed until there is room." Beside it: empty Trash, empty Spam (each with ADR-0009's question), and the ticked lines of Trash and Spam deleted for good, as today. A message's own menu offers "Delete forever" in every place while the state is `full` or `refusing`, with the question that it cannot be undone. Moving to Trash is not offered while the state is `full`. The app sends no read mark while it is `full` and shows nothing when one is refused. Deleting many messages for good outside Trash and Spam (option I) is not part of this record.
6. **Proposed: the steps stay (option J), with one row added.** The steps replace the table of ADR-0027's decision 7:

   | Used | New mail | A person's own writes | Moving to Trash | Deleting for good, emptying | The app says |
   |---|---|---|---|---|---|
   | below 80 % | Taken | Taken | Taken | Taken | The size, at the foot of the rail and in the settings |
   | 80 % | Taken | Taken | Taken | Taken | A note to every member when the mailbox opens |
   | 95 % | **Refused**, before the arrival's row, with `setReject` | Taken | Taken | Taken | The mailbox is refusing new mail |
   | 98 % | Refused | **Refused** when they add data: 409 `MAILBOX_FULL` | Taken | Taken | The same, and what is refused |
   | 100 % (`full`) | Refused; refused the same way when the database refuses the arrival's row (ADR-0027, decision 9) | All refused, read marks too: `MAILBOX_FULL` | **Refused** by the platform: `MAILBOX_FULL` | Taken, by the paths of decision 2 | The notice of decision 5 |

   The state is `full` when the reading is at or above the limit, or when the object remembers a full error (decision 4). The 2 percent below the limit is for moves, read marks, a person's small changes and, as decision 9 of ADR-0027 says, for estimates that are off. **One condition comes first:** whether `databaseSize` goes down after a `DELETE` is tried in the Workers runtime at the start of the build (store, delete, read). If it does not go down, the steps cannot see the room that deleting frees, no allowed pragma gives another reading, and this record and ADR-0027 are looked at again before the steps are built. The same question on the platform itself waits for the live check (decision 10).
7. **Proposed: one test for the full error (option M).** One function says whether an error is the full error: an `Error` whose message includes `SQLITE_FULL`, as the page's sample does. The mailbox object uses it (decision 4), and so does the Worker on what a call to the object threw (ADR-0027, decision 9). The tests in the Workers runtime make the database fail as full through one seam that only tests reach: every statement that is not a `SELECT` or a `DELETE` throws the page's error. Whether the local runtime enforces a limit at all is not known, and the seam does not rely on it.
8. **Proposed: an error that is not the full error is not a full mailbox.** At arrival before the line it makes the handler throw, as today, and is never answered with `setReject`: a permanent refusal of mail that a later try would deliver, after 00:00 UTC for the daily allowance, loses it. What the sending server is told when the handler throws is still `runtime.email.handler.throws`, needs verification.
9. **Proposed: what Podbay says about the Free plan's daily allowance (option Q).** Where an owner chooses "Workers Free: 1 GB" (ADR-0027, decision 4), and in the installation guide: "On the Workers Free plan your account writes at most 100,000 rows a day to all its mailboxes together, and deleting counts. When they are used, no mailbox takes new mail and nothing can be deleted until 00:00 UTC." The guide adds what the build measures with `rowsWritten`: how many rows one message writes when it arrives and when it is deleted for good. When the instance's limit is the Free plan's, ADR-0009's question before emptying adds one sentence: "Deleting many messages uses part of the day's writes of the whole account." Podbay shows no count of the allowance: it cannot read it.
10. **Proposed: the live check grows by three questions.** On the day the lead gives leave for ADR-0027's decision 13, on a throwaway mailbox of an account on the Free plan, which 1 GB of large rows fills in a few hundred writes: what a call to the mailbox from the Worker throws after a full error, the text included; whether `databaseSize` goes down after a `DELETE`; and whether deleting for good, emptying and the second call of decision 3 behave as decisions 2 and 3 expect. Each answer goes into the ledger. The daily allowance is not used up on purpose.

### What ADR-0027 says, and what holds now

| ADR-0027 | Now |
|---|---|
| Decision 3, "deleting always works" | Read as decision 1, when the lead accepts it |
| Decision 5, 1 GB read as 1,000,000,000 bytes "until the ledger says" | Stands; the ledger says so now (`limit.durable_objects.gigabyte`) |
| Decision 7, its table and "Podbay never refuses a delete, emptying Trash or Spam, or a move to Trash" | The table of decision 6; deleting for good is never refused by Podbay, and moving to Trash is refused at 100 percent because the platform refuses it |
| Decision 9, "How the full error is told apart (its code or text) needs verification" | Decision 7; what crosses from the object to the Worker still needs verification (decision 10) |
| Decision 11, what gives room | Stands, with one sentence more: moving to Trash gives no room until Trash is emptied |
| Security row "B4 (S13): deleting always works" | Replaced by the row "B4 (S13): deleting for good works at a full mailbox" below |
| Security row "B1: inbound mail" | Stands, with the test of decision 8 added |
| Findings on `SQLITE_FULL`, on deletes, on `databaseSize` and on "GB" | Ledger entries now; the cost of `databaseSize` and whether it goes down after a delete still need verification |
| Consequences, the four facts to read before the build | Three are in the ledger; the fourth, `databaseSize`, is half: it exists, its cost and its fall are not known |

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B4 (S13): deleting for good works at a full mailbox | A person at a full mailbox | The paths of decision 2 write nothing but `DELETE`; the signal comes after (decision 3) | In the Workers runtime, with the seam of decision 7 on: deleting one message for good, emptying Trash and Spam and deleting ticked lines there succeed, their rows and their objects in the bucket are gone, and the answer says so; the second call fails and the delete is still done and answered as done; moving to Trash, a read mark and a draft save answer `MAILBOX_FULL` and change nothing. A unit test with a recording `sql`: each method of decision 2 runs nothing but `SELECT` and `DELETE`, and fails when an `UPDATE` is added to one. At 98 % a draft save is refused with `MAILBOX_FULL`, as in ADR-0027 |
| B1: inbound mail | Anyone who can send mail | Only the full error is answered with `setReject` (decisions 7, 8) | As ADR-0027's row, and: an error whose message is `database or disk is full: SQLITE_FULL` at the arrival's row is refused with `setReject` and the handler does not throw; an error with any other text is not refused, the handler throws, and nothing of the arrival is left. Each fails without the test of decision 7 |
| B4: per-mailbox authorisation | A non-member; someone who manages the instance | As ADR-0027: `GET …/storage` under `mailbox.read` | The state `full` is answered to a member and 404 to anyone else, as the other states |

Nothing here widens what anyone reaches. "Delete forever" in every place, while the mailbox is full or refusing, is the route that exists today under `mailbox.write`, with no new right.

## Persisted formats, routes and names (rule D12)

- No new table, column, route or code. The state `full` and the code `MAILBOX_FULL` are ADR-0027's.
- One more method of the mailbox object, the second call of decision 3. It is called only by the Worker and is not a contract.
- No migration of the mailbox's database.

## What is not decided here

- **A migration of the mailbox's database at 100 percent.** It runs when the object wakes, and a mailbox where it fails as full cannot be opened at all. Whether each such migration states the room it needs, or a mailbox that cannot migrate is opened for reading and deleting only, needs its own decision before the next migration of that database ships.
- Deleting many messages for good outside Trash and Spam (option I).
- Pacing Podbay's large deletions on the Free plan (option R), and running on Workers Paid only (option S).
- The accounts database's own daily allowances on the Free plan.
- What the account's 5 GB on the Free plan does to a mailbox below its own limit, and what error it gives: ADR-0027 leaves it open, and so does this record.
- Everything ADR-0027 leaves open stays open.

## Consequences

- Eleven Cloudflare facts are in the ledger, read today. Still unverified: what crosses RPC after a full error, whether `databaseSize` goes down after a delete and what reading it costs, whether the daily allowance is the account's or an object's, and its error.
- The build of ADR-0027 starts with one try in the Workers runtime (decision 6) and measures the rows a message writes (decision 9).
- The wrapper in `live.ts` gets three methods about nothing; `deleteMessage` and the emptying route get a second call; the mailbox object gets a memory of being full and one function that says whether an error is full.
- The app gets the notice of decision 5, "Delete forever" in every place while the mailbox is full or refusing, and one sentence in the question before emptying on the Free plan.
- `podbay-security` section 2 (B4, deletion) and [status](../status.md) change when it is built, not before.

## Triggers

Look again when one of these is true:

- `databaseSize` is found not to go down after a `DELETE`, in the Workers runtime or on the platform.
- The page changes what fails over the limit, what goes on, or its sample.
- The text of the daily allowance's error is known, or a page says whether the allowance is the account's or an object's.
- A Worker can read the account's usage.
- A migration of the mailbox's database is planned.
- ADR-0027's own triggers.

## Sources

- Issue [#119](https://github.com/cloudhal-dev/podbay/issues/119); the fact check of 2026-11-29.
- The ledger, read and entered on 2026-11-30: `runtime.durable_objects.sqlite_full`, `runtime.durable_objects.sqlite_full.deletes`, `runtime.durable_objects.sqlite_full.match`, `runtime.durable_objects.sqlite_full.transaction`, `runtime.durable_objects.sql.databaseSize`, `runtime.durable_objects.sql.pragmas`, `limit.durable_objects.gigabyte`, `plan.durable_objects.rows_written_free`, `plan.durable_objects.free_limit_exceeded`, `plan.durable_objects.deletes_written`, `plan.durable_objects.rows_written_indexes`; and, as they stand, `limit.durable_objects.storage`, `runtime.durable_objects.write_coalescing`, `runtime.email.handler.throws`.
- SQLite's page on transactions, section "Response To Errors Within A Transaction" (<https://www.sqlite.org/lang_transaction.html>), read on 2026-11-30: SQLITE_FULL is among the errors after which "the transaction may or may not be rolled back automatically".
- The repository at a51d239: `modules/mail/worker/durableObject/index.ts` (`deleteEmail`, `moveEmail`, `purge`, the constructor), `modules/mail/worker/durableObject/live.ts` (`watch`, `move`, `ABOUT`), `modules/mail/worker/durableObject/emptying.ts`, `modules/mail/worker/durableObject/deeds.ts` (`forgetChangesOf`), `modules/mail/worker/durableObject/labels.ts` (`forgetLabelsOf`), `modules/mail/worker/durableObject/originals.ts` (`messageKeys`), `modules/mail/worker/durableObject/alarm.ts`, `modules/mail/worker/durableObject/migrations.ts`, `modules/mail/worker/lib/messages.ts`, `modules/mail/worker/routes/places.ts`, `modules/mail/worker/router.ts`, `modules/mail/worker/arrival.ts`, `app/components/MessageListToolbar.tsx`, `app/components/email-panel/MessageHeader.tsx`.
- [ADR-0009](0009-emptying-trash-and-spam.md); [ADR-0013](0013-the-mailbox-tells-the-open-app.md); [ADR-0014](0014-acting-on-many-conversations.md); [ADR-0015](0015-the-original-message-is-kept.md); [ADR-0027](0027-a-mailbox-that-fills-up.md).
