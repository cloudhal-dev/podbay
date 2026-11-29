# ADR-0024: A recipient's name travels beside the address and never decides where a message goes

- Status: **Accepted**
- Date: 2026-11-29
- Decided by: Halil (@madraka), project lead, on 2026-11-29, as proposed ("Accept all", in the session where these records were written). The lead decided what to build on 2026-11-19 ([#41](https://github.com/cloudhal-dev/podbay/issues/41), comment 7021148519); this record proposes how.
- Proposed by: the coding agent, for issue [#41](https://github.com/cloudhal-dev/podbay/issues/41)
- Takes up: [ADR-0012](0012-a-persons-choices-and-known-addresses.md), decision 16, which left it to the lead whether the sending routes carry a recipient's name.
- Sources: read on 2026-11-29 on `main` at 32b968b and listed at the end. One platform fact is relied on and is in the [ledger](../cloudflare/ledger.json); one is marked as needing verification. Nothing of this record is built.

## Context

The sending bodies carry bare addresses, so a known address has no name, and a chip shows an address alone. The completion already matches a name and shows it when a row has one; no row has one.

The project lead decided two things on 2026-11-19, asked in these words and answered "accepted":

1. "**Yes**: a name a person types for a recipient is kept with the address and shown in chips and in completion."
2. "**A name never changes where a message goes.**"

The comment calls this "the record the issue asks for (the sending contract carries a name, ADR-0012 decision 16)". Left for this record: the shape a name takes in the requests, which names are taken, where a name is kept with a message, how a name enters, and what leaves.

It is a decision because it changes the sending contract (three routes other programs call), the body of a draft, a column of the mailbox's database and what the known addresses hold.

## Findings

- **The requests.** The three send routes take `to`, `cc` and `bcc` as one address or a list of addresses; only `from` may be `{ email, name }` (`SendEmailRequestSchema`). A draft takes `to`, `cc` and `bcc` as text, a list joined by commas, and stores them in lower case (`modules/mail/worker/routes/drafts.ts`).
- **The row.** `emails.recipient`, `cc` and `bcc` are text, addresses joined by commas. When a message leaves, `fromStored` splits them again and hands the service the bare addresses (`modules/mail/worker/lib/outgoing-message.ts`). A message waits in the mailbox before it leaves (ADR-0016), so what leaves is read from the row, not from the request.
- **The checks.** The recipients are counted (at most 50) and the sender checked from these fields alone (`modules/mail/shared/sending-limits.ts`, `validateSender`).
- **Known addresses.** `known_addresses` has `name` and `name_key`; `learn` writes `NULL` and keeps a name a row has. ADR-0012, decision 16: the name is "the one the outgoing message gave its recipient, never one taken from received mail by the Worker", and a suggestion "always shows the whole address".
- **The platform.** The service takes an address as "a string or `{ email, name }`" for `to`, `cc` and `bcc` (`runtime.send_email.message`). **How the service writes a name into the header** (quoting, and the encoding of a name that is not ASCII) is not in the ledger and **needs verification**.

## Options

How a name travels in a request:

| | Option | For | Against |
|---|---|---|---|
| A | Each recipient may be `{ email, name }`, as `from` | The service's own shape | Every reader of `to`, `cc` and `bcc` (the count, the store, the sender check, the known addresses) must take the address out of an object; one that does not is where a name could change where a message goes |
| B | **`to`, `cc` and `bcc` stay addresses; a separate map `recipient_names` from an address to its name** | Where a message goes is read from fields that hold addresses only, as today; the name cannot reach them. A map with an address that is not a recipient is refused | Two fields to keep in step |

How a name enters:

| | Option | For | Against |
|---|---|---|---|
| C | **Only a name a person typed, or one they chose from the completion** | What the lead decided; a stranger cannot name a known address | An answer's chip shows the address alone until a name is typed |
| D | Also the name in `From` of the message being answered | Fuller at once | The stranger chooses it, and it would then be kept and offered to every member (ADR-0012's security section foresaw this) |

## Decision

Options B and C. Decisions 1 and 2 are the lead's; the rest is proposed.

1. **Decided:** a name a person types for a recipient is kept with the address and shown in chips and in completion.
2. **Decided:** a name never changes where a message goes.
3. **Proposed: `to`, `cc` and `bcc` stay what they are.** They hold addresses only, in every request and in the row, and every count, check and recipient list is read from them as today.
4. **Proposed: names travel in `recipient_names`**, an object from an address in lower case to a name, optional, in the bodies of the three send routes and of a draft's save. Each address in it must be one of the message's recipients; a map with any other address, or with more than 50 entries, is refused whole with 400.
5. **Proposed: which names are taken.** A name is trimmed and is 1 to 120 characters (ADR-0012's limit). It is refused, with 400 and the code `RECIPIENT_NAME`, when it holds a control character (line breaks and tabs included), a character that changes the direction of text or takes no room (the set the original's view marks, `app/lib/original-text.ts`), or any of `@ < > " \`, so that no name can hold or look like an address. A comma and a semicolon are refused as well until the ledger records how the service writes a name into the header; then they are taken if it quotes them.
6. **Proposed: the row keeps the names.** One migration of the mailbox's database adds `emails.recipient_names` (JSON text, the map of decision 4, `NULL` when there is none). The draft save and the send routes write it; `fromStored` reads it and hands the service `{ email, name }` for an address that has a name and the address alone otherwise. Nothing else reads it to decide anything.
7. **Proposed: how a name enters.** A person types it in a chip ("Name <address>", or by changing the name of a chip), or chooses a completion that has one. An answer and a forward start with bare addresses, as today: the app takes no name from a received message.
8. **Proposed: what is learned.** When a message leaves, `learn` keeps for each address the name the message gave it; an address sent without a name keeps the name it had. The newest name given wins. Nothing on the way of incoming mail names a known address, as nothing there writes to the table today.
9. **Proposed: what is shown.** A chip shows the name and the whole address; a suggestion shows both, as ADR-0012 asks. A sent message's header shows the names it was given.
10. **Proposed: forgetting.** Forgetting an address (ADR-0012, decision 20) forgets its name. A name cannot be cleared without forgetting the address; that is enough until people ask for it.
11. **Proposed: the assistant and MCP give no names.** Their draft tools keep bare addresses and do not take `recipient_names`: a model reading a stranger's message must not be able to name a known address.

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B6: the outbound sender | A member who sends, or a program with a session: the names and the map | Recipients come from `to`, `cc` and `bcc` only (decision 3); the map must name recipients (decision 4); the name rules (decision 5) | In the Workers runtime, with the send binding of the tests: a name holding `<other@example.test>`, a line break followed by `Bcc:`, an address, or a direction mark is refused and nothing is stored; a map naming a non-recipient is refused; with valid names the binding is handed exactly the addresses of `to`, `cc` and `bcc` and each name beside its own address; the count of 50 is unchanged by names. Each fails without its control |
| B1: inbound mail | A stranger: the name in `From`, Reply-To and Cc | Nothing on the inbound path writes to `known_addresses`; an answer carries no name taken from the message (decision 7) | The test of ADR-0012 extended: after mail arrives with crafted names, no known address has a name; an answer's draft has no `recipient_names` |
| B5: the assistant and MCP | A hostile message, through a model | No tool takes a name (decision 11) | The tools' schemas have no `recipient_names`; a tool call with one is refused |
| B4: per-mailbox authorisation | A member | The routes and rights of today | Unchanged |

What a name can still do: it is text the person chose, shown to the recipient beside the address. The recipient's program decides how it shows them.

## Persisted formats, routes and names (rule D12)

- The field `recipient_names` in the bodies of `POST …/emails`, `…/emails/:id/reply`, `…/emails/:id/forward` and of a draft's save.
- The column `emails.recipient_names` (one migration of the mailbox's database, the next free number at build time; today's last is `21_deeds_stepped`).
- `known_addresses.name` and `name_key` are written for the first time; their columns exist.
- The code `RECIPIENT_NAME`.

## What is not decided here

- Clearing a name without forgetting its address.
- Names for the assistant's and MCP's drafts.
- An address book (phase B).
- Taking a comma and a semicolon in a name (decision 5), which waits for the ledger.

## Consequences

- `docs/status.md`, the line "A recipient has no name", closes when this is built.
- The fact of decision 5 is read from the platform's current documentation and recorded in the ledger before the build.
- The work comes in the usual order: the schema and the name rules with unit tests; the migration, the routes and `fromStored`, with tests in the Workers runtime against the send binding of the tests; `learn`; the app (chips and completion); a browser test; the documents.

## Triggers

Look again when one of these is true:

- The ledger records how the service writes a name: decision 5's comma and semicolon.
- A name is found to have changed where a message went, or to have reached a known address from received mail.
- The address book of phase B is taken up.

## Sources

- Issue [#41](https://github.com/cloudhal-dev/podbay/issues/41) and the lead's comment of 2026-11-19.
- The ledger: `runtime.send_email.message`, `limit.email.outbound_size` (50 recipients).
- The repository at 32b968b: `modules/mail/worker/lib/schemas.ts` (`SendEmailRequestSchema`), `modules/mail/worker/routes/drafts.ts`, `modules/mail/worker/lib/outgoing-message.ts` (`fromStored`), `modules/mail/worker/durableObject/known.ts` (`learn`), `modules/mail/worker/durableObject/migrations.ts`, `modules/mail/shared/sending-limits.ts`, `app/lib/original-text.ts`.
- [ADR-0012](0012-a-persons-choices-and-known-addresses.md), decisions 14 to 20 and its security section; [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md).
