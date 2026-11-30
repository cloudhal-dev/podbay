# ADR-0032: A mailbox is exported as one archive of standard files, and deleting it says what was removed

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#19](https://github.com/cloudhal-dev/podbay/issues/19)
- Depends on: [ADR-0029](0029-where-mail-rests-and-how-storage-is-named.md) (opaque storage ids, issue [#17](https://github.com/cloudhal-dev/podbay/issues/17)), proposed in parallel with this record and accepted with it on 2026-11-30, as recommended. Decisions 8 and 15 say what changes if it is not accepted as expected.
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. The platform facts relied on were read today from the current documentation, and each is an entry of the [ledger](../cloudflare/ledger.json); what an alarm step may take of CPU on Workers Free needs verification. Nothing of this record is built.

## Context

A mailbox's owner cannot take their mail out of Podbay, and cannot see that a deleted mailbox is gone. Issue #19 asks for four things: an export as standard files, made without one request holding the whole mailbox in memory; an export that only the person who asked reaches, with fresh proof, and that expires; a deletion that removes the rows and the objects and reports what it removed; and regression tests for both, because both are trust boundaries (B8, and B4 for deletion).

The design already promises parts of this and none of it is built. The [architecture](../architecture.md) puts exports "under a per-mailbox prefix" in R2 and plans a `scheduled` handler for them; rule S13 says deletion deletes, proven by "a test [that] deletes and then lists every store for leftovers"; boundary B8 says an export "is made only for someone who may read the mailbox, after step-up; it is stored under the mailbox's prefix, served as a download, audited, and removed with the mailbox". The [feature matrix](../feature-scope.md#3-feature-matrix) has "exports" under Administration in phase A and "mailbox archives, `.eml` and `.mbox`" under Import and export in phase B.

It is a decision because it adds a persisted format (the archive and its manifest), tables in the mailbox's database, routes other programs call, a change to the answer of `DELETE /api/v1/mailboxes/:mailboxId`, and a new way for a mailbox's whole content to leave the account.

## Findings

### What the code does today

- **What a mailbox holds.** The mailbox object's database holds the rows: messages (`emails`, with `body`, `raw_headers`, `raw_key`), attachments, labels, rules, known addresses, submissions, deeds and the rest (`modules/mail/worker/durableObject/migrations.ts`, last `22_recipient_names`). The bucket holds a message's original under a random key `raw/<32 hex>` read from its row (`newRawKey`), and each file of a message under `attachments/<email id>/<file id>/<file name>` (`fileKey` in `durableObject/drafts.ts`). Neither kind of key carries the mailbox, so nothing in the bucket can be listed as "this mailbox's".
- **Which messages have an original.** A received message stored since ADR-0015 was built (2026-11-17) has one. A sent message, a draft, a message waiting in Scheduled and a message received before that day have none (`NO_ORIGINAL_CODE` in `modules/mail/shared/original.ts`). An export of standard files must build those from the row.
- **How a mailbox is deleted.** `DELETE /api/v1/mailboxes/:mailboxId` needs `mailbox.manage` and fresh proof. It reads every key the mailbox names (`allKeys`), deletes those objects 1000 at a time, empties the mailbox object (`purge`: `deleteAlarm`, `deleteAll`, then the migrations again so a mailbox made again at that address starts clean), deletes the objects named by what arrived meanwhile, then removes the index row with one audit record `mailbox.deleted` (`modules/mail/worker/routes/mailboxes.ts`, `workers/auth/store.ts`). It answers 204 and says nothing of what it removed. The memberships, a key's grant for the mailbox and the marks of `manager_changes_seen` go with the index row by `on delete cascade` (`migrations/0002_index.sql`, `0004_api_keys.sql`, `0010_manager_changes_seen.sql`). The `audit` table has a `detail` column.
- **How bytes leave today.** An original and a risky attachment leave by a `POST` from the app's own page, which reads the answer into memory and saves it (`app/lib/original.ts`, `app/lib/attachments.ts`). That is fine for 25 MiB; it is not for an archive of many GiB. The page's policy has `form-action 'self'` (`shared/security-headers.ts`), so a form on the app's own page may post to the app.
- **Fresh proof** is a session younger than 600 seconds (`FRESH_SECONDS`, `workers/auth/fresh.ts`); a route marked `fresh` in `workers/auth/route-table.ts` refuses an older one with `NOT_FRESH`.
- **The mailbox's alarm** is set by one function (`durableObject/alarm.ts`) and serves snoozed mail, outgoing mail and unfinished deeds (ADR-0010, ADR-0016, #35).

### The platform (read today; each an entry of the ledger)

- **Multipart uploads.** `createMultipartUpload` and `uploadPart`: "Each part must be uniform in size with an exception for the final part which can be smaller." The minimum part is 5 MiB except the last, the maximum 5 GiB, and an upload has at most 10,000 parts. "Uncompleted multipart uploads will be automatically aborted after 7 days." A part given as a stream must have a known length, as for `put()`.
- **Ranged reads.** `get` accepts a `range` "to restrict the data returned in `body`" (already `runtime.r2.get.range`).
- **Deletes.** "R2 deletes are strongly consistent. Once the Promise resolves, all subsequent read operations will no longer see the provided key value pairs globally." Up to 1000 keys per call.
- **Listing** takes a `prefix` and returns only keys that start with it, page by page with `truncated` and `cursor`.
- **Memory.** An isolate has 128 MB.
- **Calls.** A call to R2 is a subrequest: 50 per invocation on Workers Free, 10,000 on Workers Paid; "Subrequests to internal services" 1,000 on Free.
- **Time.** An HTTP request has no duration limit while the client stays connected. An alarm handler has 15 minutes of wall time and is retried up to six times when it throws. CPU: the Durable Objects limits give "30 seconds (default)" per invocation; the same page says Durable Objects "have the same per invocation CPU limits" as any Worker, which is 10 ms on Workers Free. **The CPU an alarm step may take on Workers Free needs verification**; the two sentences do not settle it.
- **`deleteAll`** of a SQLite-backed object is "atomic (all or nothing)".
- **Storage.** A Durable Object stores at most 10 GB on Workers Paid, 1 GB on Free; R2 has no limit per bucket.

### The formats (read today)

- **mbox** (RFC 4155) has no single rule for a body line that begins with `From `: implementations escape it, some escape again, some do not, and the RFC "does not prescribe any escape syntax" for such lines (appendix A). An mbox cannot promise that what comes out is the bytes that came in.
- **Zip** (PKWARE APPNOTE 6.3.10): a file's data may be followed by a data descriptor, so its checksum (CRC-32) can be written after its bytes; a size or an offset beyond `0xFFFFFFFF`, or more than 65,535 entries, needs the ZIP64 records. A mailbox can pass both.

## Options

The format:

| | Option | For | Against |
|---|---|---|---|
| A | **One zip archive with one `.eml` file per message and a manifest** | A received message leaves as exactly the bytes that arrived; one `.eml` opens in any mail program; a zip opens on every desktop; the manifest keeps places, labels and marks, which no message format holds | Podbay writes zip itself, ZIP64 included, and computes CRC-32 over every byte |
| B | One mbox file | One file; many mail programs import it | The `From ` lines are escaped in some way RFC 4155 does not fix, so the bytes change; places and labels are lost or need one mbox per place |
| C | A gzip-compressed tar of `.eml` files | No checksum per entry; gzip is in the runtime (`CompressionStream`) | Not opened by every desktop without a tool; the same work otherwise |
| D | Both A and B | Every importer is served | Two writers, two sets of tests, for a second format nobody has asked for yet |

Where the work runs:

| | Option | For | Against |
|---|---|---|---|
| E | One request streams the archive to the browser as it is read | No stored copy, nothing to expire | The request holds the mailbox's reads for as long as the download lasts; a dropped connection starts over; 50 or 10,000 calls in one invocation bound the size |
| F | The `scheduled` handler, as the architecture planned | Separate from the mailbox's own work | A Cron Trigger finds work by looking for it everywhere; the mailbox's rows are read through the object anyway |
| G | **The mailbox object, in bounded steps from its one alarm, into a multipart upload** | The object owns the rows; a step is small and resumes after a failure; the alarm already exists and is retried | The alarm serves three things already; an export makes it longer-lived |

## Decision

Options A and G. Every decision is proposed.

1. **What is exported: every message of the mailbox, in every place, as it was when the export started.** A message stored later is not in it; one deleted meanwhile is left out and named in the manifest as gone. Rules, settings, signatures, known addresses and members are not exported by this record.
2. **One zip archive.** It holds one `.eml` file for each message and `manifest.json`. Entries are stored without compression. ZIP64 records are written whenever a size, an offset or the count needs them, from the first build.
3. **A message with an original is its original, exactly.** Its bytes are read from the bucket by the key its row names and written unchanged. A message without one (sent, a draft, waiting in Scheduled, or received before originals were kept) is **rebuilt** from its row by one pure function: `From`, `To`, `Cc`, `Bcc` (only for mail this mailbox wrote), `Subject`, `Date`, `Message-ID`, `In-Reply-To`, `References`, the body, and the files read from the bucket. Nothing is added to a rebuilt message to mark it; the manifest says so.
4. **Names inside the archive** are made by Podbay, never from a message: `<place>/<the day as eight digits>-<the first twelve letters and digits of the message's id>.eml`, as `originalFileName` makes the name of an original. A label's name appears only inside `manifest.json`, as text.
5. **The manifest** is JSON with `"format": 1`, the time the export started, and for each file: its path, the place, the labels by name, read, starred, the date, and `"source": "original" | "rebuilt"`; and the messages that were gone or whose original was missing. It has no address of anyone but in the messages themselves. Its shape is a persisted format from the first release (rule D12).
6. **The work is done by the mailbox object, in steps from its one alarm.** `alarm.ts` gains one more entry, after snoozed and outgoing mail. A step reads the next messages in the order of the time they were stored and their id, reads each original in ranges, computes CRC-32 as it goes, and fills a part of exactly 16 MiB; a full part is uploaded with `uploadPart`. A step ends after one part, or after 200 calls to the bucket, whichever comes first, and records where it stopped in the mailbox's database: the message, the offset inside its entry, the checksum so far, the part number, the parts uploaded, and the offset in the archive. What it has of a part that is not full yet is kept there too, in pieces of at most 1 MiB, and the next step goes on from it, so a mailbox of many small messages moves forward as surely as one of large ones. Each entry's line of the central directory is kept as a row until the end, when the directory is written and the upload completed. **Nothing holds more than one part and one chunk of a message.** A step that throws is retried by the platform; one that fails six times leaves the export `failed`, its upload aborted and its rows removed.
7. **One export at a time in a mailbox.** A second request while one is being made answers 409 with the code `EXPORT_RUNNING`. At 16 MiB a part and 10,000 parts, an archive is at most 156 GiB; a mailbox larger than that is refused at the start with `EXPORT_TOO_LARGE`, from the sizes its rows already hold.
8. **Where it is kept.** In the bucket, under a random key read from the export's row, never built from a request. **This follows ADR-0029**: if that record gives every object of a mailbox a prefix of its own opaque id, the export is kept under it; if it does not, the key is `exports/<32 hex>` and the row is the only thing that names it.
9. **Who may ask: an owner of the mailbox** (`mailbox.manage`), with fresh proof. Managing the instance gives nothing here: an owner or administrator of the instance without a membership gets 404, as for every mailbox route (hard rule 3). *Question 1* asks whether every member who reads should be able to.
10. **Who reaches it: only the person who asked.** The row keeps their user id; anyone else, another owner of the same mailbox included, gets 404 for it. Downloading needs fresh proof again, and the membership and right the guard checks at that moment: someone who is no longer an owner of the mailbox cannot download, and their exports are deleted by the next step of the alarm.
11. **It expires.** A finished export is kept for 72 hours (*question 2*), then the alarm deletes its object and its row. It is deleted at once when its person deletes it, when it fails, and with the mailbox.
12. **The download is a form posted from the app's own page**, so the browser writes the file to disk as it arrives and the app never holds it. The answer streams the object from the bucket with `Content-Type: application/zip`, `Content-Disposition: attachment` and a name of Podbay's: `mailbox-export-<the day as eight digits>.zip`. It may be downloaded more than once until it expires.
13. **Routes**, each in `workers/auth/route-table.ts`: `POST …/exports` (`mailbox.manage`, `fresh`) starts one; `GET …/exports` (`mailbox.manage`) lists the caller's own exports of the mailbox with their state (`running`, `ready`, `failed`), how many messages are done of how many, the size and when it expires; `DELETE …/exports/:exportId` (`mailbox.manage`) deletes one of the caller's own; `POST …/exports/:exportId/download` (`mailbox.manage`, `fresh`) downloads it. No tool of the assistant or of MCP starts, lists or downloads an export.
14. **Audit.** Starting, finishing, failing, downloading, deleting and expiring an export are each written to the audit log with the mailbox and the person, and in `detail` the counts and the size; never a correspondent's address and never a subject.
15. **Deleting a mailbox reports what it removed.** The answer becomes 200 with a report: the rows removed from the mailbox's database, by table, counted inside the call that empties it, before `deleteAll`; the objects removed, by kind (originals, files, arrivals, exports); the rows removed from the index (the mailbox, its memberships, keys' grants for it, its owners' marks), counted in the same batch before the row goes; and what is kept on purpose, the audit records. The same counts are written to the `detail` of `mailbox.deleted`, so whoever reads the audit log can see them after the mailbox is gone. **The check:** after the purge the mailbox object is asked again and must hold no message, file, arrival or export row; and, when ADR-0029 gives a mailbox a prefix of its own, the bucket is listed by that prefix and must return nothing. Until then the report says the objects were deleted, which the platform's strong consistency makes true when the call returns, and does not claim a listing.
16. **A deletion that did not finish says so and can be finished.** When an object could not be deleted or the check finds anything, the index row and the memberships stay, the answer is 500 with the report and the code `DELETE_UNFINISHED`, and deleting again goes on from what is left, as a failure on the way does today.
17. **Nothing else moves.** The original's own routes, the attachment rules and the content policies are unchanged. The `scheduled` handler the architecture plans is not used for exports; a scheduled backup (the architecture's "on a schedule") is not decided here.

### Questions for the project lead

1. **Who may export a mailbox?** (a) **An owner of the mailbox only** (`mailbox.manage`) (recommended: an export is the whole mailbox leaving at once, and the owner is the one who answers for it); (b) every member who reads (`mailbox.read`), which is what boundary B8 says today; (c) an owner, and a reader only for what they could open anyway, which is the same as (b) in a mailbox and adds nothing. *Answered on 2026-11-30: as recommended, (a), an owner of the mailbox only.*
2. **How long is a finished export kept?** (a) **72 hours** (recommended: long enough to download a large file on a slow line, short enough that a copy of the whole mailbox does not lie in the bucket); (b) 24 hours; (c) 7 days. *Answered on 2026-11-30: as recommended, (a), 72 hours.*
3. **Is mbox offered as well?** (a) **Not now** (recommended: one writer and its tests first; mbox changes the bytes, RFC 4155); (b) yes, as a second choice at the start. *Answered on 2026-11-30: as recommended, (a), not now.*

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B8: exports | A member, or someone with a session: the mailbox in the path, the export id | The route table and `authorize`; the row's person (decision 10); fresh proof on start and download; expiry (decision 11) | In the Workers runtime: 404 to a non-member and to an instance administrator without a membership on all four routes; 403 to a reader and a sender; 403 `NOT_FRESH` with a session older than 600 seconds on start and download; another owner of the same mailbox gets 404 for the export; after the expiry, and after the person stops being an owner, the download is refused and the object is gone from the local bucket. Each fails without its control |
| B8: what the archive holds | Strangers wrote every message in it | Names in the archive are Podbay's (decision 4); originals are copied, never parsed; the manifest holds text only | Unit: the name of every entry matches `^[a-z]+/\d{8}-[a-z0-9]{12}\.eml$` for messages whose subject, sender, file names and label names hold `../`, `/`, `\`, a NUL and line breaks; an archive with more than 65,535 entries and one past 4 GiB (made of a repeated small message, in the test's own bucket) opens with a standard reader and every original's bytes compare equal |
| B4: memory and scale | A mailbox's size | Steps of one part and 200 calls (decision 6) | In the Workers runtime: an export of a mailbox whose originals add up to more than three parts finishes over several alarm runs, no run reads more than one part's worth, and a run made to throw is taken up again and gives the same archive |
| B4 and S13: deletion | An owner with fresh proof | The objects go before the rows, the check (decisions 15 and 16) | In the Workers runtime: after deleting a mailbox with messages, files, an arrival half done and a finished export, the report's counts equal what was put in, the local bucket holds none of the keys, the mailbox object holds no row, the index holds no membership or grant; a bucket made to fail one delete leaves the index row and answers `DELETE_UNFINISHED`, and a second delete finishes |
| B3: fresh proof | A session cookie | `fresh` on the two routes | Covered by the first row |

What remains: a person who may download an export holds the whole mailbox on their own machine afterwards. That is what an export is; the audit log records who took it and when.

## Persisted formats, routes and names (rule D12)

- The archive's layout and `manifest.json` with `"format": 1`.
- Tables in the mailbox's database, by one migration (the next free number at build time; today's last is `22_recipient_names`): `exports` (id, the person, state, the time it started and expires, the object's key, the upload's id, the cursor of decision 6, counts and size), `export_entries` (one row per entry until the directory is written) and `export_pieces` (the part not yet full, decision 6). All three are emptied when the export finishes, fails or is deleted, except the one row of `exports` that a finished export keeps until it expires.
- The routes `POST` and `GET …/exports`, `DELETE …/exports/:exportId`, `POST …/exports/:exportId/download`.
- The answer of `DELETE /api/v1/mailboxes/:mailboxId`: 200 with the report, in place of 204; the code `DELETE_UNFINISHED`.
- The codes `EXPORT_RUNNING`, `EXPORT_TOO_LARGE`, `EXPORT_GONE` (an export that expired or was deleted).
- Audit actions for an export (decision 14), and counts in the `detail` of `mailbox.deleted`.

