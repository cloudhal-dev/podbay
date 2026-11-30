# ADR-0042: A person may prove an address outside Podbay, and a link to choose a new password is mailed there

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#9](https://github.com/cloudhal-dev/podbay/issues/9)
- Amends: [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md), decision 4 ("One function lets mail leave"), as decision 13 below says.
- Builds on: [ADR-0041](0041-a-second-step-is-required.md) (accepted with this record on 2026-11-30), which requires the authenticator app of owners and administrators. This record holds without it; decision 9 is what makes the two fit.
- Sources: read on 2026-11-30 on `main` at a51d239 and listed at the end. Eight platform facts are relied on; five were in the [ledger](../cloudflare/ledger.json) and were read again today, three are added by this record. Better Auth's behaviour is read in the version installed (1.7.28). Nothing of this record is built.

## Context

A person who forgot their password needs someone else today: an owner or an administrator issues a recovery link, or the operator uses the setup token, and the link is passed on by hand. There is no way to do it alone, because Podbay cannot mail a link to the mailbox the person is locked out of. [Sign-in and access](../auth-and-access.md) already says "A recovery address is outside Podbay. Each account may record an external address for reset links"; nothing of it is built. The issue asks that a person record such an address and prove they hold it; that a reset link be sent there, used once, expire, and tell nobody whether an account exists; and that tests in the Workers runtime hold each of these.

The issue has no comment; nothing here is decided by the lead yet.

It is a decision because it adds public routes (boundary B3), tables, a variable the deployer sets, a second kind of mail that leaves the instance (boundary B6, rule S8), and amends an accepted record about how mail leaves.

## Findings

### The repository

- **Recovery links** (`workers/auth/recovery.ts`, `workers/routes/recovery.ts`): 256 random bits, only a digest stored (`tokenHash`), one day, one use in one guarded batch, issued by someone else and never for oneself. Using one sets a new password and removes every session, the authenticator app, the passkeys and the person's keys. Its two public routes count in the group `recovery`, ten a quarter-hour per client address (`workers/auth/public-limits.ts`).
- **The limits of the public routes** count per client address (`cf-connecting-ip`, an IPv6 address by its /64), in D1, under an HMAC key, and answer one way once reached: 429 and `LIMITED`.
- **How mail leaves.** `leaveOne` in `modules/mail/worker/durableObject/leaving.ts` is the only code that reads the send binding and the only caller of the adapter, and `pnpm static sender` (`scripts/checks/sender.ts`) holds that file to one read of `.EMAIL`, one call of `sendEmail(` and one handover. It runs in a mailbox object and reads a message from that mailbox's rows. **A reset link cannot go that way**: a message that leaves from a mailbox is stored in its Sent, where every member reads it, and the link in it would open someone's account.
- **The caps.** A mailbox sends at most 20 in an hour and 100 in a day; the whole instance 60 and 300, counted in D1 (`modules/mail/worker/instance-sends.ts`, `takePlace` and `givePlace`), asked in `leaveOne` before the handover.
- **No address of the instance's own** is kept for mail that belongs to no mailbox. The domains mail is received on are the variable `DOMAINS`.
- **The account's address** (`user.email`) is the sign-in address, any address, lower case (`workers/routes/account.ts`).

### Better Auth's own reset

Read in `better-auth/dist/api/routes/password.mjs` and `@better-auth/core/dist/types/init-options.d.mts`:

- `POST /request-password-reset` mails `user.email`, the sign-in address, through a callback `sendResetPassword` the application gives. There is no second address.
- The token is 24 characters and is stored as it is, inside the identifier `reset-password:<token>` of a `verification` row; it lasts an hour by default (`resetPasswordTokenExpiresIn`).
- For an unknown address it does a dummy lookup and answers; for a known one it writes the row and runs the callback, awaited unless the application gives background tasks. The two paths do different work before answering.
- Resetting keeps the person's other sessions unless `revokeSessionsOnPasswordReset` is set, and does nothing to the second step.
- Its routes are under `/api/auth/*`, which Podbay's route table lets through whole and Better Auth limits itself. Today `sendResetPassword` is not given, so the request answers `RESET_PASSWORD_DISABLED`.

### The platform

- Sending to any recipient needs the Workers Paid plan; on Workers Free, Email Sending "sends only to verified destination addresses" of the account, and anything else is refused with `E_RECIPIENT_PLAN_RESTRICTED` (`plan.email_sending.workers_paid`, `plan.email_sending.verified_destinations`, `runtime.send_email.error_codes`). A destination address is added and verified in the dashboard by whoever holds the Cloudflare account.
- Sends to verified destination addresses "do not count toward your monthly quota or daily sending limits" (`plan.email_sending.destinations_uncounted`, added).
- A new account "start[s] with a conservative daily quota" and a send past it is refused with `E_DAILY_LIMIT_EXCEEDED` (`limit.email.daily_quota`, added).
- After a hard bounce or a complaint the service suppresses the recipient and refuses mail to it with `E_RECIPIENT_SUPPRESSED` while dropping is off (`runtime.email_sending.suppression`, added).
- `ctx.waitUntil()` lets work go on after the answer is returned (`runtime.ctx.waitUntil`, read again today).
- The service takes no idempotency key (`runtime.send_email.no_idempotency_key`).

