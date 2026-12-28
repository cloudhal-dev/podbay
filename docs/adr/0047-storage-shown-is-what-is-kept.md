# ADR-0047: The storage a mailbox shows is all it keeps, files in the bucket included, and the bar is only for the part with a limit (amends ADR-0027, decisions 1, 10 and 11)

- Status: **Proposed**
- Date: 2026-12-28
- Proposed by: the coding agent, after the project lead found on 2026-12-28 that the storage shown in the app is the database's alone and misleads, and asked whether it should not be the bucket's
- Amends: [ADR-0027](0027-a-mailbox-that-fills-up.md), decisions 1 (what is shown at the foot of the rail), 10 (what the route answers) and 11 ("the bucket is neither counted nor shown"). ADR-0027 is accepted and is not edited; its steps, its limit and everything else of it stand, as [ADR-0040](0040-a-full-mailbox-what-the-platform-allows.md) amends them.
- Sources: read on 2026-12-28 on `main` at 5c199f5 and listed at the end. Built in the same change, since what is shown is easy to take back: no migration, no new route and no change of a right.

## Context

A mailbox keeps mail in two places. The text of its messages, their metadata and the search index are in its own database, which has a hard limit. The messages as they arrived and the files are in the instance's R2 bucket, which has none. The app showed one figure under the word "Storage": the database's, against the database's limit. A mailbox with 5 GB of attachments read "20 MB of 1 GB used".

ADR-0027 chose that because only the database can fill up, and because the binding has no call for the size of a bucket. The first reason holds for the warning and not for the word "Storage". The second is no obstacle: the size of every object is already in the row that names it.

## Options

| | Option | For | Against |
|---|---|---|---|
| A | As before: the database alone | Nothing to build | The word says more than the figure |
| B | The bucket alone | It is where the volume is | The one part that can fill up, and refuse mail, is hidden |
| C | **Everything as the figure, and a bar for the part with a limit** | Each figure is what it says | Two parts to explain in the settings |

And for reading the size of the bucket's part:

| | Option | For | Against |
|---|---|---|---|
| D | List the mailbox's prefix in the bucket | The bucket's own word | A paid call for every thousand objects, each time; objects from before ADR-0029 have no prefix |
| E | **Add up the sizes the rows hold** | One read of the mailbox's own database | An index, since a message's size stands behind its text in the row |

## Decision

1. **The figure "Storage" is everything the mailbox keeps**: the size of its database and the bytes of its originals and files in the bucket. The rail shows that figure and no limit beside it.
2. **The bar is the database's alone**, named "Text and search", against the instance's limit. In the rail it appears from 80 percent on, when it starts to matter; in the settings and with the figures it is always there, beside the bucket's part, each with a sentence on where it is kept. Wherever the limit is shown and nobody chose it, the app still says so.
3. **`GET …/storage`, and the figures that carry the same object, answer one more field, `files`**: bytes, or `null` while it is not known. The app says "not known yet" for `null`, never zero. The right is as before, `mailbox.read`: a person who manages the instance and is not a member is told nothing. No tool's handle reaches it.
4. **It decides nothing.** `state`, the steps, the refusal of new mail and the notice are the database's, as before.
5. **What is counted:** the original of every message that has one, the originals that wait to be filed, and every file whose bytes are there. A file that came in a message is in the bucket twice, inside the original and by itself, and counts twice, because it is kept twice. **Not counted:** an export (ADR-0032). It is one person's, so its archive is left out of a size every member sees. (The database grows a little while an export is being made, by a part of the archive at most, and did before this record.)
6. **The index is not a migration.** The mailbox's migrations run when its object wakes, and one that fails for want of room would leave a full mailbox that cannot be opened; ADR-0040 leaves that open and asks for a decision before the next one ships. This index is made the first time the size is asked for while the mailbox is below 80 percent, by a method of its own. A mailbox that is above it, and has no index yet, answers `null` until it has room. It is tried once in each time the object is awake, and a database that has no room for it after all leaves the size not known and is not remembered as full.

## What it costs

- One row in the index for each message with an original: one more row written when it arrives and one when it is deleted for good.
- Making the index reads the mailbox once and writes one row for each message with an original. In the local runtime 500 messages with 50 MB of text took 9 ms and 501 rows (`test/workerd/kept.test.ts` holds the rows). A mailbox of several gigabytes was not measured, and on the Workers Free plan the rows count towards the account's 100,000 a day. A new mailbox has its index from the first time it is opened, so only a mailbox from before this change pays it at once.
- Each reading of the size reads one row for each message with an original and one for each file. The app asks when a mailbox opens and when mail comes or goes, at most once a minute.

## What is not decided here

- A migration of the mailbox's database at 100 percent (ADR-0040).
- A size for the whole instance in the administration area. It would wake every mailbox, or keep a count in the index.
- A limit a person sets on a mailbox's files. The platform has none.

## Sources

- The ledger: `limit.r2.bucket_size` (read on 2026-12-28), `limit.durable_objects.storage`, `limit.durable_objects.gigabyte`, `plan.r2.price`, `runtime.durable_objects.sql.databaseSize`.
- The repository at 5c199f5: `modules/mail/worker/durableObject/room.ts`, `originals.ts`, `migrations.ts` and `exports.ts`, `modules/mail/worker/lib/room.ts`, `modules/mail/app/components/StorageMeter.tsx`.
- [ADR-0015](0015-the-original-message-is-kept.md); [ADR-0027](0027-a-mailbox-that-fills-up.md); [ADR-0029](0029-where-mail-rests-and-how-storage-is-named.md); [ADR-0032](0032-exports-and-deletion-an-owner-can-verify.md); [ADR-0040](0040-a-full-mailbox-what-the-platform-allows.md).
