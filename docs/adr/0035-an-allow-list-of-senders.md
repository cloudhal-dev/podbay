# ADR-0035: A trusted sender is an address whose mail the platform proved, and it overrides only Podbay's own judgement

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#54](https://github.com/cloudhal-dev/podbay/issues/54)
- Takes up: [ADR-0008](0008-rules-for-incoming-mail.md), decision 4, which left the allow list undecided because it "has nothing to override until Podbay scores spam itself".
- Rests on: the platform's statement about SPF, DKIM and DMARC ([ADR-0015](0015-the-original-message-is-kept.md), decisions 18 and 19), which is kept and shown to nobody today, and the hand check that issue [#28](https://github.com/cloudhal-dev/podbay/issues/28) asks for, which has not been made. Decision 5 says what must be true before any of this is built.
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. The platform facts relied on were read again today from the current documentation; each is an entry of the [ledger](../cloudflare/ledger.json), and one needs verification. Nothing of this record is built.

## Context

The [feature matrix](../feature-scope.md#3-feature-matrix) asks for allow and block lists in phase A. The block list is built (ADR-0008). Issue #54 asks for a record that says what an allowed sender overrides (a failed authentication result, a filter, a block) and what it never overrides; that "Not spam" on a message offer to allow its sender; and that "an allowed address that fails authentication is not trusted for being on the list: a forged `From` must not walk through it". Its note: build after the line about SPF, DKIM and DMARC is shown, because before that there is nothing to allow past.

It is a decision because it adds a kind of rule, routes, and a step in the path of incoming mail (boundary B1), and because what it trusts is a statement Podbay has not yet verified on a real domain.

## Findings

### What files mail in Spam today

- A blocked sender, an address or `@domain`, matched against the `From` address the row keeps (`isBlocked`, `evaluate` in `modules/mail/shared/rules.ts`).
- A filter whose action is Spam.
- A person, by "Report spam" or a move.

Nothing else. Podbay scores no mail and does not act on authentication results. So an allow list, today, could override only a block or a filter, and both are a person's explicit choice.

### What the platform says, read today

- "The email must either pass SPF or be correctly signed with DKIM. Emails that fail both checks are rejected." And: "Email Routing honors the DMARC and SPF policies published by the claimed sender's domain. Incoming emails are rejected if they fail authentication according to that domain's DMARC policy." (the postmaster page)
- "Email Routing validates Domain-based Message Authentication, Reporting & Conformance (DMARC) before invoking your Worker. It prepends a standard `Authentication-Results` header that records SPF, DKIM, and DMARC results". To check for `dmarc=pass`, read the first such field "and verify that its authentication service identifier is `mx.cloudflare.net`. Other `Authentication-Results` headers may have been supplied by the sender and should not be trusted." (the email handler page)
- **Not verified:** that a message whose sender wrote a field with the platform's identifier still arrives with the platform's own field first (`runtime.email.authentication_results.forged`, `verifiedAt: null`). Until it is, Podbay shows nothing about authentication (`AUTHENTICATION_SHOWN` is false in `modules/mail/shared/original.ts`).
- Restrictive DMARC policies "might make forwarded emails fail to be delivered" (the postmaster page).

So mail that reaches Podbay passed SPF or DKIM, and either passed DMARC, or failed it at a domain whose policy asks for nothing, or came from a domain with no DMARC policy at all.

### What Podbay keeps of it

- On arrival, the first `Authentication-Results` field is kept in `emails.auth_results` only when its identifier is exactly `mx.cloudflare.net`, cut to 2,048 characters (`platformStatement`, `AUTH_RESULTS_MAX` in `modules/mail/worker/lib/original.ts`); `authenticationOf` reads the result written for `spf`, `dkim` and `dmarc`.
- An arrival that was left half done and taken up by a later one keeps no statement: "What the platform said about it is gone with the handler that was stopped" (`resume` in `modules/mail/worker/arrival.ts`). On a development instance nothing checks authentication.
- The statement is in hand where the rules run: `fileArrival` is given `auth_results` beside the facts.

### What DMARC proves (RFC 7489, read today)

- "DMARC authenticates use of the RFC5322.From domain by requiring that it match (be aligned with) an Authenticated Identifier" (section 3.1).
- The mechanisms "authenticate only a DNS domain and do not authenticate the local-part of any email address identifier found in a message, nor do they validate the legitimacy of message content" (section 4.2).

A `dmarc=pass` for `ilse@northwind.test` proves that the message is northwind.test's, not that Ilse wrote it. Whether one person at that domain can write as another is the domain's own business.

## Options

What makes an allowed sender's message trusted:

| | Option | For | Against |
|---|---|---|---|
| A | The `From` address alone, as the block list matches | Works today | Anyone can write a listed address into `From` at a domain without a strict DMARC policy: what the issue forbids |
| B | **The `From` address, and the platform's statement that the message passed DMARC** | A forged `From` fails DMARC or reaches Podbay without a pass; the statement is already kept for every message | Rests on a check not yet made (#28); a domain with no DMARC policy can never be trusted; a forwarded message that breaks its signature loses the trust |
| C | The `From` address, and Podbay's own check of a DKIM signature aligned with it | Independent of the platform's statement | DNS lookups and signature checks in the Worker, requests off the machine (rule S12), and code that repeats what the platform already did |
| D | The envelope sender, and SPF | A checked identity | Not what the reader sees; lists and many senders use a new envelope address for each message (ADR-0021, option B) |

When to build it:

| | Option | For | Against |
|---|---|---|---|
| E | Now | The matrix asks for it | Nothing to override that is not a person's own rule; the trust of option B cannot be given yet; "Not spam" would offer something that does nothing |
| F | **When the hand check of #28 is in the ledger and the line is shown** | What the issue's note asks; from then on the trust is real, and a domain block can make an exception for one proven address | Waits on a check by hand |
| G | With spam scoring, in phase B | Then it overrides the most | Leaves the matrix's row open for a phase |

## Decision

Options B and F. Every decision is proposed.

1. **A trusted sender is one whole address**, in lower case, kept by the mailbox, as an image sender is (ADR-0021, decision 3). Not a name, not the envelope sender; a domain only if the lead says so (*question 2*).
2. **Its mail is trusted only when the platform proved it.** A message is from a trusted sender when its `From` address is on the list **and** its kept statement, read by `authenticationOf`, has a `dmarc` result of exactly `pass`. A message with no statement (taken up after an interruption, from a development instance), with `dmarc=none`, `fail`, or anything else, is filed exactly as if the list did not exist. One pure function, `trustedFor(list, sender, statement)` in `modules/mail/shared/trusted-senders.ts`, says it, and `evaluate` is given its answer.
3. **What trust overrides: only what Podbay decides by itself, never what a person decided.**
   - A **blocked domain** (`@domain`): a trusted address at that domain is not filed in Spam for it (*question 3*).
   - From the day they exist and by the record that brings them: Podbay's own filing in Spam or warning from a single method that failed while DMARC passed (after #28), and a spam score (phase B). Each such record names the list as what overrides it.
4. **What trust never overrides:**
   - a **blocked address**: an address is never both. Adding one that is blocked to the list, or blocking one that is on it, is refused with 409 and the code `TRUSTED_AND_BLOCKED`, and the app offers to take it off the other list first;
   - a **filter**: every filter applies to a trusted sender's mail as to any other;
   - a **phishing mark** ([ADR-0034](0034-reporting-phishing.md)), and its links and pictures kept off;
   - **remote images**: being trusted shows none; that is ADR-0021's list, and the two are separate;
   - the **attachment rules**, the **renderer and its policies**, the **automatic reply's refusals** (ADR-0008, ADR-0023), the **mailbox being full** (ADR-0027), and the **platform's own rejection**, which happens before Podbay sees the message.
5. **Nothing of this is built before three things are true**, each recorded where it belongs: the hand check of ADR-0015, decision 19 is in the ledger (`runtime.email.authentication_results.forged` verified); `AUTHENTICATION_SHOWN` is true and the line is shown to readers (#28); and the lead has answered question 1. Building the list and its routes earlier would offer a trust that cannot be given.
6. **"Not spam" offers it, only where it means something.** When an owner of the mailbox moves one message out of Spam, and that message's own statement says `dmarc=pass`, the note offers "Trust mail proven to be from this address". For a message without that pass, nothing is offered: the address cannot be trusted by its mail as it stands.
7. **Rights as for blocked senders** (ADR-0008, decision 7): seeing the list needs `mailbox.read`; adding and removing need `mailbox.manage`, because in a shared mailbox it decides where everyone's mail goes. Adding and removing are written to the audit log with the mailbox, never the address.
8. **Where it is seen.** The settings tab "Filters and blocked senders" gets a list "Trusted senders", each address with Remove, and one line that says only mail the platform proved is trusted, and that a domain without a DMARC policy can never be.
9. **Stored as rows of `rules`** with the kind `trusted` and the address in `sender`, under the unique index that exists. No migration. At most 500, as blocked senders.
10. **Routes**, each in `workers/auth/route-table.ts`: `GET …/trusted-senders` (`mailbox.read`), `POST …/trusted-senders` and `DELETE …/trusted-senders` with `{ sender }` (`mailbox.manage`). The address is checked as one whole address (`isAddress`). No tool of the assistant or of MCP reads or changes the list.

### Questions for the project lead

1. **When is it built?** (a) **When the hand check of #28 is recorded and the line is shown** (recommended: what the issue's note says; before that trust cannot be proven); (b) now, with trust given by `From` alone and narrowed later, as ADR-0021 accepted for images (not recommended: the issue forbids a forged `From` walking through, and a block is a stronger thing to undo than a picture); (c) with spam scoring in phase B. *Answered on 2026-11-30: as recommended, (a), when the hand check of #28 is recorded and the line is shown.*
2. **Domains on the list?** (a) **No, whole addresses only** (recommended: DMARC proves a domain, so a trusted domain would trust everyone at it, a large provider included); (b) yes, `@domain`, with the same DMARC pass. *Answered on 2026-11-30: as recommended, (a), whole addresses only.*
3. **Does a trusted address override a blocked domain?** (a) **Yes** (recommended: "block everything at this company but my contact there" is the one thing the list does that no filter can); (b) no, a block of any kind wins, and the list waits for Podbay's own judgement to have something to override. *Answered on 2026-11-30: as recommended, (a), yes.*

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B1: the sender's claim | A stranger: `From`, and any `Authentication-Results` field they add | Only the platform's field is kept (ADR-0015, decision 18); trust needs `dmarc=pass` in it (decision 2) | Unit: `trustedFor` is false for a listed address with no statement, with `dmarc=none`, `fail`, `temperror`, with `dmarc=pass` in a field whose identifier is not the platform's, for another address at the same domain, and for a name equal to a listed address; true only for the listed address with the platform's `dmarc=pass`. In the Workers runtime: a message to a blocked domain from a listed address, delivered with a forged second field saying `dmarc=pass` and the platform's own field saying `fail`, is filed in Spam. Each fails without its line |
| B1: what a person decided | An owner: the block list and the filters | Decision 4 | A listed address cannot be blocked and a blocked one cannot be listed (409); a filter that files a listed sender's mail in Spam or Trash still does; the outcome for a reported message is unchanged |
| B4: per-mailbox authorisation | A signed-in person | The route table and `authorize` | 404 to a non-member and to a manager without a membership on all three routes; 403 to a reader and a sender on `POST` and `DELETE`; the 501st address is refused; an address listed in one mailbox is trusted in no other |
| B5: the assistant and MCP | A hostile message, through a model | Decision 10 | No tool lists or changes the list |

What remains, said and accepted: DMARC proves a domain, not a person (RFC 7489). A trusted address at a domain where others may write as that person is trusted as far as the domain keeps them from it.

## Persisted formats, routes and names (rule D12)

- The kind value `trusted` in the mailbox's `rules` table. No migration.
- The routes `GET`, `POST` and `DELETE …/trusted-senders`, and the body `{ sender }`.
- The code `TRUSTED_AND_BLOCKED`.
- Audit actions for adding and removing, by mailbox only.
- The module `modules/mail/shared/trusted-senders.ts` and its function `trustedFor`.

"Allow list" stays the matrix's word; the screens and the names say "trusted", because the list does not let anything in that the platform has not let in already.

## What is not decided here

- Domains on the list (question 2).
- What Podbay does by itself with a failed authentication result: that is #28's record, which names this list where it overrides.
- Spam scoring (phase B).
- A list of a person's own in a shared mailbox.
- Trust for mail forwarded through a list that breaks the sender's signature (ARC, which the platform supports, is not read by Podbay).

## Consequences

- The feature matrix's "allow and block lists" is met when this is built, and not before; until then [status](../status.md) keeps saying that the allow list is not built and why.
- `evaluate` gets one more argument, and its full branch coverage (ADR-0008, decision 6) includes it.
- A sender whose domain publishes no DMARC policy can never be trusted. The settings say so in one line.
- The work comes in the usual order, after decision 5: the pure function and its tests; the routes and the step in `evaluate`, with tests in the Workers runtime; the app (the list, the offer on "Not spam"); the browser tests; the documents.

## Triggers

Look again when one of these is true:

- The hand check of #28 is recorded, either way: if the platform's field can be forged, this record is withdrawn or rewritten.
- Podbay begins to file mail in Spam by itself, by authentication or by a score.
- A trusted address is found to have let a forged message past a block.

## Sources

- Issue [#54](https://github.com/cloudhal-dev/podbay/issues/54); issue [#28](https://github.com/cloudhal-dev/podbay/issues/28).
- Cloudflare, read on 2026-11-30: `https://developers.cloudflare.com/email-service/reference/postmaster/index.md` (page of 2026-10-30) and `https://developers.cloudflare.com/email-service/api/route-emails/email-handler/index.md` (2026-11-17). The ledger: `runtime.email.unauthenticated_rejected`, `runtime.email.authentication_results`, `runtime.email.authentication_results.forged`.
- RFC 7489, "Domain-based Message Authentication, Reporting, and Conformance (DMARC)", sections 3.1 and 4.2, `rfc-editor.org/rfc/rfc7489.txt`.
- The repository at 55dcb3a: `modules/mail/shared/rules.ts` (`evaluate`, `isBlocked`, `isAddress`), `modules/mail/shared/image-senders.ts`, `modules/mail/shared/original.ts` (`AUTHENTICATION_SHOWN`), `modules/mail/worker/lib/original.ts` (`platformStatement`, `authenticationOf`), `modules/mail/worker/arrival.ts` (`resume`), `modules/mail/worker/durableObject/rules.ts`, `workers/auth/route-table.ts`, `docs/feature-scope.md`.
- [ADR-0008](0008-rules-for-incoming-mail.md), decisions 4 to 7; [ADR-0015](0015-the-original-message-is-kept.md), decisions 18 and 19; [ADR-0021](0021-remote-images-shown-for-a-sender.md), option B and decision 3; [ADR-0023](0023-automatic-reply-to-known-addresses-only.md); [ADR-0027](0027-a-mailbox-that-fills-up.md).