## Options

Whose reset:

| | Option | For | Against |
|---|---|---|---|
| A | Better Auth's reset, with `sendResetPassword` calling the sender | Built | Mails the sign-in address, not one outside Podbay; keeps the token as it is; unequal work for known and unknown addresses; its routes sit outside Podbay's route table and limits; keeps the other sessions unless told |
| B | **Podbay's own, beside its recovery links**; Better Auth's reset endpoints refused | Digests, one use in one batch, Podbay's limits and route table, the same work for every request; built like the recovery links that exist | Code to write and test |

How a reset mail leaves:

| | Option | For | Against |
|---|---|---|---|
| C | From a mailbox of the instance, through `leaveOne` | ADR-0016 unchanged | The link lands in that mailbox's Sent, readable by its members |
| D | **A second function in `leaving.ts` beside `leaveOne`, sharing its one call of the service** | One file and one call still let mail leave; the static check keeps its counts; the instance cap is asked the same way | Amends ADR-0016, decision 4; a notice has no stored row, so no state and no second try |
| E | A second caller of the send binding in the shell | Simple | Two places let mail leave; `pnpm static sender` would have to allow it |

## Decision

Options B and D, all proposed. Five questions are the lead's; each has the option this record recommends, and the decisions below follow it.

### Questions only the lead can answer

1. **Who may reset by mail?** (a) **Everyone who proved an address** (recommended): the link replaces the password only (question 2), so for anyone with the authenticator app it is not enough by itself. (b) Members only: owners and administrators keep the recovery link of today. *Answered on 2026-11-30: as recommended, (a), everyone who proved an address.*
2. **What does the link do?** (a) **It sets a new password and ends every session; the authenticator app, the passkeys and the keys for programs stay** (recommended): whoever reads the recovery mailbox then still needs the second step, which is what ADR-0041 asks of owners and administrators. Someone who lost both uses a recovery code or a recovery link, as today. (b) What a recovery link does: everything is removed, so the recovery mailbox alone opens the account. *Answered on 2026-11-30: as recommended, (a), a new password and every session ended; the second step, the passkeys and the keys stay.*
3. **How is the address proved?** (a) **An eight-digit code mailed to it, typed into the app by the signed-in person** (recommended): the proof is made in the session that asked, and the mail carries no link to follow. (b) A link in the mail. *Answered on 2026-11-30: as recommended, (a), an eight-digit code typed into the app.*
4. **Which address does it come from?** (a) **One the deployer sets, the variable `NOTICE_FROM`**, on one of the instance's sending domains and the address of no mailbox (recommended); while it is not set, the app offers no recovery address. (b) A mailbox of the instance (Option C), which this record does not recommend. *Answered on 2026-11-30: as recommended, (a), `NOTICE_FROM`.*
5. **What caps does it have?** (a) **Its own, and it counts in the instance's** (recommended): at most 3 reset mails and 3 proving mails for one account in a day, at most 10 of either kind for the whole instance in an hour, and each also takes a place in the instance's 60 and 300, so a flood of requests can use a sixth of the hour at most and never an ordinary message's place beyond that. (b) Outside the instance's cap, its own only. *Answered on 2026-11-30: as recommended, (a), its own caps, counted in the instance's.*

### The address

6. **One recovery address per account, optional**, set by the person and by nobody else: `PUT /api/v1/me/recovery-address` (right `session`, `fresh`) with the address; `DELETE` the same route (`session`, `fresh`); the answer of `GET /api/v1/me` gains `recovery: { address, proven }`. No other route reads or sets it; the list of people does not carry it.
7. **What is refused.** An address that is not one an address field takes (the same schema as the sign-in address), and an address whose domain is one of `DOMAINS`, with 400 and `RECOVERY_ADDRESS_INSIDE`: a recovery address is outside Podbay. It is refused by its domain only, so the answer says nothing about which mailboxes exist. Two accounts may give the same address; nothing tells either about the other.
8. **The proof.** Setting an address mails it a code of eight digits, valid for 15 minutes, five tries, its HMAC under the instance secret stored, never the code. `POST /api/v1/me/recovery-address/proof` with the code proves it; a wrong code answers 400 `RECOVERY_CODE_WRONG`, the fifth wrong one ends the code. Until proved, the address does nothing. A new address, or a new code, replaces the one before. When the service refuses the code's mail, the answer says it could not be sent and why, in the app's words (`reasonWords`, as for a message that did not leave), and on Workers Free that the instance's operator can add the address as a verified destination.

