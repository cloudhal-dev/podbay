# ADR-0031: A mailbox searches its mail through a full-text index in its own database

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#18](https://github.com/cloudhal-dev/podbay/issues/18)
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. Every platform fact was read that day in the platform's current pages or in the runtime's published source, and is in the [ledger](../cloudflare/ledger.json) or proposed for it under the id named here; how the full-text module itself behaves was read in SQLite's own documentation the same day; what could not be read is marked **needs verification**. Nothing of this record is built.

## Context

Search builds `LIKE` patterns from what a person types, and the platform caps a pattern at 50 bytes: a longer search, or a long address after `from:`, fails instead of finding. Every search reads every message. The [feature scope](../feature-scope.md) asks for full-text search with phrases, exclusions and the operators the parser already knows; the [architecture](../architecture.md) plans an FTS5 index in each mailbox's database. The app speaks English and Turkish (rule D8), and the issue asks how Turkish words are found.

It is a decision because it adds a virtual table, a table and a trigger to the mailbox's database, work for the mailbox's alarm, a field in the search answer, and it changes what a search finds.

## Findings

### What Podbay does today (at 55dcb3a)

- **The parser is in the app** (`app/lib/search-parser.ts`). It takes `from:`, `to:`, `subject:`, `in:`, `is:`, `has:`, `label:`, `before:` and `after:`, quoted values included, and leaves the rest as one free text. It knows no phrase and no exclusion: quotes and minus signs stay in the free text.
- **The route** (`GET /api/v1/mailboxes/:mailboxId/search`, `modules/mail/worker/router.ts`) takes the parsed fields as query parameters; `buildSearchConditions` (`modules/mail/worker/durableObject/search.ts`) makes the conditions, and the list, the count and a deed on everything a search finds ([ADR-0014](0014-acting-on-many-conversations.md), decision 7) all use it, so the three cannot differ. The assistant's and MCP's `search_emails` use the same function.
- **The free text** is one `LIKE '%…%'` on the subject, the body, the sender and the three recipient columns. `from:`, `to:` and `subject:` are `LIKE` on their columns. So a search finds a piece of a word anywhere ("voice" finds "invoice"), and the body is searched with its HTML.
- **Spam and Trash**: a search that names no place leaves them out (`HIDDEN`), and so does a label's list; mail there is found by asking there. A test holds it (`test/workerd/search.test.ts`).
- **The body column** holds a received message's HTML, or its text when it has none. `modules/mail/shared/html-text.ts` turns HTML into text without a DOM, in one linear pass.
- **Rows that change what a search finds** are written in a few places: an arrival is filed (`durableObject/originals.ts`), a draft is saved (`drafts.ts`), a draft becomes a message that waits and leaves (`submissions.ts`), mail written by the assistant (`createEmail`), and deleting for good (`emptying.ts`, `index.ts`, `submissions.ts`, `purge`). Moving, marking, labelling and snoozing change other columns only.
- **Migrations run at every wake** of the mailbox object, and the runner reads one table to know what is applied: "the check must stay this small" (`durableObject/migrations.ts`).

### The platform

