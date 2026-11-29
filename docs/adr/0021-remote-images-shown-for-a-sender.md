# ADR-0021: Remote images can be shown always for a sender, and the mailbox keeps the answer

- Status: **Accepted**
- Date: 2026-11-29
- Decided by: Halil (@madraka), project lead, on 2026-11-29, as proposed ("Accept all", in the session where these records were written). The lead decided what to build on 2026-11-19 ([#80](https://github.com/cloudhal-dev/podbay/issues/80), comment 7017856008); this record proposes how, and what that decision left open.
- Proposed by: the coding agent, for issue [#80](https://github.com/cloudhal-dev/podbay/issues/80)
- Sources: read on 2026-11-29 on `main` at 32b968b and listed at the end. The two facts about the platform are entries of the [ledger](../cloudflare/ledger.json); nothing else about Cloudflare is relied on. Nothing of this record is built.

## Context

Remote images stay out of a message until the reader presses "Show images", and that answer holds for that one message in that one tab. In the mail people know from Gmail and Google Workspace a reader can say once that images from a sender are always shown, and take it back in the settings.

The project lead decided two things on 2026-11-19, asked in these words and answered "accepted":

1. "**Yes**: beside showing the pictures of one message, the reader can choose to always show them for this sender."
2. "**The answer is kept for the mailbox**, not for the browser."

Left open, in the lead's words: "what 'this sender' is (the address the message says it is from can be written by anyone; what the platform recorded about authentication is not shown yet, #28), where the list is seen and taken back, and whether everyone of a shared mailbox shares the answer." The issue adds that the answer goes "by the same sender facts the block list uses", that a sender who was not named sees no change, and that mail in Spam never shows remote images.

It is a decision because it adds a persisted list to the mailbox, routes, a field on the answer for a message, and it moves boundary B2: what a stranger's message makes the reader's browser contact.

## Findings

### What the code does today

- `EmailIframe` keeps `allowedFor`, the one body the reader allowed. `sanitizeMailHtml` takes every remote address out and counts it unless `allowRemote` is true; the frame's own policy has `img-src data:` and, when allowed, `img-src data: https:` (`app/lib/mail-html.ts`). Plain `http:` never loads.
- The row of a received message keeps `sender`, the address of its `From` field in lower case, or the envelope sender when the message could not be read (`modules/mail/worker/arrival.ts`, `originals.ts`). The rules are given the same address (`factsOfParsed`, `from`).
- A blocked sender is a row of `rules` with the kind `block` and the address, or `@domain`, in `sender`; a unique index holds `(kind, sender)` once. Up to 500 in a mailbox. Seeing them needs `mailbox.read`, changing them `mailbox.manage` (ADR-0008, decision 7).
- What the platform said about authentication is stored and said to nobody while `AUTHENTICATION_SHOWN` is false (`modules/mail/shared/original.ts`), until the live check of ADR-0015, decision 19.

### The platform (from the ledger)

- `runtime.email.unauthenticated_rejected`: mail that fails both SPF and DKIM does not reach the handler, and "Incoming emails are rejected if they fail authentication according to that domain's DMARC policy."
- `runtime.email.authentication_results.forged`: whether a forged field is ever the one Podbay keeps is **not verified**.

So a `From` address at a domain that publishes a strict DMARC policy cannot be forged into the inbox; one at a domain without such a policy can be, by anyone whose own envelope passes SPF or DKIM.

### What a remote image tells its host

When the browser loads it: that the message was opened and when, the reader's network address, and the browser it was opened in. That is what "Show images" gives today, for one message.

## Options

What "this sender" is:

| | Option | For | Against |
|---|---|---|---|
| A | **The `From` address as the row keeps it**, the same the block list matches | One fact for blocking and for images; what the reader sees on the message; readable today | Anyone can write it at a domain without a strict DMARC policy |
| B | The envelope sender | Also checked by SPF | Lists and many senders use a new bounce address for each message, so the answer would not stick; the reader never sees it; it is forgeable too |
| C | `From` and the platform's statement that it passed DMARC | Forging is no longer enough | The statement is said to nobody until the live check of ADR-0015, decision 19; building on it now builds on an unverified fact |
| D | A domain (`@example.com`) | One answer for a whole company | Everyone at a large provider would be one sender |

Whose the answer is in a shared mailbox (the lead decided it is the mailbox's, not the browser's):

| | Option | For | Against |
|---|---|---|---|
| E | **The mailbox's, for every member** | What "kept for the mailbox" says; one list to see and take back | One member's answer changes what every member's browser contacts |
| F | Each member's own, kept in the mailbox | Nobody decides for another | The mailbox must keep a list per person and clean it when a membership ends; not what was decided |

## Decision

Options A and E. Decisions 1 and 2 are the lead's; the rest is proposed.

1. **Decided:** beside "Show images" a reader can choose "Always show images from this sender".
2. **Decided:** the answer is kept for the mailbox, not for the browser.
3. **Proposed: "this sender" is one whole address, the one the row of the message keeps as its sender**: the `From` address in lower case, which the block list matches. Not a domain, not a name, not the envelope sender. A message whose sender could not be read has the envelope sender there; such a message is shown as text and loads nothing anyway.
4. **Proposed: what forging costs is said and accepted.** A stranger who writes a listed address into `From`, at a domain without a strict DMARC policy, learns what "Show images" tells: that the message was opened, when, and from which network. They can already learn it from any reader who presses "Show images". When the platform's statement may be shown (ADR-0015, decision 19), decision 3 is narrowed to "and the platform's statement says the message passed DMARC", by an amendment of this record (see Triggers).
5. **Proposed: never in Spam.** A message in Spam shows no remote image whatever the list says. A message a person moves out of Spam is judged where it is then. Mail from a blocked sender is filed in Spam, so a sender who is both blocked and listed shows nothing.
6. **Proposed: the mailbox decides, not the app.** One pure function in `modules/mail/shared/`, `imagesShownFor(list, sender, place)`, says whether a message's remote images are shown. The answer for a message (`GET …/emails/:id` and each message of `GET …/threads/:threadId`) carries `remote_images: "sender"` when it is, and nothing when it is not. The app starts the frame with remote content allowed only when the field says so; everything after that is the renderer and the frame's policy as they stand.
7. **Proposed: everyone in the mailbox shares the answer.** On a message whose images are shown this way, the bar says "Images from this sender are always shown" and, for someone who may change it, offers "Stop showing them".
8. **Proposed: rights as for blocked senders.** Seeing the list needs `mailbox.read`. Adding and removing an address need `mailbox.manage`: in a shared mailbox it changes what every member's browser contacts. A member without it keeps "Show images" for one message. Adding and removing are written to the audit log by the mailbox, never by the address (the audit table holds "never an address of a correspondent").
9. **Proposed: where it is seen and taken back.** The settings tab "Filters and blocked senders" gets a third list, "Images always shown", each address with Remove; and the bar on a message, decision 7.
10. **Proposed: stored as rows of `rules`** with the kind `images` and the address in `sender`, under the unique index that exists. No migration. At most 500, as blocked senders.
11. **Proposed: routes.** `GET …/image-senders` (`mailbox.read`), `POST …/image-senders` and `DELETE …/image-senders` with `{ sender }` (`mailbox.manage`), each in `workers/auth/route-table.ts`. The address is checked as one whole address (`isAddress`); a domain is refused.
12. **Proposed: nothing else moves.** The page's content policy, the frame's, the renderer and the movers it takes out are unchanged; `http:` still never loads. No tool of the assistant or of MCP reads or changes the list.

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B2: what a message makes the browser contact | A stranger: the `From` address, and every remote address in the body | Only an exact listed address outside Spam (decisions 3, 5, 6); the frame's policy as today | Unit: `imagesShownFor` is false in Spam, for a domain-only match, for a name equal to a listed address, for another address at the same domain; true for the same address in another case. Browser (`pnpm e2e`): a listed sender's message in the Inbox loads its remote image and the proxy records that host and no other; the same message moved to Spam records no request; an unlisted sender's message records none until "Show images". Each test fails without its line |
| B4: per-mailbox authorisation | A signed-in person: the mailbox in the path, the address in the body | The route table and `authorize` | 404 to a non-member and to a manager without a membership on all three routes; 403 to a reader and a sender on `POST` and `DELETE`; the 501st address is refused; an address listed in one mailbox shows nothing in another |
| B1: the sender's claim | A stranger: `From` | It is read only as the row already keeps it; it decides only whether images load | A message whose `From` is forged to a listed address is shown with images: the test states the accepted cost of decision 4 so that it is seen to change when decision 3 is narrowed |

## Persisted formats, routes and names (rule D12)

- The kind value `images` in the mailbox's `rules` table. No migration.
- The routes `GET`, `POST` and `DELETE …/image-senders`, and the body `{ sender }`.
- The field `remote_images` (`"sender"`) on a message's answer.
- An audit action for adding and for removing, by mailbox only.

## What is not decided here

- Narrowing "this sender" by the platform's authentication statement (decision 4); it waits for the live check of ADR-0015, decision 19, and #28.
- A list of a person's own in a shared mailbox (option F).
- Domains on the list.
- Fetching remote images through the Worker so that their hosts learn nothing (rule S12 would apply).

## Consequences

- The message bar gets a second button and the settings a third list.
- A sender put on the list learns, from each message opened after, what "Show images" told them once. The settings list says so in one line.
- The work comes in the usual order: the pure function and its tests; the routes and the field, with their tests in the Workers runtime; the app; the browser tests; [status](../status.md) and section 2 of `podbay-security` (B2).

## Triggers

Look again when one of these is true:

- The platform's authentication statement may be shown (ADR-0015, decision 19): narrow decision 3.
- A listed address is found to have been forged to track a reader.
- Members of a shared mailbox ask for an answer of their own.

## Sources

- Issue [#80](https://github.com/cloudhal-dev/podbay/issues/80) and the lead's comment of 2026-11-19.
- The ledger: `runtime.email.unauthenticated_rejected`, `runtime.email.authentication_results`, `runtime.email.authentication_results.forged`.
- The repository at 32b968b: `app/components/EmailIframe.tsx`, `app/lib/mail-html.ts`, `modules/mail/worker/arrival.ts`, `modules/mail/worker/durableObject/originals.ts`, `modules/mail/worker/lib/rule-facts.ts`, `modules/mail/shared/rules.ts` (`isBlocked`, `blockedSenderOf`), `modules/mail/worker/durableObject/migrations.ts` (`18_rules`), `modules/mail/shared/original.ts` (`AUTHENTICATION_SHOWN`), `workers/auth/route-table.ts`, `migrations/0002_index.sql`.
- [ADR-0008](0008-rules-for-incoming-mail.md), decision 7; [ADR-0015](0015-the-original-message-is-kept.md), decision 19.