## What is not decided here

- Exporting rules, settings, signatures, known addresses and members.
- mbox as a second format (question 3), and compression inside the archive.
- A scheduled backup of every mailbox.
- Importing an archive (phase B).
- What the CPU of one alarm step may be on Workers Free (it needs verification); a step is sized for Workers Paid, where sending already puts every instance that sends to anyone (`plan.email_sending.workers_paid`).
- Exports when ADR-0029 is not accepted as expected: decisions 8 and 15 say what happens, and a listing check waits for a per-mailbox prefix.

## Consequences

- Boundary B8 leaves "not built" when this is built; its line in section 2 of `podbay-security` and [status](../status.md) change with it.
- The mailbox's alarm has a fourth kind of work. A long export must not hold back outgoing mail: the export's entry runs after the others in each run.
- Podbay writes zip with ZIP64 and a rebuilt message in MIME. Whether that is a dependency or Podbay's own code is chosen at build time, under the licence rules (S15, S17).
- An owner sees the report when a mailbox is deleted, and an instance's managers see it in the audit log.
- The work comes in the usual order: the zip writer and the rebuild, pure, with unit tests; the tables, the steps and the alarm entry, with tests in the Workers runtime against the local bucket; the routes and the deletion report; the app (an export section in the mailbox's settings, the form that downloads); a browser test that downloads an archive to disk; the documents.

## Triggers

Look again when one of these is true:

- ADR-0029 is accepted, changed or refused (decisions 8 and 15).
- An export of a real mailbox is found to take longer than a day, or a step to run out of CPU.
- Someone asks for mbox, or to import an archive.
- The ledger records the CPU of an alarm step on Workers Free.

## Sources

- Issue [#19](https://github.com/cloudhal-dev/podbay/issues/19); issue [#17](https://github.com/cloudhal-dev/podbay/issues/17) and ADR-0029.
- Cloudflare, read on 2026-11-30: `https://developers.cloudflare.com/r2/api/workers/workers-api-reference/index.md` (page of 2026-11-04), `https://developers.cloudflare.com/r2/objects/upload-objects/index.md` (2026-07-29), `https://developers.cloudflare.com/r2/platform/limits/index.md` (2026-10-30), `https://developers.cloudflare.com/workers/platform/limits/index.md` (2026-11-25), `https://developers.cloudflare.com/durable-objects/platform/limits/index.md` (2026-11-13), `https://developers.cloudflare.com/durable-objects/api/alarms/index.md` (2026-11-18), `https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/index.md` (2026-09-21), `https://developers.cloudflare.com/d1/sql-api/foreign-keys/index.md` (2026-11-20).
- RFC 4155, "The application/mbox Media Type", section 2 and appendix A, `rfc-editor.org/rfc/rfc4155.txt`; PKWARE, ".ZIP File Format Specification" (APPNOTE.TXT 6.3.10), sections 4.3.9 (data descriptor), 4.3.14 (Zip64 end of central directory record) and 4.4.1.4.
- The repository at 55dcb3a: `modules/mail/worker/routes/mailboxes.ts`, `modules/mail/worker/durableObject/index.ts` (`purge`), `durableObject/originals.ts`, `durableObject/drafts.ts` (`fileKey`), `durableObject/alarm.ts`, `durableObject/migrations.ts`, `modules/mail/worker/lib/original.ts` (`newRawKey`), `modules/mail/worker/lib/messages.ts` (`deleteObjects`), `modules/mail/shared/original.ts`, `workers/auth/store.ts` (`deleteMailbox`), `workers/auth/route-table.ts`, `workers/auth/fresh.ts`, `shared/security-headers.ts`, `app/lib/original.ts`, `migrations/0002_index.sql`, `docs/architecture.md`, `docs/engineering-rules.md` (S13), `.claude/skills/podbay-security/SKILL.md` (B8).
- [ADR-0011](0011-drafts-keep-their-files.md); [ADR-0015](0015-the-original-message-is-kept.md), decisions 5, 9 and 22; [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md).