| Fact | Ledger id |
|---|---|
| SQLite in a Durable Object includes the FTS5 module, with `fts5vocab` | `runtime.durable_objects.fts5` (in the ledger) |
| The runtime refuses every virtual table except `fts5`, `fts5vocab`, `rtree` and `rtree_i32`, and allows the functions `match`, `highlight`, `bm25` and `snippet` | `runtime.durable_objects.sql.virtual_tables` (proposed; the runtime's source) |
| The runtime allows a trigger whose names are allowed | `runtime.durable_objects.sql.triggers` (proposed; the runtime's source) |
| Writing to a virtual table counts towards rows written, which is what a mailbox's writes are billed by | `runtime.durable_objects.sql.virtual_rows_written` (proposed) |
| `ctx.storage.sql.databaseSize` is the database's size in bytes; the index is part of it | `runtime.durable_objects.databaseSize` (proposed) |
| A `LIKE` or `GLOB` pattern is at most 50 bytes | `limit.durable_objects.like_pattern` (in the ledger) |
| A request to the object may use 30 seconds of CPU time by default | `limit.durable_objects.cpu_per_request` (proposed) |
| A mailbox's database holds at most 1 GB on the Free plan and 10 GB on Workers Paid | `limit.durable_objects.storage` (in the ledger) |
| Which version of SQLite the platform runs, and so whether the trigram tokenizer and contentless-delete tables are there | **Needs verification**, by a test in the Workers-runtime tier and once on the platform. The installed local runtime (workerd 1.20261123.1) carries a SQLite build of 2026-10-16 and the word `trigram`; that says nothing about production |

### SQLite's full-text module (sqlite.org/fts5.html, read 2026-11-30)

- Four tokenizers are built in: `unicode61` (the default), `ascii`, `porter` and `trigram`.
- `unicode61` splits on everything that is not a letter, a number or a private-use character, "is case-insensitive according to the rules defined by Unicode 6.1", and by default removes diacritics from Latin letters (`remove_diacritics` 0, 1 or 2).
- `trigram` matches any sequence of three or more characters anywhere in a text; shorter sequences match nothing.
- A query string is a phrase in double quotes, a double quote inside doubled; a `*` after a phrase makes its last word a prefix. `NOT` is a binary operator: it needs something on its left. A query can be held to one column.
- A contentless-delete table (`content=''`, `contentless_delete=1`, "as of version 3.43.0") keeps no copy of the text and still takes `DELETE`.
- **Turkish.** The page says nothing about it. Unicode's general case rules pair `I` with `i` and leave the Turkish pairs (`I` with `ı`, `İ` with `i`) to a special rule; what `unicode61` does with `İ` and `ı` is not stated and needs a test. Turkish adds endings to words ("fatura", "faturanız", "faturayı"), so a search for whole words alone would miss most of them.

## Options

What the index matches:

| | Option | For | Against |
|---|---|---|---|
| A | Keep `LIKE` | Nothing to build | The 50-byte limit stays; every search reads every message |
| B | **Words, each matched at its start (`unicode61`, every word a prefix)** | Small; "fatura" finds "faturanız"; phrases and exclusions are what the module does best | A piece inside a word is not found any more: "voice" no longer finds "invoice" |
| C | Any piece of three or more characters (`trigram`) | Finds what `LIKE` finds today, in any language | A larger index, in a database with a hard size (ADR-0027); two-letter searches match nothing; whether production has it needs verification |

How letters are compared:

| | Option | For | Against |
|---|---|---|---|
| D | As the tokenizer does | Nothing to write | Unicode 6.1's rules for Turkish `I`, `İ` and `ı` are not what a Turkish reader expects, and the rules live in a version of SQLite nobody here chose |
| E | **One folding function of Podbay's, applied to the text before it is indexed and to the search before it is run** | The same function on both sides; tested in Node; a rule for `ı` and `İ` that the project chose | Searching finds a little more than it should: `ı` and `i`, `ş` and `s` are one letter for search |

Existing mail:

| | Option | For | Against |
|---|---|---|---|
| F | Index it in the migration | Done at once | The migration runs at a wake, within one request's CPU time; a large mailbox would never open |
| G | **The mailbox's alarm indexes it in steps; until it is done, messages not yet indexed are searched the old way, without patterns** | Every wake stays small; results stay complete while it runs | Two ways of searching for a while |

## Decision

Options B, E and G. Every point is proposed; the questions below are the lead's.

**The index**

1. **One full-text table in each mailbox's database**, `search`, contentless-delete (`content=''`, `contentless_delete=1`), with four columns: `subject`, `sender`, `recipients` (To, Cc and Bcc) and `text`, tokenized by `unicode61` with `remove_diacritics 2`. A table `search_rows` (`n` integer primary key, `email_id` unique) gives each message the number the index needs. Nothing of the text is kept a second time.
2. **What is indexed** is made by one pure function in `modules/mail/shared/search-text.ts`: the subject, the stored addresses, and the body as text (through `html-text.ts` when it is HTML), each folded (decision 4). The body counts for its first 200,000 characters of text, so the work and the room one message takes are bounded whatever a sender writes. A message filed as `unparsed` is indexed by its envelope sender only.
3. **Every message is indexed, wherever it is**: Inbox, Spam, Trash, Drafts, Scheduled, Sent, Archive, Snoozed. Where a search looks is decided outside the index, by the place conditions of `buildSearchConditions`, unchanged: a search that names no place still leaves Spam and Trash out, in the list, the count, a deed and the tools, and `in:spam` and `in:trash` still find what is there (deleting for good what a search finds in Trash, `modules/mail/worker/routes/places.ts`, needs it).
4. **Folding, the same on both sides**: the text is put in Unicode's compatibility decomposition, combining marks are dropped, `ı` becomes `i`, and the result is put in lower case without regard to locale. So `İ`, `I`, `ı` and `i` are one letter for search, and so are `ş` and `s`, `ç` and `c`, `ğ` and `g`, `ö` and `o`, `ü` and `u`. What is shown is never folded.
5. **The index is written where the row is, in the same transaction**: when an arrival is filed, when a draft is saved, when a draft becomes a message that waits, and when the assistant writes a draft. A trigger on deleting a row of `emails` removes its index row and its number, so every path that deletes for good, and `purge`, leaves nothing of a message in the index. Moving, marking, labelling, snoozing and muting do not touch it.

**The search**

6. **The app's parser is unchanged**; the free text it leaves is read by the Worker, in one pure module, into terms: a word, a phrase in double quotes, and either of them after a `-`, which excludes it. A search has at most 16 terms, and each is cut to 100 characters after folding. A term with no letter and no number is dropped; a search whose free text keeps no term finds nothing.
7. **What a person types never becomes the module's syntax.** Each term is folded and written into the query as a string in double quotes, with a quote inside doubled: a word as a prefix (`"word"*`), a phrase as it is. The terms to find are joined by `AND` in one `MATCH`, given as a bound value; each excluded term is a condition `NOT IN` the messages that match it, so a search of exclusions alone works. `AND`, `OR`, `NOT`, `NEAR`, `*`, `^`, `:` and braces typed by a person are words like any other.
8. **The operators map to the index and to the row**:

   | Operator | Today | With the index |
   |---|---|---|
   | free text | `LIKE` on six columns | Terms in all four columns (decision 7) |
   | `from:` | `LIKE` on `sender` | The folded value as a phrase in `sender`, its last word a prefix |
   | `to:` | `LIKE` on To, Cc and Bcc | The same in `recipients` |
   | `subject:` | `LIKE` on `subject` | The same in `subject` |
   | `has:attachment`, `is:…`, `in:…`, `label:…`, `after:`, `before:` | Conditions on the row | Unchanged |

   After this no `LIKE` is left in a search, and the 50-byte limit no longer decides what can be found.
9. **The order is unchanged**: newest first, or the order a person chose (ADR-0014, decision 25). Ranking by relevance is not decided here.

**Mail that is already there**

10. **The migration only makes the tables**, so every wake stays as small as today. A new entry of `TIMED` in the mailbox's alarm (`alarm.ts`, last, after the entries ADR-0029 and ADR-0030 add), `indexing`, indexes 200 messages a run, newest first, until no message lacks a number; a mailbox with nothing left sets no time for it.
11. **While it runs, results stay complete.** A message that has no number yet is searched as today, but by `instr` on its lower-cased columns instead of `LIKE`, so no pattern limit applies; the answer carries `indexing`, the number of messages not yet indexed, and the app says that older mail is still being prepared for search. When it reaches 0 the old way is no longer used.

**Room and cost**

12. **The index is part of the mailbox's size**, read by `databaseSize`, and counts towards the steps of [ADR-0027](0027-a-mailbox-that-fills-up.md): at 98 percent a draft save, which writes to the index, is refused like any write that adds data. Before the build is accepted, the index is measured on a corpus made for the test (message counts and sizes recorded with the result) and the steps of ADR-0027 are read again, as that record's trigger asks. Writing the index counts as rows written; the measurement records that too.

**Questions for the lead**

- **Q1. Does a search find words by their start (option B), or any piece of a word, as today (option C)?** Recommended: by their start. It keeps the index small in a database with a hard size and handles Turkish endings; what is lost is a piece inside a word. *Answered on 2026-11-30: as recommended, by their start, option B.*
- **Q2. Are `ı` and `i`, `İ` and `I`, and letters with and without marks one letter for search (decision 4)?** Recommended: yes. A search then finds a little more than was meant, never less, and finds mail typed on a keyboard without Turkish letters. *Answered on 2026-11-30: as recommended, yes.*
- **Q3. Are drafts indexed at every save (decision 5)?** Recommended: yes, since a search finds drafts today; the cost is rows written while a draft is typed. *Answered on 2026-11-30: as recommended, yes.*
- **Q4. Is a message's text indexed up to 200,000 characters (decision 2)?** Recommended: yes. A message with more text is found by what it says in its first 200,000 characters only. *Answered on 2026-11-30: as recommended, yes.*

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B4: per-mailbox authorisation | A member; a non-member; someone who manages the instance | The index is in the mailbox's own database, so a search cannot reach another mailbox's words; the route's right is unchanged | In the Workers runtime: a word that only mailbox B holds is not found from mailbox A by any member of A; a non-member and a manager without a membership get 404; a reader may search |
| B4 (D9, S3): Spam and Trash | A sender whose mail is in Spam | The place conditions, unchanged (decision 3) | The tests of `test/workerd/search.test.ts` pass unchanged, for words, phrases, exclusions and each operator, in the list, the count, a deed and the tools of the assistant and MCP |
| B4 (S13): deletion | Whoever deletes for good | The trigger (decision 5) | After deleting a message for good, after emptying Trash and after `purge`, a word only that message held finds nothing, and the index's vocabulary read through `fts5vocab` no longer has it. Fails with the trigger removed |
| B1: inbound mail | A stranger: subject, addresses, the whole text | The bound of decision 2; terms written as strings (decision 7) | A message with 25 MiB of text, one with a million one-letter words, and one of control and direction characters are filed in bounded time and found by their first words; nothing of them is in a log |
| Input to the index | A member: what they type | Decisions 6 and 7 | Searches of `"`, `""`, `a"b`, `*`, `^x`, `NEAR(a b)`, `subject:x` as free text, `{subject}:x`, `AND`, `OR`, `NOT x`, `-`, 17 terms and a term of 10,000 characters each answer 200 and never a module error; a term with a quote finds the message that holds it |

## Persisted formats, routes and names (rule D12)

- In the mailbox's database: the virtual table `search` (`subject`, `sender`, `recipients`, `text`; `unicode61 remove_diacritics 2`; contentless-delete), the table `search_rows`, the trigger `search_forget`, by one migration with the next free number at build time (today's last is `22_recipient_names`).
- The alarm's kind `indexing`.
- The field `indexing` of the answer of `GET …/search`.
- The folding function and the 200,000-character bound, since changing either means indexing every message again.
- No new route. The ledger entry `limit.durable_objects.like_pattern` loses the search from its `code` when this is built.

## What is not decided here

- Ranking by relevance, and highlighting the words found in a line.
- Searching inside attached files.
- Excluding an operator (`-from:`), and `OR` between terms.
- Suggestions while one types, which [ADR-0026](0026-the-search-box-offers-suggestions.md) decided and this record leaves as they are.

## Consequences

- `search.ts` gets the index; the app's parser does not change; a pure module for terms and one for folding are tested in Node.
- The feature scope's row "Search" can say "Full-text, words by their start" when this is built; [status](../status.md) closes the line about `LIKE` patterns.
- Whether the platform's SQLite has contentless-delete tables is tried before the build; if it has not, this record is opened again (the other shapes keep a second copy of the text, which costs room ADR-0027 counts).

## Triggers

Look again when one of these is true:

- The measurement of decision 12 shows the index takes more room than ADR-0027's steps allow for.
- People ask for a piece inside a word (Q1), or for ranking.
- The platform's SQLite version is documented, or the module changes how it folds letters.
- A second language with its own rules for letters is asked for.

## Sources

- Issue [#18](https://github.com/cloudhal-dev/podbay/issues/18).
- Platform pages read on 2026-11-30 as `index.md`: `durable-objects/api/sqlite-storage-api` (updated 2026-09-21), `durable-objects/platform/limits` (2026-11-13). The runtime's source, `src/workerd/util/sqlite.c++` at workerd commit f8895e6 (2026-11-26), the file that page points to.
- SQLite, "SQLite FTS5 Extension", https://www.sqlite.org/fts5.html, read 2026-11-30.
- The repository at 55dcb3a: `app/lib/search-parser.ts`, `modules/mail/worker/router.ts` (the search route), `modules/mail/worker/durableObject/search.ts`, `labels.ts` (`HIDDEN`), `migrations.ts`, `originals.ts`, `drafts.ts`, `submissions.ts`, `emptying.ts`, `alarm.ts`, `modules/mail/shared/html-text.ts`, `modules/mail/worker/lib/tools.ts`, `test/workerd/search.test.ts`.
- [ADR-0009](0009-emptying-trash-and-spam.md); [ADR-0014](0014-acting-on-many-conversations.md), decisions 7 and 25; [ADR-0026](0026-the-search-box-offers-suggestions.md); [ADR-0027](0027-a-mailbox-that-fills-up.md), its triggers.
