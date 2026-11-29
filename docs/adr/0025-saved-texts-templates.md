# ADR-0025: A person keeps saved texts, templates, and puts one into a message

- Status: **Accepted**
- Date: 2026-11-29
- Decided by: Halil (@madraka), project lead, on 2026-11-29, as proposed ("Accept all", in the session where these records were written). The lead decided what to build on 2026-11-19 ([#78](https://github.com/cloudhal-dev/podbay/issues/78), comment 7021146322); this record proposes how.
- Proposed by: the coding agent, for issue [#78](https://github.com/cloudhal-dev/podbay/issues/78)
- Sources: read on 2026-11-29 on `main` at 32b968b and listed at the end. One platform fact is relied on, and it is in the [ledger](../cloudflare/ledger.json). Nothing of this record is built.

## Context

A person who writes the same answer often has nowhere to keep it. In the mail people know from Gmail and Google Workspace a text is saved once as a template and put into a message from the writing window's menu.

The project lead decided four things on 2026-11-19, asked in these words and answered "accepted":

1. "**Yes, templates.**"
2. "**A template is the person's own**, not the mailbox's."
3. "**It carries no file.**"
4. "**It is put into a message from the writing window's menu.**"

Left open, in the lead's words: "where it is stored (with the person's choices, ADR-0012, is the natural place), how many there may be and how large, and renaming and deleting. A new stored form needs its record first." The issue adds that "a template is the person's own words and goes through the same checks as anything they send".

It is a decision because it adds a stored form, a table, routes and a migration.

## Findings

- **A person's choices** are one row of `user_choices` in the accounts database: `user_id` (refers to `user`, `on delete cascade`), `choices` (JSON), `rev`, `updated_at` (`migrations/0007_user_choices.sql`). Every value of a choice is from a closed list; "No choice is free text" (ADR-0012, decision 2). `PUT /api/v1/me/choices` takes at most 4 KiB (`MAX_CHOICES_BYTES`).
- **"The signed-in person themself"** is the right `session` and a handler that takes the person from the session only; no person id is in a path (`/api/v1/me`, `/api/v1/me/choices`, `/api/v1/keys`). A program's key reaches `/mcp` only and no route under `/api/v1`.
- **The accounts database holds no mail**: "Mail content is not here" (`migrations/0002_index.sql`); the audit table holds "never an address of a correspondent". The choices' table says "Nothing here is mail".
- **What a person writes** in the writing window is HTML from the editor. A signature is cleaned with DOMPurify when it is put into a message (`getSignatureBlock`). A message's files are a draft's own rows and objects (ADR-0011), not part of its body; a picture embedded in a message being written is #99.
- **The platform.** A text or a row in D1 is at most 2,000,000 bytes (`limit.d1.row_size`).

## Options

| | Option | For | Against |
|---|---|---|---|
| A | Inside the choices document | One row, one route, the place the lead named as natural | The document holds closed values only and takes 4 KiB; templates are free text and can be long. Every change of a choice would carry them |
| B | **A table of its own in the accounts database, beside `user_choices`**, one row for each template | The person's own, across mailboxes, gone with the account, by the same rule as the choices; a template changes without touching the rest | A first table of a person's free text in the accounts database |
| C | In each mailbox's database, by person | Close to the mail | Not the person's own across mailboxes, which the lead decided; the mailbox would keep a person's text after their membership ends |
| D | In the browser only | Nothing on the server | Lost with the browser; not on a second device |

## Decision

Option B. Decisions 1 to 4 are the lead's; the rest is proposed.

1. **Decided:** templates.
2. **Decided:** a template is the person's own, not the mailbox's.
3. **Decided:** it carries no file.
4. **Decided:** it is put into a message from the writing window's menu.
5. **Proposed: stored beside the choices, in a table of its own**, `user_templates` in the accounts database: `id` (primary key, made by the Worker), `user_id` (refers to `user`, `on delete cascade`), `name`, `html`, `created_at`, `updated_at`. It is Podbay's own table; the generated Better Auth migration is not touched. It is a person's own words, and it is said plainly that this is the first free text of a person in the accounts database: it is not mail anyone sent them, and the rule that the audit log holds no correspondent's address is untouched.
6. **Proposed: how many and how large.** At most 50 templates for a person; a name of 1 to 100 characters, unique for that person without regard to case; a body of at most 20,000 characters of HTML. A request is at most 32 KiB. The 51st is refused with 409 and the code `TOO_MANY_TEMPLATES`.
7. **Proposed: routes**, each with the right `session`, the person taken from the session and from nowhere else:
   - `GET /api/v1/me/templates`: the person's templates, `id`, `name` and `updated_at`, by name.
   - `GET /api/v1/me/templates/:templateId`: one, with its body.
   - `POST /api/v1/me/templates`: `{ name, html }`.
   - `PUT /api/v1/me/templates/:templateId`: `{ name?, html? }`, to rename or to replace the text.
   - `DELETE /api/v1/me/templates/:templateId`.
   A template id that is not the person's is 404, exactly as one that does not exist. No fresh proof and no audit row: nothing here gives or takes access.
8. **Proposed: it carries no file, and no picture.** When a template is saved the app takes out the message's files (they are never part of the body), its signature block (ADR-0022, if accepted) and every picture whose address is `data:` or `cid:`. The Worker checks the type and the sizes; it does not parse the HTML.
9. **Proposed: the same checks as anything sent.** When a template is put into a message the app cleans it with DOMPurify, as it cleans a signature, and puts it at the cursor. From then on it is the message's text: saved with the draft and checked by the send routes like anything written.
10. **Proposed: the menu.** The writing window's menu gets "Templates": the person's templates by name to put in; "Save as template", which asks a name in the app's own dialog; and "Replace a template" with what is written. The subject is not part of a template.
11. **Proposed: renaming and deleting** in a "Templates" tab of the settings: each by name, with rename and delete, delete after the app's own question.
12. **Proposed: nobody else reads them.** There is no route by which an owner or an administrator reaches another person's templates; the list of people does not carry them; no tool of the assistant or of MCP reads, writes or puts one in. Another tab or device sees a change when it next loads the list.
13. **Proposed: recovery leaves them; removing the account removes them**, by the foreign key, as with the choices.

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B3, B4: a person's own data | Another signed-in person, an owner or administrator included: their own requests and any template id they can guess | No person id in a path; every query names the session's person (decision 7, 12) | In the Workers runtime: each instance role reads and changes only its own templates; another person's id is 404 on `GET`, `PUT` and `DELETE` and changes nothing; a request from another origin is refused; the 51st template, a name used twice, an over-long name or body, and a body over 32 KiB are refused and change nothing; a program's key reaches none of the routes; deleting the account's row removes its templates |
| What a template's HTML can do | The person themself: their own HTML, put back into their own page | DOMPurify when it is put in (decision 9) | Unit: a body with a script, an event handler, a `javascript:` link and a `data:` picture is put in without them |

No boundary of `podbay-security` section 2 moves: a template is the person's own words in their own session, and what leaves is checked as before.

## Persisted formats, routes and names (rule D12)

- The table `user_templates` with `id`, `user_id`, `name`, `html`, `created_at`, `updated_at`, by one D1 migration with the next free number at build time (today's last is `0010_manager_changes_seen.sql`; other proposed records may take numbers first).
- The five routes of decision 7 and their bodies; the code `TOO_MANY_TEMPLATES`.

## What is not decided here

- Templates a mailbox shares among its members.
- A subject, recipients or files in a template.
- Fields to fill in a template (a name, a date).
- Exporting and importing templates.

## Consequences

- The writing window's menu gets one entry and the settings one tab.
- The work comes in the usual order: the migration and the routes, with their tests in the Workers runtime; the app; one browser test (save what is written as a template, put it into a new message, rename it, delete it); [status](../status.md).

## Triggers

Look again when one of these is true:

- Members of a shared mailbox ask for templates they share.
- A person reaches 50 templates in ordinary use.
- A template is wanted that carries a file.

## Sources

- Issue [#78](https://github.com/cloudhal-dev/podbay/issues/78) and the lead's comment of 2026-11-19.
- The ledger: `limit.d1.row_size`.
- The repository at 32b968b: `migrations/0002_index.sql`, `migrations/0007_user_choices.sql`, `packages/contract/choices.ts` (`MAX_CHOICES_BYTES`), `workers/auth/route-table.ts`, `app/lib/utils.ts` (`getSignatureBlock`), `app/hooks/useComposeForm.ts`.
- [ADR-0011](0011-drafts-keep-their-files.md); [ADR-0012](0012-a-persons-choices-and-known-addresses.md), decisions 1 to 12.
