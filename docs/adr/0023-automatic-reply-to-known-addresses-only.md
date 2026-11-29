# ADR-0023: The automatic reply can answer only addresses the mailbox has written to (amends ADR-0008, decision 9)

- Status: **Accepted**
- Date: 2026-11-29
- Decided by: Halil (@madraka), project lead, on 2026-11-29, as proposed ("Accept all", in the session where these records were written). The lead decided what to build on 2026-11-19 ([#81](https://github.com/cloudhal-dev/podbay/issues/81), comment 7021146954); this record proposes how.
- Proposed by: the coding agent, for issue [#81](https://github.com/cloudhal-dev/podbay/issues/81)
- Amends: [ADR-0008](0008-rules-for-incoming-mail.md), decision 9 (who is answered). ADR-0008 is accepted and is not edited; this record adds one refusal to its list.
- Sources: read on 2026-11-29 on `main` at 32b968b and listed at the end. No Cloudflare fact is relied on. Nothing of this record is built.

## Context

The automatic reply answers everyone ADR-0008 allows. In the mail people know from Gmail and Google Workspace it can be limited to a person's contacts. A mailbox already remembers the addresses it has written to ([ADR-0012](0012-a-persons-choices-and-known-addresses.md)).

The project lead decided on 2026-11-19, asked in these words and answered "accepted":

1. "**Yes, as a choice on the automatic reply, off by default**: answer only an address the mailbox has written to before."

The lead's comment adds how: "one more condition of `replyOwed`, asked with the same value the reply is sent to, and a record that amends ADR-0008". Left for this record: the name of the choice, where the condition stands among the others, what "written to before" means when an address was forgotten, and what the settings screen says.

It is a decision because it changes who is answered, which ADR-0008 decides, and adds a field to a stored object.

## Findings

- **The object.** The automatic reply is the one row of `rules` with the kind `auto_reply`; its body is the JMAP-shaped object `isEnabled`, `fromDate`, `toDate`, `subject`, `textBody`, `htmlBody` (`AutoReply` in `modules/mail/shared/rules.ts`). Changing it is `PUT …/auto-reply` with `mailbox.manage` and fresh proof.
- **The decision.** `replyOwed` is one pure function from a `ReplyQuestion` to `{ to }` or `{ no }`, in this order: `off`, `filed_away` (Spam, Trash, a blocked `From`), `automatic`, `list`, `not_addressed`, `no_sender`, `filed_away` again (a blocked envelope sender), `recent`, `cap`. The reply goes to `replySender(envelopeFrom)`, the envelope sender folded (NFC, lower case); the seven days are counted for the same text.
- **Known addresses.** `known_addresses.address` is the address in lower case (`trim().toLowerCase()`, in `recipientsOf` of `modules/mail/worker/durableObject/known.ts`), learned only where the mailbox object stores a message a person sent (`learn`). Nothing on the way of incoming mail writes to it, and a test holds that (B1 in `podbay-security`). An automatic reply teaches nothing (ADR-0012, decision 14). An address is forgotten one by one, all at once by an owner, after two years without use, and above 5,000 the least recently used.
- **A difference of form, found while reading for this record.** `replySender` normalises to NFC before lower case; `learn` lowers case only. For an address written in plain ASCII the two are the same text; for one with characters that have two Unicode forms they can differ.

## Options

| | Option | For | Against |
|---|---|---|---|
| A | **One more refusal in `replyOwed`**, asking whether its own `to` is known | What the lead decided; one function still says who is answered; the value asked cannot differ from the value answered | The pure function is given a way to ask the mailbox |
| B | The caller asks before `replyOwed` and passes a yes or no | `replyOwed` takes plain values only | The caller could ask with another value than the one the reply goes to (the `From` address, say); nothing in the function would show it |
| C | Ask with the `From` address | It is the address the person sees | The reply goes to the envelope sender; answering one address because another is known is what the lead's "the same value" rules out |

## Decision

Option A. Decision 1 is the lead's; the rest is proposed.

1. **Decided:** a choice on the automatic reply, off by default, answers only an address the mailbox has written to before.
2. **Proposed: the choice is one field of the object**, `knownSendersOnly`, `true` or `false`. A stored object without it reads as `false`, so every automatic reply that is on today answers as it does. JMAP's object has no such property; how it is carried is for the JMAP record.
3. **Proposed: one more refusal, `not_known`.** `ReplyQuestion` gains `isKnown(address)`, a function the caller gives. `replyOwed` calls it once, with its own `to`, after `no_sender` and the blocked envelope sender and before `recent`; when the choice is on and the answer is no, the result is `{ no: "not_known" }`. When the choice is off it is not called.
4. **Proposed: the mailbox object answers `isKnown`** with one constant query with a bound value: is there a row of `known_addresses` with exactly this address. To make "exactly" mean the same on both sides, the address is folded by one function where it is learned and where it is asked: `learn` gains the NFC step that `replySender` has (the difference of form in the findings; for an ASCII address nothing changes, and an address already stored is compared as it is). A `+tag` is not folded away: the reply goes to the exact address, so the exact address is asked.
5. **Proposed: "written to before" means known now.** An address is known when the message arrives if it is in `known_addresses` then. An address that was forgotten, one by one, all at once, by age or by the limit, is not answered until the mailbox writes to it again. An address is learned when a message leaves (ADR-0016), not when it is scheduled.
6. **Proposed: what the screen says.** Beside the choice: "Only people this mailbox has written to are answered. An address that was forgotten is not." When the mailbox knows no address, the choice says that nobody would be answered.
7. **Proposed: nothing else changes.** The other refusals, their order, the caps, the seven days and the one function that lets mail leave are as ADR-0008 and ADR-0016 have them. Changing the choice is the `PUT` that exists, with its right and fresh proof.

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B6: the outbound sender | A stranger: the envelope sender, `From`, Reply-To and Cc of a message that arrives | With the choice on, only a known envelope sender is answered, asked with the value the reply goes to (decisions 3, 4) | Unit: with the choice on, an unknown envelope sender gets `not_known`; a known one is answered; a known `From` with an unknown envelope sender gets `not_known`; `isKnown` is called once, with exactly `to`; with the choice off it is not called and every case answers as before. In the Workers runtime: after a person sent to an address and the message left, mail from it is answered; a stranger's is not; after the address is forgotten it is not. Each fails without the refusal |
| B1: inbound mail | A stranger who wants to become known | Nothing on the inbound path writes to `known_addresses` (ADR-0012) | The test that exists, extended: crafted From, Reply-To and Cc, with the choice on, leave the table empty and draw no reply |
| B4: per-mailbox authorisation | A member | The `PUT` as today | A reader and a sender are refused the choice; a non-member gets 404 |

The choice only narrows who is answered. A stranger who forges a known envelope sender makes the mailbox answer that known address, which it would have answered with the choice off.

## Persisted formats, routes and names (rule D12)

- The field `knownSendersOnly` of the stored automatic reply and of `GET` and `PUT …/auto-reply`.
- The reason `not_known` among the reasons `replyOwed` gives.
- No route, no table and no migration.

## What is not decided here

- Answering an address of an address book (phase B), or a whole domain the mailbox has written to.
- Reading mail already in Sent into the known addresses (ADR-0012 leaves it out).

## Consequences

- ADR-0008, decision 9 reads with one more line: with `knownSendersOnly`, never to an envelope sender the mailbox has not written to.
- The "Automatic reply" tab gets one choice.
- `docs/status.md`, the row on RFC 3834, and B6 in `podbay-security` gain the refusal when it is built.
- The work comes in the usual order: the pure function and its tests; the fold in `learn` with its test; the mailbox object's `isKnown` and the tests in the Workers runtime; the app.

## Triggers

Look again when one of these is true:

- The address book of phase B is built: whether its addresses count as known.
- A person is found answered who was not written to, or not answered who was.

## Sources

- Issue [#81](https://github.com/cloudhal-dev/podbay/issues/81) and the lead's comment of 2026-11-19.
- The repository at 32b968b: `modules/mail/shared/rules.ts` (`AutoReply`, `ReplyQuestion`, `replyOwed`, `replySender`, `fold`), `modules/mail/worker/durableObject/auto-reply.ts`, `modules/mail/worker/durableObject/known.ts` (`learn`, `recipientsOf`, `forgetOld`), `modules/mail/shared/known-addresses.ts` (`KNOWN_LIMITS`), `modules/mail/worker/durableObject/migrations.ts` (`15_known_addresses`, `18_rules`), `workers/auth/route-table.ts`.
- [ADR-0008](0008-rules-for-incoming-mail.md), decisions 8 to 10; [ADR-0012](0012-a-persons-choices-and-known-addresses.md), decisions 14 to 20; [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md).
