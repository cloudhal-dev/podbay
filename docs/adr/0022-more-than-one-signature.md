# ADR-0022: A mailbox has several signatures, one chosen for new messages and one for answers

- Status: **Accepted**
- Date: 2026-11-29
- Decided by: Halil (@madraka), project lead, on 2026-11-29, as proposed ("Accept all", in the session where these records were written). The lead decided what to build on 2026-11-19 ([#79](https://github.com/cloudhal-dev/podbay/issues/79), comment 7017856774); this record proposes how, and what that decision left open.
- Proposed by: the coding agent, for issue [#79](https://github.com/cloudhal-dev/podbay/issues/79)
- Sources: read on 2026-11-29 on `main` at 32b968b and listed at the end. One platform fact is relied on, and it is in the [ledger](../cloudflare/ledger.json). Nothing of this record is built.

## Context

A mailbox has one signature. In the mail people know from Gmail and Google Workspace a person keeps several, chooses one for new messages and one for answers and forwards, and changes it in the message being written.

The project lead decided two things on 2026-11-19, asked in these words and answered "accepted":

1. "**Yes, more than one signature.**"
2. "**A default can be chosen separately for a new message and for an answer.**"

Left open, in the lead's words: "how many, how a signature is chosen while writing, and what happens to the one signature a mailbox has today. If the stored form of a signature changes it needs its record first." The issue also asks "whether signatures stay the mailbox's, become a person's, or both", and that "a message already written keeps the signature it has".

The stored form changes, so it is a decision (rule D12).

## Findings

- **Where it is.** The signature is a key of the mailbox's settings: `mailboxes.settings` in the accounts database, one JSON text with a `rev`. Its shape is `signature: { enabled, text, html? }`; a new mailbox gets `{ enabled: false, text: "" }` (`modules/mail/worker/routes/mailboxes.ts`).
- **Who changes it.** `PUT /api/v1/mailboxes/:mailboxId` with `mailbox.manage`, marked `sensitive` in the route table. A save names the `rev` it was made on and is refused with 409 `STALE` when another came first (#32). The whole settings are at most 16 KiB (`MAX_SETTINGS_BYTES`). The Worker checks nothing else in them: any record of keys is accepted (the finding of ADR-0012 stands).
- **Where it goes.** When `enabled`, the app puts it into a new message, a reply, a reply to all and a forward, above the quoted text (`buildInitialComposeFields` in `app/hooks/useComposeForm.ts`). The issue says "it is added to new messages only"; the code at 32b968b adds it to answers and forwards too. The HTML form is cleaned with DOMPurify when it is put in; the text form is escaped (`getSignatureBlock` in `app/lib/utils.ts`).
- **What it becomes.** Part of the body of the message, which the send routes check as any body (size, sender). Nothing marks where it starts or ends.
- **The platform.** A text or a row in D1 is at most 2,000,000 bytes (`limit.d1.row_size`).

## Options

Whose signatures are:

| | Option | For | Against |
|---|---|---|---|
| A | **The mailbox's**, as today, as a list | One place, the one there is; a shared mailbox (`support@`) signs with one voice; who changes it is decided already | A member of a shared mailbox cannot keep "— Ayşe" of their own |
| B | A person's own, across mailboxes | Follows the person | A signature names the address and the role, which differ by mailbox; the accounts database would gain free text for each person |
| C | A person's own for each mailbox | Exact | A list for each person in each mailbox, cleaned when a membership ends; the largest change, for the shared case alone |
| D | Both A and C | Complete | Two stores and a rule for which wins |

How the stored form changes:

| | Option | For | Against |
|---|---|---|---|
| E | A D1 migration rewrites every mailbox's settings | One form at once | A migration that edits JSON in rows is not additive (D3), and a failed one leaves mixed rows anyway |
| F | **The Worker reads both forms and writes only the new one** | No migration; an old mailbox reads the same until it is saved | The old form is read for as long as a mailbox is not saved |

## Decision

Options A and F. Decisions 1 and 2 are the lead's; the rest is proposed.

1. **Decided:** a mailbox has more than one signature.
2. **Decided:** a default is chosen separately for a new message and for an answer.
3. **Proposed: signatures stay the mailbox's.** They are kept in its settings and changed by those who manage it, as today. Everyone who may write in the mailbox chooses among them while writing. A person's own signatures (options C and D) are not taken up here.
4. **Proposed: how many and how large.** At most 10 signatures; a name of at most 60 characters; a body of at most 4,000 characters of HTML. The settings limit goes from 16 KiB to 64 KiB, so that ten full signatures and the other settings fit; that is far below what a D1 row holds.
5. **Proposed: the stored form.** Two keys of the settings:
   - `signatures`: a list of `{ id, name, html }`. `id` is made by the Worker when a signature is added (a random string of 16 characters); `name` may be empty, and the app then shows its own word for "Signature".
   - `signatureFor`: `{ new, answer }`, each the `id` of a signature or `null` for none. An answer is a reply, a reply to all and a forward.
   These two keys get a schema the Worker checks on every save: a key, a field or a size it does not know is refused whole with 400 and nothing is changed, and a default that names no signature in the list is refused. It is the first part of a mailbox's settings to get a schema (rule D2); the rest stays as it is.
6. **Proposed: the one signature of today.** The Worker reads a stored `signature` without `signatures` as one signature with an empty name and its HTML (the text form escaped, as the app does today), and `signatureFor` naming it for both new messages and answers when `enabled` was true, and `null` for both when it was false. That is what the app does with it today. The first save writes the new form and drops `signature`. No D1 migration.
7. **Proposed: choosing while writing.** The writing window's bar gets a "Signature" menu: the names of the mailbox's signatures and "None". A new message starts with `signatureFor.new`; a reply, a reply to all and a forward start with `signatureFor.answer`, put above the quoted text as today.
8. **Proposed: a signature is one block of the body.** The app puts it in as one element marked `data-signature` (an attribute without a value). Choosing another replaces that block whole, "None" removes it, choosing one where there is none adds it where a new message's or an answer's would be. Only the first such block outside the quoted text is the signature; a block in quoted text is the other person's mail and is never touched. The mark stays in the draft and in what is sent; it carries nothing of the person or the mailbox.
9. **Proposed: a message already written keeps its signature.** Changing a signature or a default in the settings never changes a message being written, a draft or a waiting message. A draft opened again keeps what it has.
10. **Proposed: cleaning stays where it is.** A signature's HTML is cleaned by DOMPurify when the app puts it into a message, as today, so a manager's HTML cannot run in another member's page; once in the message it is the body, and the send routes check it as any body.
11. **Proposed: nothing for the assistant and MCP.** Their drafts get no signature; they read none.

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B4: per-mailbox authorisation | A member: the settings they save | The route, its right and `rev`, as today; the schema of decision 5 | In the Workers runtime: a save with 11 signatures, a body over 4,000 characters, an unknown field, or a default naming no signature is refused with 400 and changes nothing; an old copy is refused with 409; a reader and a sender get 403 and a non-member 404, as today; a stored `signature` reads in the new form (decision 6) and the next save drops it |
| What a manager's HTML can do in another member's page | A manager: the HTML of a signature | DOMPurify when it is put in (decision 10) | Unit: a signature with a script, an event handler and a `javascript:` link is put into a body without them; replacing a signature leaves the quoted text and the rest of the body unchanged, and never touches a `data-signature` block inside quoted text |

No boundary of `podbay-security` section 2 moves: the right to change the settings is the one there is, and what leaves is checked as before.

## Persisted formats, routes and names (rule D12)

- The settings keys `signatures` (`id`, `name`, `html`) and `signatureFor` (`new`, `answer`); the old key `signature` read and no longer written.
- The attribute `data-signature` in a message's body, in drafts and in sent mail.
- The settings limit of 64 KiB.
- No new route and no migration.

## What is not decided here

- A person's own signatures (options C and D).
- Pictures in a signature, beyond what its HTML can say today (#99 is about pictures in a message being written).
- A signature the assistant's drafts would carry.
- A schema for the rest of a mailbox's settings.

## Consequences

- The "Signature" tab of the settings becomes a list with a name and a body for each, and two choices under it.
- The writing window gets one menu.
- The work comes in the usual order: the schema and the reading of the old form, with their tests in the Workers runtime; the pure function that puts in, replaces and removes a block, with its unit tests; the app; a browser test (a new message and an answer start with their defaults, the menu changes and removes it, a draft opened again keeps its own); [status](../status.md).

## Triggers

Look again when one of these is true:

- Members of a shared mailbox ask for a signature of their own.
- A mailbox reaches ten signatures in ordinary use.
- The rest of the settings get their schema.

## Sources

- Issue [#79](https://github.com/cloudhal-dev/podbay/issues/79) and the lead's comment of 2026-11-19.
- The ledger: `limit.d1.row_size`.
- The repository at 32b968b: `modules/mail/worker/routes/mailboxes.ts`, `modules/mail/shared/mailbox-settings.ts`, `app/types/index.ts`, `app/hooks/useComposeForm.ts`, `app/lib/utils.ts`, `app/components/settings/SignatureSettings.tsx`, `workers/auth/route-table.ts`.
- [ADR-0012](0012-a-persons-choices-and-known-addresses.md), "What the code has today" and "What is not decided here".
