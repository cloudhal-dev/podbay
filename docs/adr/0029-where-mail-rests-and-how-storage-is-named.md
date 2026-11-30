# ADR-0029: An instance chooses once where its mail rests, and storage is named by ids that say nothing

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issues [#95](https://github.com/cloudhal-dev/podbay/issues/95) and [#17](https://github.com/cloudhal-dev/podbay/issues/17)
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. Every platform fact was read that day in the platform's current pages, or in the types the installed tools ship, and is proposed for the [ledger](../cloudflare/ledger.json) under the id named here; what could not be read is marked **needs verification**. Nothing of this record is built.

## Context

Two open questions change how a mailbox and its objects are named, so they are decided together.

**Where an instance's data lives** (#95) is today an accident: the mailbox objects, the index database and the bucket are made wherever the first request or the deployer happened to be. A government or a regulated institution asks this first. The platform fixes the place of each store when it is made, so the choice has a deadline: an instance that holds mail may be too late.

**Storage ids that say nothing** (#17). Each mailbox object is named after the mailbox's address. Files in the bucket are named after the message id and the file's name. [ADR-0015](0015-the-original-message-is-kept.md), decision 3, left both open and asked only that no later decision builds the key of an original from parts.

They belong together because each changes the name under which a mailbox's data is found, and a name that changes on a running instance makes every mailbox look empty. The same name also decides whether a mailbox can have a second address ([#53](https://github.com/cloudhal-dev/podbay/issues/53)) and whether a mailbox made again at an old address starts empty.

It is a decision because it changes sticky names (how the mailbox object and the assistant's object are named), persisted formats (a column of the index, the keys of the bucket, a table in the mailbox's database), the installer contract and the health answer, and what the project may say about where data is.

## Findings

### What Podbay does today (at 55dcb3a)

- **The mailbox object is named after its address**, by `idFromName` on the plain namespace, in five places: the guard (`workers/auth/middleware.ts`, from the address stored in the index, never from the request), arrival (`modules/mail/worker/arrival.ts`), the connection to the open app (`modules/mail/worker/routes/live.ts`), the creation of a mailbox (`modules/mail/worker/routes/mailboxes.ts`) and `getMailboxStub` (`modules/mail/worker/lib/email-helpers.ts`), which the assistant's and MCP's tools use. No jurisdiction is named anywhere.
- **The assistant's object is named after the address too**: arrival wakes it by `idFromName(address)`, and `/agents/<agent>/<address>` reaches it through the agents SDK (`workers/app.ts`).
- **The mailbox object reads its own address from its name**: `ctx.id.name` in `durableObject/leaving.ts` (the sender check when mail leaves) and `durableObject/rules.ts` (the automatic reply). Nothing in its rows says which mailbox it is (ledger `runtime.durable_objects.id.name`).
- **A mailbox deleted and made again at the same address reaches the same object.** `purge` empties it and applies the migrations again "so a mailbox created again at the same address starts from a clean schema"; mail that arrives while a mailbox is being deleted can write into the emptied object ([status](../status.md) and `podbay-security`, B4, list this as open).
- **The index already has an opaque id**: `mailboxes.id` is `mbx_` and a random UUID (`workers/auth/store.ts`). The API never shows it: a mailbox's `id` in an answer is its address.
- **Keys in the bucket.** An original is `raw/` and 32 hexadecimal characters from 16 random bytes, written whole into its row (ADR-0015). A file is `attachments/{message id}/{file id}/{file name}`, built again from the row by `fileKey` (`durableObject/drafts.ts`) for every read and delete. The file name is the sender's, cleaned by `storageFilename` (`lib/filenames.ts`), which removes path characters and keeps `@`. So the issue's wording, "named after the mailbox address", is no longer exact; but a key can carry an address or any other text a stranger put into a file's name, and it is built, not read.
- **Deleting a mailbox** reads every key from its rows (`allKeys`), deletes the objects, then empties the object. Nothing lists the bucket: there is no prefix to list.
- `lib/attachments.ts` (`storeAttachments`) builds a file key too and is called by nothing.

### The platform

| Fact | Ledger id (proposed) |
|---|---|
| A Durable Object can be restricted to a jurisdiction, where it "only run[s] and store[s] data"; the supported values are `eu`, `us`, `fedramp` | `runtime.durable_objects.jurisdiction` |
| A jurisdiction is chosen in code: `namespace.jurisdiction("eu")` gives a subnamespace whose ids are all restricted to it. There is no field for it in the configuration | `runtime.durable_objects.namespace.jurisdiction` |
| **The same name gives a different id in a jurisdiction** than outside it. A different id is another object with its own storage (an inference from one instance per id; no page says it in those words) | `runtime.durable_objects.jurisdiction.name_differs` |
| **Objects do not change location after they are made**; relocating existing ones is "planned for the future". No page offers a copy or a move of an object's storage | `runtime.durable_objects.no_relocation` |
| An object's id is logged outside its jurisdiction "for billing and debugging purposes". Whether its name is (here, an address) is not stated | `runtime.durable_objects.jurisdiction.id_logged` |
| Inside the object, `ctx.id.jurisdiction` gives the jurisdiction, also in an alarm and for an id made by `idFromString` | `runtime.durable_objects.id.jurisdiction` |
| The installed types name `"eu" \| "fedramp" \| "fedramp-high" \| "us"`; no page read lists `fedramp-high` | `tooling.types.durable_object_jurisdiction` |
| The agents SDK installed (0.33.0) takes a `jurisdiction` when it routes to an agent | `tooling.agents.route_jurisdiction` |
| A D1 database's jurisdiction "can only be set on database creation and cannot be added or updated after the database exists" | `runtime.d1.jurisdiction` |
| **The pages disagree about D1.** The platform's data-localization compatibility page (updated 2026-11-17), in its footnote 19 on D1's row in the column about where logs and metadata are kept, says jurisdictional restrictions "are not supported today" | Note on `runtime.d1.jurisdiction` |
| An R2 bucket's jurisdiction is chosen when it is made and "cannot be changed"; a binding to such a bucket must name the jurisdiction as well as the bucket | `runtime.r2.jurisdiction`, `config.r2_buckets.jurisdiction` |
| A queue's jurisdiction is set when it is made and cannot be added, changed or removed later (this matters for [ADR-0030](0030-inbound-mail-goes-through-a-queue.md)) | `runtime.queues.jurisdiction` |
| `list` on a bucket takes a `prefix` and returns only keys that start with it | `runtime.r2.list.prefix` |
| The bucket binding has `head`, `get`, `put`, multipart uploads, `delete` and `list`, and no copy or rename: moving an object is a read, a write and a delete | `tooling.r2.binding_methods` |
| `ctx.id.name` is the name given to `idFromName` or `getByName`, and is `undefined` for `newUniqueId` and for `idFromString` | `runtime.durable_objects.id.name` (in the ledger) |
| Email Routing is marked "not applicable" to the regional controls in the compatibility page; the sending service is not listed. Workers AI is marked not compatible with Regional Services | `plan.data_localization.compatibility` |
| Which plan a jurisdiction needs for Durable Objects, D1 and queues; R2's FedRAMP jurisdiction is for Enterprise customers on request | **Needs verification** except the R2 FedRAMP line (`runtime.r2.jurisdiction`, note) |
| What the local runtime and the tests do with `jurisdiction()` and with a jurisdiction on a bucket binding | **Needs verification**, by a test in the Workers-runtime tier |
| Where Email Routing handles a message on its way in and the sending service on its way out, and where the Worker's own logs are kept | **Not stated** in any page read |

## Options

Where the place is chosen:

| | Option | For | Against |
|---|---|---|---|
| A | Not at all, as today | Nothing to build | The question stays unanswerable, and it cannot be answered later for mail that exists |
| B | **One place for the instance, chosen once when it is made, recorded in the index, and checked at every start** | The deployer makes every store in the same place; a later change of the setting is refused instead of showing empty mailboxes | The Worker cannot read the place of the index or the bucket; it can only record what it was told and check its own objects |
| C | A place for each mailbox | Room for tenants in several places ([#93](https://github.com/cloudhal-dev/podbay/issues/93)) | One bucket and one index serve every mailbox; a place per mailbox needs a bucket per place, which is tenancy, not this record |

How a mailbox object is named:

| | Option | For | Against |
|---|---|---|---|
| D | By its address, as today | Nothing changes | A second address, or a new address, needs the old name for ever; a mailbox made again at an old address gets the old object |
| E | **By the mailbox's id in the index (`mbx_…`), with `idFromName`, inside the instance's place; the name is kept in the mailbox's row** | Says nothing; an address can be added or changed; a mailbox made again is a new object; no new column is needed for new mailboxes, and old ones keep working by their row | The object no longer learns its address from its name: it must keep it |
| F | By `newUniqueId`, with the id stored in the row | Faster at first use (the namespace page) | `ctx.id.name` is empty, also in the alarm; the stored id is one more value that must never be lost |

Keys in the bucket:

| | Option | For | Against |
|---|---|---|---|
| G | As today | Nothing to move | A key holds a stranger's file name; it is built again for every read |
| H | **A random key written whole into the row, after a prefix that is the mailbox's id**: `{mailbox id}/raw/{32 hex}`, `{mailbox id}/file/{32 hex}` | Read only from the row; says nothing a stranger wrote; one listing by prefix shows whether anything of a mailbox is left after it is deleted, which is what "deletion an owner can verify" in the [roadmap](../roadmap.md) needs | Old keys must be moved, by a read, a write and a delete each |
| I | A random key with no prefix | Says even less | Nothing can show that a deleted mailbox left nothing behind |

## Decision

Options B, E and H. Every point is proposed; the questions below are the lead's.

**Where mail rests**

1. **An instance has one place**: `none`, `eu`, `us` or `fedramp`, the jurisdictions every page read lists. It is a variable of the Worker's configuration, `DATA_PLACE`, set by the deployer or the installer, and it says where the deployer made the index database, the bucket and the queues (ADR-0030), and where the Worker makes every mailbox object and assistant object. `fedramp-high`, which only the types name, is not offered.
2. **It is chosen once.** When the first owner is made (`POST /api/setup/owner`), the Worker writes the place into the index, in the instance settings table [ADR-0027](0027-a-mailbox-that-fills-up.md) decided (`instance_settings`, key `data_place`), and no route changes it. At every request that reaches mail, and in the `email` and queue handlers, the configured place is compared with the recorded one. When they differ, the Worker serves no mail, takes no mail (it throws before the arrival's row, so nothing is taken; what the sending server is then told needs verification, ledger `runtime.email.handler.throws`) and makes no mailbox, and the health answer says `mismatch`. A changed setting is then a refusal that says why, never a mailbox that looks empty.
3. **Each mailbox row records how its object is named**: a new column `mailboxes.object_name`. A mailbox made after this is built has its own id there and its object is `MAILBOX.jurisdiction(place).idFromName(object_name)` (or the plain namespace for `none`). A row made before has `NULL`, which means the object named after its address, with no jurisdiction, as today. The guard, arrival, the open app's connection, creation and the tools reach a mailbox only from its row, through one function in `modules/mail/worker/lib/mailbox-rpc.ts`, which replaces the five places that call `idFromName` today.
4. **The assistant's object is named the same way**, from the same row and in the same place; `/agents/<agent>/<address>` still takes the address in its path, and the Worker resolves it through the index before routing, with the SDK's `jurisdiction` option.
5. **The mailbox object keeps its own identity.** One migration of the mailbox's database adds a table `identity` (`mailbox_id`, `address`, one row). It is written by the Worker when the mailbox is made, and for an object made before, from `ctx.id.name` the first time it wakes with an address as its name. `leaving.ts` and `rules.ts` read the address from it instead of from `ctx.id.name`. An object whose name and identity row disagree refuses to send and logs it.
6. **The default is `none`.** The configuration in the repository says `none`, the setup guide and the installer ask before the first deployment, and the setup guide says in one place what each answer means and that it cannot be changed. Until a page states which plan each jurisdiction needs, the guide names the plan only for R2's FedRAMP jurisdiction.
7. **An instance that exists is left where it is, and says so.** It has no `data_place` until its first owner exists; one set up before this is built gets `none` written at its first start when the configured place is `none`, and `mismatch` otherwise. No route moves an instance: moving is an export into a new instance, which belongs to the export record. Before version 0.1 instances are for development, so this costs nothing real.
8. **What the project says, and what it does not.** The documents and the administration area may say: "This instance was set up to keep its data in *place*. Mailbox objects are made there by Podbay, which checks it; the index database, the bucket and the queues are where the deployer made them, which Podbay cannot check." They say nothing about where mail travels (Email Routing and the sending service are not held to a place by anything read), where the Worker runs, or where logs are kept; that ids of mailbox objects are logged outside the place; and that switching the assistant on sends the text of mail to a model the regional controls do not cover. For D1, until a database made with a jurisdiction on a real account settles which page is right, the documents say the index's place is "as the deployer chose it, not confirmed by the platform's own pages".
9. **The setting reaches an operator.** The health answer (`GET /api/health`) gains one field, `place`: the recorded place, or `mismatch`, or `unset` before the first owner. It says nothing about people, mailboxes or mail. The installer contract ([architecture](../architecture.md), section 5) adds: the installer asks for the place, makes the index, the bucket and the queues there, names it on the bucket binding and in `DATA_PLACE`, and reads it back from health.

**Names that say nothing**

10. **New keys are random, read from a row, and begin with the mailbox's id.** An original is `{mailbox id}/raw/{32 hex}` (the shape ADR-0015 already allowed: "after the per-mailbox prefix if one is decided"); a file is `{mailbox id}/file/{32 hex}`. A file row gets a column `storage_key`, written whole when the row is written, as `raw_key` is. `fileKey` becomes a read of that column; for a row whose column is empty it gives the old shape, and nothing else builds a key. A file's name stays in its row and leaves only in `Content-Disposition`, through `lib/filenames.ts`.
11. **A mailbox made before keeps its prefix free**: its object is named by its address, but its new keys begin with its `mbx_` id like any other mailbox's, so the rule "a key never holds an address" holds for every new object.
12. **Old file objects are moved**, in batches of 50, by a step of the mailbox object's alarm (`alarm.ts` stays the one function that sets it) after outgoing mail and snoozed conversations. For each old file: its row gets the new key in a second column, `storage_key_next`, before any byte is written, so the bucket never holds an object no row names; the bytes are read and written under the new key; one transaction moves the new key into `storage_key`; the old object is deleted. `allKeys` and every delete read both columns. Originals are not moved: their keys say nothing, and a prefix alone is not worth a read and a write of every original.
13. **Deleting a mailbox is checked by its prefix.** After the objects its rows name are deleted, a listing by `{mailbox id}/` must be empty; what it finds is deleted and logged by count. Old keys without a prefix are covered by the rows, as today, until the move is done.
14. `storeAttachments` in `lib/attachments.ts`, which nothing calls and which builds a key from parts, is removed with the build.

**Questions for the lead**

- **Q1. Is the place one setting of the instance, chosen once at setup (decisions 1 and 2)?** Recommended: yes. The other answer is a place per mailbox, which needs a bucket per place and is tenancy. *Answered on 2026-11-30: as recommended, yes.*
- **Q2. What is the default?** Recommended: `none`, asked for by the guide and the installer before the first deployment (decision 6). The other answer is `eu` for every new instance, which assumes a plan and an audience the project has not chosen. *Answered on 2026-11-30: as recommended, `none`.*
- **Q3. What happens to an instance that exists?** Recommended: left where it is, recorded as `none`, and refused with `mismatch` if the setting is changed (decision 7). The other answer is a move, which waits for exports. *Answered on 2026-11-30: as recommended, left where it is, recorded as `none`.*
- **Q4. Does the mailbox object stop being named by its address?** Recommended: yes for every mailbox made after the build, and old ones keep their name through their row (decision 3). This is what lets a mailbox answer to a second address (#53) and what gives a mailbox made again at an old address an empty object of its own. *Answered on 2026-11-30: as recommended, yes.*
- **Q5. Do keys carry a prefix of the mailbox's id (decision 10)?** Recommended: yes, so deletion can be verified by a listing. The other answer is random keys only (option I). *Answered on 2026-11-30: as recommended, yes.*
- **Q6. Are old file objects moved (decision 12)?** Recommended: yes, now, while no instance holds real mail, because the issue asks that no key holds an address. The other answer is to leave them, readable through their rows, and say so in the status. *Answered on 2026-11-30: as recommended, yes, now.*
- **Q7. Does the health answer gain `place` (decision 9)?** Recommended: yes. It is one more field in a contract installers read. *Answered on 2026-11-30: as recommended, yes.*

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B4: per-mailbox authorisation | A member; a non-member; someone who manages the instance; a request naming an address | The mailbox is reached only from its row, through one function (decision 3); the guard's rules are unchanged | In the Workers runtime: a non-member, and a manager without a membership, get 404 for a mailbox of each kind (`object_name` empty and set); a mailbox deleted and made again at the same address shows none of the old mail, its old object is not reached, and the assistant's old history is not reached; mail that arrives for the deleted mailbox while it is deleted is not in the new one. A static check finds no `idFromName` or `getByName` on `MAILBOX` or `EMAIL_AGENT` outside the one function. Each fails without its control |
| B4 (S13): deletion | Whoever deletes a mailbox or a message | Keys read from rows, both columns (decision 12); the listing by prefix (decision 13) | After a mailbox with new and old keys is deleted, a listing of its prefix is empty and no old key is left; a move stopped between each two steps leaves no object that no row names, and deleting then removes both |
| B1: inbound mail | A stranger: a file's name | No key is built from it (decision 10) | A file named `a@b.test/../x` is stored under `{mailbox id}/file/{32 hex}`, downloads with its name in `Content-Disposition` only, and no key in the bucket contains `@` |
| B6: the outbound sender | A member who sends; a mismatch between an object's name and its identity | The address is read from `identity` (decision 5) | An object whose identity row names another address refuses to send and the send binding of the tests is not called; an old object learns its address once from its name and then sends as before |
| B7: the operator surface | The deployer; anyone who reads health | The recorded place and the comparison (decision 2); health holds to its fields | With the configured place changed after setup, every mail route answers with one refusal, an arrival is not taken and leaves no row, and health says `mismatch`; health says nothing else new. Whether the local runtime honours `jurisdiction()` is recorded from the same test |

## Persisted formats, routes and names (rule D12)

- The variable `DATA_PLACE` (`none`, `eu`, `us`, `fedramp`).
- In the index: the key `data_place` of `instance_settings` (ADR-0027's table, made by whichever of the two is built first) and the column `mailboxes.object_name`, by one D1 migration with the next free number at build time (today's last is `0010_manager_changes_seen.sql`).
- In the mailbox's database: the table `identity` and the columns `attachments.storage_key` and `attachments.storage_key_next`, by one migration with the next free number at build time (today's last is `22_recipient_names`).
- The key shapes `{mailbox id}/raw/{32 hex}` and `{mailbox id}/file/{32 hex}`.
- How the mailbox object and the assistant's object are named: `idFromName(mailboxes.id)` in the instance's place, or the address for a row whose `object_name` is empty.
- The field `place` of `GET /api/health`, with the values above, `mismatch` and `unset`.
- No new route. No change to `wrangler.jsonc` except `DATA_PLACE` and, where the place is not `none`, `jurisdiction` on the bucket binding.

## What is not decided here

- A place per mailbox, and tenants (#93).
- Moving an instance to another place; exports and import.
- Where mail travels, where the Worker runs, and where logs are kept: Regional Services and the metadata boundary are paid add-ons of the platform and are the deployer's to buy and to configure.
- Aliases and domains (#53): this record only makes them possible.
- Moving old originals under the prefix, and renaming old mailbox objects (no way to move an object's storage is documented).

## Consequences

- The ledger gains the entries of the findings before the build, and one test in the Workers-runtime tier records what the local runtime does with `jurisdiction()` and with a jurisdiction on the bucket binding.
- The D1 question is settled on a real account, with the lead's leave, by making a database with a jurisdiction and reading it back; until then the documents say what decision 8 says.
- The five calls of `idFromName` become one function; a static check holds it there.
- The setup guide, the installer contract and the health answer change together; [status](../status.md) gets a line for each control and closes "opaque storage ids" in B4 when the move is done.
- `podbay-security`, section 2: B4 and B7 change.

## Triggers

Look again when one of these is true:

- The platform documents a way to move or copy an existing Durable Object, or a new jurisdiction.
- The two D1 pages agree, or a real account settles them.
- Tenants (#93) or aliases (#53) are taken up.
- A page states where the Worker's logs, Email Routing or the sending service keep data.

## Sources

- Issues [#95](https://github.com/cloudhal-dev/podbay/issues/95) (with the research comment of 2026-11-20), [#17](https://github.com/cloudhal-dev/podbay/issues/17), [#53](https://github.com/cloudhal-dev/podbay/issues/53), [#44](https://github.com/cloudhal-dev/podbay/issues/44), [#20](https://github.com/cloudhal-dev/podbay/issues/20).
- Platform pages read on 2026-11-30 as `index.md`: `durable-objects/reference/data-location` (updated 2026-06-26), `durable-objects/api/namespace` (2026-11-05), `durable-objects/api/id` (2026-05-27), `d1/configuration/data-location` (2026-10-02), `data-localization/compatibility` (2026-11-17), `r2/reference/data-location` (2026-08-19), `r2/api/workers/workers-api-reference` (2026-11-04), `queues/configuration/data-location` (2026-10-12).
- Installed types: `worker-configuration.d.ts` generated with workerd 1.20261123.1; `agents` 0.33.0.
- The repository at 55dcb3a: `workers/auth/middleware.ts`, `workers/auth/store.ts`, `workers/app.ts`, `modules/mail/worker/arrival.ts`, `modules/mail/worker/routes/live.ts`, `modules/mail/worker/routes/mailboxes.ts`, `modules/mail/worker/lib/email-helpers.ts`, `modules/mail/worker/lib/filenames.ts`, `modules/mail/worker/lib/original.ts`, `modules/mail/worker/lib/attachments.ts`, `modules/mail/worker/durableObject/drafts.ts`, `originals.ts`, `leaving.ts`, `rules.ts`, `index.ts` (`purge`), `migrations/0002_index.sql`, `wrangler.jsonc`.
- [ADR-0015](0015-the-original-message-is-kept.md), decisions 2, 3 and 25; [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md); [ADR-0027](0027-a-mailbox-that-fills-up.md), its persisted formats.