### The reset

9. **Asking.** `POST /api/reset/request` (public, limit group `reset`) takes `{ email }`, the sign-in address. It checks the body's shape, counts the client address, and answers **202 with the same body every time**, before it looks anything up. What follows runs in `ctx.waitUntil`: if an admitted account has that sign-in address and a proved recovery address, and the caps of question 5 allow, a reset is made and mailed. A body that is not an address is the only other answer (400), and says nothing of any account.
10. **The link** is `https://<the app's host>/reset#<token>`: 256 random bits, its digest stored, 30 minutes, one use, a newer one ending the older. The token is in the fragment, which no browser sends to a server, so it is in no request line and no log. The app reads it and sends it in a body: `POST /api/reset/check` (`{ token }`, the same answer for a token unknown, used, replaced or expired: 410 `RESET_GONE`) and `POST /api/reset/use` (`{ token, password }`), both public in the group `reset`.
11. **Using it** (question 2's option a): one guarded batch, as `redeemRecovery` is: the reset is marked used only if it is still usable, and only then is the password set and every session of the person deleted, and an audit row written. The second step, the passkeys and the keys stay. The person then signs in as usual, with the code when the app is on. A recovery link of theirs that was waiting stays usable.
12. **Better Auth's reset is refused**: `/request-password-reset`, `/reset-password` and `/reset-password/:token` join `REFUSED_AUTH_PATHS` and answer 404, so there is one way to reset and it is this one.

### The mail

13. **It leaves by the one call** (Option D; amends ADR-0016, decision 4). `leaving.ts` gains `leaveNotice` beside `leaveOne`; the two share one private function that is the file's only read of the send binding and only call of the adapter, so `pnpm static sender` keeps its counts and its rule. Mail's entry exports `leaveNotice` for the shell. It takes a place in the instance's count (`takePlace`) and gives it back on a refusal, as `leaveOne` does; it hands over once and never tries again (no row to keep a state in, and no idempotency key); a log line holds opaque ids, the kind and the service's code. ADR-0016's decision 4 then reads: one file lets mail leave, by one call of the service; a message of a mailbox leaves from its alarm by `leaveOne`, and a notice of the instance leaves by `leaveNotice`, which stores nothing of what it sends.
14. **What it says.** Fixed words of the app's catalog in the person's language (their choice of language when it is not `system`, English otherwise): what it is, the link or the code, until when it works, and that nothing happens if it is ignored. No name, no mailbox, no address but the recipient's. Text and plain HTML with literal styles, `From` the address of question 4, the header `Auto-Submitted: auto-generated`.
15. **When the service refuses** a reset mail with a code about the recipient (`E_RECIPIENT_PLAN_RESTRICTED`, `E_RECIPIENT_SUPPRESSED`, `E_RECIPIENT_NOT_ALLOWED`), the recovery address is marked unreachable; the person sees that on "Sign-in and security" at their next sign-in and proves it again or gives another. Nobody who asked for the reset is told anything.

### What is recorded

16. **The audit log** records, by the person's id and never by an address: `recovery_address.set`, `recovery_address.proven`, `recovery_address.removed`, `reset.sent` and `reset.used`. A request for an address with no account writes nothing.

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B3: the public reset routes | Anyone: the address asked for, how often, from where | Decisions 9 and 10: one answer before any lookup, work after the answer, the client limit, the caps | In the Workers runtime: the request answers byte for byte the same for an unknown address, an account without a recovery address, one with an unproved address, one with a proved address, and one past its cap; the eleventh request from one address in a quarter-hour is 429; a token works once, also with two uses at once, and not after 30 minutes or after a newer one; check and use say the same for every bad token. Each fails with its control taken out |
| B3: the second step | Whoever reads the recovery mailbox | Decision 11 (question 2) | After a reset, a person with the app is asked for a code; passkeys and keys are still there; every session of before is gone |
| B3: the address | The signed-in person, a stolen session | `fresh` on setting and removing; the code; decision 7 | Without fresh proof nothing changes; an address under `DOMAINS` is refused; a wrong code five times ends it; an unproved address gets no reset |
| B6: the outbound sender | Anyone who can make a reset or a proof be mailed | Decision 13: the one call, the instance cap; decision 5's caps | The send binding of the tests is called once per reset and once per proof, with exactly the recipient, the fixed `From` and no other address; the fourth in a day for one account and the eleventh in an hour for the instance are not mailed; a reset takes a place in the instance count and gives it back when refused; `pnpm static sender` still passes with its counts unchanged |
| B4: managing is not reading | An owner or administrator | Decision 6: only the person reaches their address | No route of people carries it; an owner cannot set or read another's |

What stays possible, and is accepted: whoever controls a person's recovery mailbox can set a new password and end that person's sessions; with the app on they get no further. The answer of the request is the same for every address, but a request that leads to mail takes a place in the instance's count, so someone who watches the instance's ordinary mail being delayed could learn something; the cap of question 5 keeps that small.

## Persisted formats, routes and names (rule D12)

- D1 tables (one migration, additive): `recovery_addresses` (`user_id` primary key referring to `user` with `on delete cascade`, `address`, `proven_at`, `unreachable_at`), `recovery_proofs` (`user_id`, `code_hash`, `expires_at`, `tries`, `created_at`) and `resets` (`id`, `user_id`, `token_hash`, `created_at`, `expires_at`, `used_at`, `revoked_at`). The counts of decision 5 are read from these rows; no log table is added.
- Routes: `PUT` and `DELETE /api/v1/me/recovery-address`, `POST /api/v1/me/recovery-address/proof`; `POST /api/reset/request`, `/api/reset/check`, `/api/reset/use`; the app's page `/reset`.
- The limit group `reset`: ten requests a quarter-hour per client address, shared by the three public routes.
- The variable `NOTICE_FROM`.
- The codes `RECOVERY_ADDRESS_INSIDE`, `RECOVERY_CODE_WRONG`, `RESET_GONE`; the audit actions of decision 16; `recovery` in the answer of `GET /api/v1/me`.
- The function `leaveNotice` in mail's entry.

## What is not decided here

- A notice to the recovery address that a reset or a recovery link was used.
- More than one recovery address, or a recovery address for the operator's own path.
- Finding the sign-in address when it is forgotten.
- Delivery and bounce events read back from the service.

## Consequences

- [Sign-in and access](../auth-and-access.md), section 2: "Recovery: the mail product's own trap" says what is built; its line on a sending domain gains that without `NOTICE_FROM` there is no recovery address.
- [Status](../status.md): the row "S10 (a recovery address outside Podbay with reset links by mail)" and the gap "Recovery always needs a second person or the operator" close when this is built; section 2 of `podbay-security` gains the reset under B3 and `leaveNotice` under B6; `pnpm static outward` keeps the one entry for the send binding.
- On Workers Free a recovery address works only when the operator made it a verified destination of the account; the app says so when proving fails for that reason.
- The work comes in the usual order: the pure rules (the address, the code, the token, the caps) with unit tests; the migration; `leaveNotice` and the static check's test; the routes, with tests in the Workers runtime against the send binding of the tests; the app (the address on "Sign-in and security", the page `/reset`, "Forgot your password?" on sign-in); a browser test; the documents.

## Triggers

Look again when one of these is true:

- Better Auth stores reset tokens as digests and can mail an address other than the sign-in one.
- The service takes an idempotency key: a notice could be tried again.
- A reset mail is found to have reached anyone but the proved address, or the request's answer is found to differ.

## Sources

- Issue [#9](https://github.com/cloudhal-dev/podbay/issues/9) (no comment).
- Better Auth 1.7.28 as installed: `better-auth/dist/api/routes/password.mjs` (`requestPasswordReset`, `requestPasswordResetCallback`, `resetPassword`), `@better-auth/core/dist/types/init-options.d.mts` (`sendResetPassword`, `resetPasswordTokenExpiresIn`, `revokeSessionsOnPasswordReset`).
- Cloudflare, read on 2026-11-30 as `index.md`: Email Service pricing (page dated 2026-11-24), limits (2026-11-24), destination addresses (2026-11-24), the Workers API for sending (2026-11-24), suppression lists (2026-09-25), the Workers context (2026-11-18). The facts are in the [ledger](../cloudflare/ledger.json): `plan.email_sending.workers_paid`, `plan.email_sending.verified_destinations`, `plan.email_sending.destinations_uncounted`, `limit.email.daily_quota`, `runtime.email_sending.suppression`, `runtime.send_email.error_codes`, `runtime.send_email.no_idempotency_key`, `runtime.ctx.waitUntil`.
- The repository at a51d239: `workers/auth/recovery.ts`, `workers/routes/recovery.ts`, `workers/auth/public-limits.ts`, `workers/auth/route-table.ts`, `workers/auth/options.ts`, `workers/auth/fresh.ts`, `workers/routes/account.ts`, `modules/mail/worker/durableObject/leaving.ts`, `modules/mail/worker/instance-sends.ts`, `modules/mail/worker/durableObject/sending.ts`, `scripts/checks/sender.ts`; [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md), decision 4; [sign-in and access](../auth-and-access.md), section 2.
