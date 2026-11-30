# ADR-0033: A sender's name is kept when mail arrives, shown beside the address, and never trusted

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#50](https://github.com/cloudhal-dev/podbay/issues/50)
- Builds on: [ADR-0024](0024-a-recipients-name-beside-the-address.md), decision 5 (the characters a name refuses), and [ADR-0012](0012-a-persons-choices-and-known-addresses.md), decision 16 (a known address's name never comes from received mail).
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. No platform fact is relied on. Nothing of this record is built.

## Context

A message from `Ilse Brandt <ilse@northwind.test>` is shown as "ilse" in the list and as the bare address on the open message. The name the sender gave in `From` is not kept when mail arrives, so the app has nothing better to show.

Issue #50 asks that the name be kept, cleaned of control characters and held to a length; that the list show it and the open message show it with the address beside it; that a name never hide the address, and that one which looks like another address be shown as suspicious or not at all; and that mail already stored fall back to what is shown today. It says the name "is text a stranger wrote: it is a trust boundary of its own", and asks for a regression test of the point about hiding the address.

It is a decision because it adds a column to the mailbox's database and fields to the answers of the message and conversation routes, and because it puts a stranger's chosen words in the place where a reader looks to see who wrote.

## Findings

- **Arrival.** `rowOf` (`modules/mail/worker/arrival.ts`) keeps `sender`, the address of `From` in lower case, and drops the name. The parser's whole header list is kept as JSON in `raw_headers`. The rules are told the name (`factsOfParsed` in `modules/mail/worker/lib/rule-facts.ts`, `fromName`, cut to 200 characters) and a filter's "from contains" matches it (`modules/mail/shared/rules.ts`). A message the parser refuses has no parsed fields at all (`unparsed`).
- **The list.** `participants` and `names` in `app/components/MessageList.tsx` show the part of each address before `@`. A conversation's line gets `participants`, the addresses of its senders joined by commas (`GROUP_CONCAT(DISTINCT sender)` in `modules/mail/worker/durableObject/conversations.ts`).
- **The open message.** `MessageHeader.tsx` shows `email.sender`, the whole address, as the name of the sender's menu, and "From" in the details as the address alone. A recipient's names are shown beside their addresses since ADR-0024 (`withNames`).
- **The refusals that exist.** `modules/mail/shared/recipient-names.ts` refuses in a recipient's name a control character (`isControl`), a character that changes how a line reads (`changesHowTextReads`: direction marks, embeddings, overrides, isolates, zero-width characters, separators), a character that is not shown (`\p{Cf}`, default ignorables), a space other than U+0020, `=?`, and `@ < > ‹ › " \ , ; :`, each as written and in NFKC form, so `＠` counts as `@`. A comma, a semicolon, a colon and a quote are refused there because that name is written into a header; a sender's name is only shown.
- **Known addresses.** Only a message a person sends teaches the mailbox an address and a name (`learn` in `durableObject/known.ts`; ADR-0012, decision 16; ADR-0024, decision 8). An answer and a forward start with bare addresses (ADR-0024, decision 7). The app's second source of completion, the lists loaded in the browser, offers addresses with `name: null` (`app/hooks/useKnownAddresses.ts`, `app/lib/address-suggestions.ts`).
- **What a name can do.** RFC 5322 makes the name a `phrase` before the address (`name-addr = [display-name] angle-addr`): any words the sender likes. A name such as `billing@yourbank.example` in front of an unrelated address, a name that ends in a right-to-left override so that what follows reads backwards, or one padded with characters that take no room, are the ways a name hides or imitates an address.

## Options

Where the name comes from:

| | Option | For | Against |
|---|---|---|---|
| A | **Kept in a column when the message is filed** | Read once, cleaned once, by the code that already parses; a list reads a column | A new column; mail already stored has none |
| B | Taken from `raw_headers` at each read | Mail already stored gets names | A header value parsed again on every list, in the Worker; the field may hold encoded words that the parser decoded once and would have to decode again |

What happens to a name with a hidden or misleading character:

| | Option | For | Against |
|---|---|---|---|
| C | **The whole name is dropped** | Nothing a sender crafted is shown in part; the address is shown as today | A real name with a stray mark loses its name |
| D | The characters are taken out and the rest shown | More names shown | Taking characters out can make the look-alike the sender wanted: a name with a zero-width space inside a bank's name becomes the bank's name |

A name shaped like an address:

| | Option | For | Against |
|---|---|---|---|
| E | **Not shown: the address alone is shown, as today** | Nothing to read wrongly; no new warning to learn | The reader is not told that the sender tried something |
| F | Shown with a mark that says it looks like an address | The reader sees the attempt | A mark is read past; the misleading text is still on the screen in the place of the name |

## Decision

Options A, C and E. Every decision is proposed.

1. **A received message keeps its sender's name** in a new column, `emails.sender_name`, written once, when the message is filed, from the name of the first address of `From` as the parser gives it. Nothing else writes it: no route, no rule, no tool. A message that was sent, a draft, a message waiting to leave and a message the parser refused have none (`NULL`).
2. **How a name is cleaned**, by one pure function, `senderName`, in `modules/mail/shared/sender-names.ts`:
   - a name of more than 1,000 characters as given is not read at all;
   - runs of spaces, tabs and line breaks become one space, which undoes the folding of a long header line; every other space character becomes U+0020; the result is trimmed;
   - **the whole name is dropped** when any character of it, as written or in NFKC form, is a control character, a character that changes how a line reads, or one that is not shown: the tests `isControl` and `changesHowTextReads` and the class of characters that are not shown, taken from `recipient-names.ts` and shared, not copied;
   - what is left is cut to 120 characters (ADR-0012's limit for a name) and trimmed again; an empty name is no name.
   Commas, semicolons, colons and quotes are kept: `Brandt, Ilse` is a name, and this one is never written into a header.
3. **A name shaped like an address is not kept.** When the name, as written or in NFKC form, holds `@`, `<`, `>`, `‹` or `›`, or holds `=?` (an encoded word the parser left as it was), it is dropped and the message is shown with its address alone, as today. *Question 1* asks whether to mark it instead.
4. **A stored name is asked again when it is read.** The answer carries `sender_name` only when `senderName` gives back the stored text unchanged, so a rule made stricter later applies to mail already stored.
5. **The list shows the name.** A line shows the sender's name where it shows the part of the address before `@` today, and the address where there is no name; the line's accessible name and its tooltip always carry the whole address. A conversation's line gets `sender_names`, a map from each address of `participants`, in lower case, to the name of the newest message from it that has one; `participants` stays as it is. A line of Sent or Drafts names its recipients as today.
6. **The open message shows the name and the address, both, always.** The header shows the name, and the whole address beside it in the quieter colour of the line; where the line is too narrow the address moves under the name and is never cut away or hidden behind a press. The sender's menu is still headed by the address. The details say `From: Ilse Brandt <ilse@northwind.test>`.
7. **Mail already stored falls back to what is shown today**: the part of the address in the list, the address on the open message. Nothing is filled in afterwards. *Question 2* asks whether a later step should fill names from the originals that are kept.
8. **A sender's name never teaches the mailbox anything.** It never reaches `known_addresses` (ADR-0012, decision 16): `learn` reads only what a person sent. An answer and a forward start with bare addresses (ADR-0024, decision 7), so no `recipient_names` is ever made from `sender_name`. The app's second source of completion stays addresses with no name.
9. **A sender's name decides nothing.** Blocking, the senders whose images are shown (ADR-0021), the automatic reply and every other choice go by the address. Filters keep matching the name as the parser gave it, as today (`fromName`); that is not changed here.
10. **The assistant and MCP are not given it** by this record: what a tool answers about a message is built from a list of named fields (ADR-0015, decision 21), and `sender_name` is not added to it.

### Questions for the project lead

1. **A name shaped like an address:** (a) **not shown; the address alone, as today** (recommended); (b) shown, struck through or marked as suspicious, beside the address. *Answered on 2026-11-30: as recommended, (a), not shown.*
2. **Mail already stored:** (a) **left as it is** (recommended: what the issue asks; nothing rewrites stored mail); (b) a later, separate step reads the name from each kept original, through the same `senderName`, and fills the column once. *Answered on 2026-11-30: as recommended, (a), left as it is.*

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B1: inbound mail | A stranger: every character of the name in `From` | `senderName` (decisions 2 and 3); written only at filing (decision 1) | Unit: a name with a line break and `Bcc:`, a right-to-left override, a zero-width space inside a word, a full-width `＠`, `<other@example.test>`, `=?utf-8?q?...?=`, 1,001 characters, and only spaces each gives no name; a folded name gives one space; 121 characters are cut to 120; `Brandt, Ilse` is kept. In the Workers runtime: a delivered message with each of those names stores `NULL` or the cleaned name, and a stored name that the function would now refuse is not in the answer (decision 4). Each fails without its line |
| B2: what the screen shows | A stranger: the text of the name | It is a text node, never markup; the address is always drawn beside it (decision 6) | Browser (`pnpm e2e`): the list shows `Ilse Brandt` with the address in the line's accessible name; the open message shows the name and the address, on a phone width too; a name shaped like an address shows the address alone; a name holding `<b>` and `<img src=x>` shows those characters as text and the proxy records no request |
| ADR-0012: known addresses | A stranger, through the name | Decision 8 | After mail with a name arrives, `known_addresses` has no name; an answer's and a forward's draft have no `recipient_names`; the completion offered from loaded lists shows no name |
| B5: the assistant and MCP | A hostile message, through a model | Decision 10 | The tools' answers about a message have no `sender_name` |

What a name can still do: it is words a stranger chose, shown beside the address. A name like `Billing department` in front of an address that has nothing to do with billing is honest characters and is shown; the address beside it is the reader's protection, which is why decision 6 never hides it.

## Persisted formats, routes and names (rule D12)

- The column `emails.sender_name`, by one migration of the mailbox's database (the next free number at build time; today's last is `22_recipient_names`). Nothing is rewritten.
- The field `sender_name` on a message's answer (`GET …/emails/:id`, each message of `GET …/threads/:threadId`, and a line of `GET …/emails`), and `sender_names` on a conversation's line.
- The module `modules/mail/shared/sender-names.ts` and its function `senderName`.

## What is not decided here

- Filling names for mail already stored (question 2).
- Matching `from:` in search on the name.
- Giving the name to the assistant and MCP.
- A sender's picture or anything else taken from a message to show who wrote it.
- Showing that a name looks like a well-known organisation's: no list of names is kept.

## Consequences

- A line of the list and the head of a message read as people expect; the address stays where it was on the open message.
- `docs/status.md` gains no new gap; section 2 of `podbay-security` adds the name to B1 and B2 when this is built.
- The work comes in the usual order: `senderName` and its unit tests, sharing the tests of `recipient-names.ts`; the migration, arrival and the answers, with tests in the Workers runtime; the app (the list, the header, the details); a browser test; the documents.

## Triggers

Look again when one of these is true:

- A name is found to have hidden or imitated an address on the screen.
- A name is found in `known_addresses` or in a draft's `recipient_names`.
- The platform's authentication statement is shown (issue [#28](https://github.com/cloudhal-dev/podbay/issues/28)): a name beside a message that failed DMARC may deserve less room.

## Sources

- Issue [#50](https://github.com/cloudhal-dev/podbay/issues/50).
- RFC 5322, "Internet Message Format", section 3.4 (`name-addr`, `display-name`), `rfc-editor.org/rfc/rfc5322.txt`.
- The repository at 55dcb3a: `modules/mail/worker/arrival.ts` (`rowOf`), `modules/mail/worker/lib/rule-facts.ts`, `modules/mail/shared/rules.ts` (`FACT_LIMITS`, `factsOf`), `modules/mail/shared/recipient-names.ts`, `modules/mail/worker/durableObject/conversations.ts`, `modules/mail/worker/durableObject/known.ts` (`learn`), `modules/mail/worker/durableObject/migrations.ts`, `app/components/MessageList.tsx`, `app/components/email-panel/MessageHeader.tsx`, `app/hooks/useKnownAddresses.ts`, `app/lib/address-suggestions.ts`.
- [ADR-0012](0012-a-persons-choices-and-known-addresses.md), decisions 14 to 16; [ADR-0015](0015-the-original-message-is-kept.md), decision 21; [ADR-0021](0021-remote-images-shown-for-a-sender.md); [ADR-0024](0024-a-recipients-name-beside-the-address.md), decisions 5, 7 and 8.
