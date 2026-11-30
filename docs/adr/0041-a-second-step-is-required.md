# ADR-0041: Owners and administrators must have a second step, and until they do they can only set one up

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#15](https://github.com/cloudhal-dev/podbay/issues/15)
- Changes: the table of section 2 of [sign-in and access](../auth-and-access.md) (see Consequences), and the gap "Nobody is required to have a second step yet, not even owners" in [status](../status.md) closes when it is built.
- Sources: read on 2026-11-30 on `main` at a51d239 and listed at the end. No platform fact is relied on: what is relied on is Better Auth's, read in the version installed (1.7.28). Nothing of this record is built.

## Context

A person may add an authenticator app or a passkey, and nothing makes them. An owner who signs in with a password alone is one guessed or reused password away from every account on the instance: an owner issues recovery links for anyone, invites people, and gives themselves a membership of any mailbox (with fresh proof, which for them is the same password again). The issue asks for a record that says who must have a second step and from when, owners and administrators at least, and for the app to lead such a person to set one up and to refuse the sensitive routes until they have.

The issue has no comment; nothing here is decided by the lead yet.

It is a decision because it changes what the guard lets through for a whole class of people (boundary B3), adds a code of refusal other programs see, adds a table to the accounts database, and changes what a recovery link leaves behind.

## Findings

- **What a second step is today.** Better Auth's two-factor plugin with the authenticator app only, and passkeys (`workers/auth/options.ts`). Codes by mail or text message and trusted devices are refused. `GET /api/v1/me` answers `security: { authenticatorApp, passkeys }` from `user.twoFactorEnabled` and a count of `passkey` rows (`workers/routes/account.ts`).
- **A passkey does not close the password.** The plugin asks for a code after a password sign-in only when `user.twoFactorEnabled` is true: its after-hook on `/sign-in/email` returns at once when it is not (`better-auth/dist/plugins/two-factor/index.mjs`, `readSignInTwoFactorState` and the hook on `signInPaths`). A passkey never sets that flag. So a person with a passkey and no app still signs in with the password alone. The sign-in page of [sign-in and access](../auth-and-access.md) says "A passkey satisfies the second step by itself", which is true of a sign-in made with the passkey, not of the account.
- **A session does not say how it was made.** Better Auth's session row has no field for the method. For a person with the app on, every password session passed a code (no trusted devices); for a person without it, a session may come from the password alone or from a passkey, and the Worker cannot tell which.
- **Fresh proof** is one definition (`workers/auth/fresh.ts`): the session was created within ten minutes. For a person without the app it is the password again.
- **What the guard knows.** It reads the session, then the instance role (`instanceRoleOf`), then a mailbox's membership (`workers/auth/middleware.ts`). It reads nothing about the second step. The MCP endpoint checks a key and its person's membership on every call (`workers/auth/keys.ts`); the assistant's connection goes through `mailboxDecision`. Neither passes the guard's route table.
- **Recovery takes the second step away.** `redeemRecovery` deletes the `twoFactor` and `passkey` rows and sets `twoFactorEnabled` to 0 in the same batch that sets the new password (`workers/auth/recovery.ts`). The operator's path for the last owner does the same.
- **The setup owner** is made on the server by `POST /api/setup/owner` with a password, and signs in afterwards (`autoSignIn: false`). Nothing then asks for a second step.
- **Turning the app off** is `/two-factor/disable`, held to fresh proof and the password (`FRESH_AUTH_PATHS`); removing a passkey is `/passkey/delete-passkey`, held to fresh proof. Either can leave an owner with nothing.
- **Roles.** `owner`, `admin` and `member` (`packages/contract/rights.ts`); `instance.manage` is the right of the first two (`workers/auth/authorize.ts`).
- **The app** has the page "Sign-in and security" (`app/routes/security.tsx`) with the authenticator app (set up with the password, a QR code and a first code, then recovery codes), passkeys, the password and sessions.

## Options

What counts as having a second step:

| | Option | For | Against |
|---|---|---|---|
| A | The app or a passkey | Either is easy to set up | With a passkey alone, the password still opens the account by itself (finding 2), so the threat the issue names stays |
| B | **The authenticator app** (a passkey welcome beside it) | Every password sign-in then asks for a code; the flag the plugin reads is the one the guard reads | A person who likes passkeys must also set up the app once |
| C | The app, or a passkey with the password sign-in refused for that person | Passkey-only people need no app | A new refusal on the sign-in path that must not tell a stranger which accounts have a passkey; Podbay cannot take a password away today |

When it is required, and what is refused until then:

| | Option | For | Against |
|---|---|---|---|
| D | Only a banner | Nothing breaks | Requires nothing |
| E | **Everything but setting one up, at once, with a short grace for those who are owners or administrators when this is built** | The app can lead to the one thing that is missing; nobody is locked out, since setting it up needs only the session they have | An instance's owners must act within the grace |
| F | Only the sensitive (`fresh`) routes | Mail keeps working | A password still reads every mailbox its owner is a member of |

## Decision

Options B and E, all proposed. Four questions are the lead's; each has the option this record recommends, and the decisions below follow it.

### Questions only the lead can answer

1. **Who must have one?** (a) **Owners and administrators** (recommended): they manage accounts, so one password must not reach everyone's. (b) Everyone. (c) Owners only. Members can always choose one; a switch that requires it of everyone is left to a later record. *Answered on 2026-11-30: as recommended, (a), owners and administrators.*
2. **What counts?** (a) **The authenticator app** (recommended), Option B. (b) The app or a passkey, Option A, accepting that the password still opens the account. (c) Option C, which needs a record of its own for refusing a password. *Answered on 2026-11-30: as recommended, (a), the authenticator app.*
3. **How long a grace?** (a) **Seven days for a person who is an owner or administrator when this is deployed, and none for anyone after** (recommended): the setup owner, a person made an administrator or owner later, and a person who used a recovery link set it up in the session they already have. (b) Fourteen days. (c) No grace for anyone. *Answered on 2026-11-30: as recommended, (a), seven days for those who hold the role when it is deployed, none for anyone after.*
4. **During the grace, are the sensitive routes refused already?** (a) **Yes** (recommended): every route marked `fresh`, and Better Auth's own sensitive endpoints but those that set up a second step, because fresh proof for such a person is the password again. (b) No: only after the grace. *Answered on 2026-11-30: as recommended, (a), yes.*

### What the guard does

5. **The rule.** A person *must have a second step* when their instance role is one question 1 names. They *have one* when `user.twoFactorEnabled` is true (question 2). A person who must and does not is *held* once their grace has ended, or has none.
6. **A held person reaches only the way to set one up.** The guard answers every API route with 403 and the code `SECOND_STEP_REQUIRED`, except: `GET /api/v1/me`, `GET /api/v1/config`, `GET` and `PUT /api/v1/me/choices`, and Better Auth's endpoints (`/api/auth/*`), where the before-hook lets through only what signing in, signing out, a person's own sessions and setting up the app need: the sign-in endpoints (`/sign-in/email`, `/passkey/generate-authenticate-options`, `/passkey/verify-authentication`, `/two-factor/verify-totp`, `/two-factor/verify-backup-code`), `/two-factor/enable`, `/two-factor/get-totp-uri`, `/get-session`, `/sign-out`, `/list-sessions` and `/revoke-session` (each still held to fresh proof where it is today). Every other Better Auth endpoint answers the same 403 for a held person. The check is the guard's last step before `authorize`, so a held person is told nothing about a mailbox. The exact list is the build's to pin in a test against the endpoints the installed Better Auth registers.
7. **In the grace**, with question 4 answered (a), a route marked `fresh` or `sensitive` answers 403 `SECOND_STEP_REQUIRED` instead of running, and so do `/two-factor/disable`, registering a passkey (`/passkey/generate-register-options`, `/passkey/verify-registration`), `/change-password` and `/change-email`; everything else works as today.
8. **Keys and connections.** A key for programs of a held person is refused on every call as a revoked one is, and works again once they have a second step; nothing is deleted. The assistant's connection (`mailboxDecision`) refuses a held person as the guard does.
9. **What stays strong.** A person who must have one cannot turn the app off: `/two-factor/disable` answers 403 `SECOND_STEP_REQUIRED` for them, also with fresh proof. Removing a passkey is allowed. When an owner lowers a person to `member`, the rule no longer applies to them and they may turn it off.
10. **The grace is stored.** A D1 migration (the next free number at build time) adds `second_step_grace` (`user_id` primary key referring to `user` with `on delete cascade`, `until`). It inserts a row for each owner and administrator without the app at the moment it runs, with `until` seven days later (question 3), and nothing else ever writes to it. A person with no row has no grace. The row is deleted when the person turns the app on.

### What changes around it

11. **Recovery.** A recovery link and the operator's path still take the account back to a new password alone (`redeemRecovery`, unchanged). For an owner or an administrator that means held at once: the first sign-in with the new password reaches only the way to set one up. The page that takes the new password says so before it is used.
12. **The setup owner.** After `POST /api/setup/owner` and the first sign-in, the app goes straight to setting up the app; the instance is held until then like any held person, so the first owner cannot make a mailbox or invite anyone first.
13. **Making someone an owner or administrator** is refused with 409 `SECOND_STEP_FIRST` unless that person already has the app. An invitation for an administrator stays possible: the invited person accepts with a password and is held until they set it up (decision 12's path). This keeps an owner from giving power to an account that a password alone opens.
14. **The app leads.** On `SECOND_STEP_REQUIRED` the app opens "Sign-in and security" with one line above the authenticator app: what is missing and why, in its own words, and nothing else is offered but signing out. In the grace the mailbox list shows one line with the date the grace ends and a link to the same page. `GET /api/v1/me` gains `security.required` (yes or no) and `security.graceUntil` (a time or `null`), so the app never decides who is held.
15. **What is recorded.** Turning the app on and off is recorded as today. A refusal with `SECOND_STEP_REQUIRED` is not written to the audit log (it would fill it with one person's every request); it is logged once per request through `packages/platform/log.ts` with the person's opaque id and the route's pattern.

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B3: sign-in and step-up | Someone who knows or guessed an owner's or administrator's password, from any browser | Decisions 5 to 7: a session of a held person reaches only the setup path; in the grace no sensitive route; decision 9 | In the Workers runtime: an owner without the app after the grace gets `SECOND_STEP_REQUIRED` on a mailbox route, the people routes, a recovery link, an invitation, keys and every Better Auth endpoint outside the list, and can turn the app on and is then served; in the grace a `fresh` route is refused and a read is served; an owner with a passkey and no app is held (finding 2); an owner cannot turn the app off; a member is never held. Each fails with its check taken out |
| B3: the setup owner and recovery | The operator, or a person with a recovery link | Decisions 11 and 12 | The first owner is held until the app is on; a recovered administrator is held at once and has no grace row |
| B4: who manages | An owner who raises someone | Decision 13 | Raising a person without the app is refused with `SECOND_STEP_FIRST` and changes no role |
| B5: keys and the assistant | A program with a held person's key | Decision 8 | A key of a held owner is refused on an MCP call and served again after the app is on; the assistant's connection is refused |
| B7: the setup token | The operator | Unchanged: the setup token makes an owner who is then held | The operator's recovery call still works for an owner without the app |

What stays possible, and is accepted: during the grace, a person who knows an owner's password can still read that owner's mailboxes (question 4 holds back only the sensitive routes), and can set up their own authenticator app on the account, which is what a held person may do by design. The grace is short for this reason; question 3's option (c) removes it.

## Persisted formats, routes and names (rule D12)

- The table `second_step_grace` with `user_id` and `until` (one D1 migration, additive).
- The codes `SECOND_STEP_REQUIRED` (403) and `SECOND_STEP_FIRST` (409).
- `security.required` and `security.graceUntil` in the answer of `GET /api/v1/me`.
- No route is added.

## What is not decided here

- Requiring a second step of members, or a switch for it per instance.
- Option C: a passkey-only account whose password is refused or removed.
- How a session records the method it was made with, which would let a passkey count by itself.
- Hardware keys as a second step beside the app.

## Consequences

- [Sign-in and access](../auth-and-access.md), section 2, gains: "Owners and administrators must have the authenticator app; until they do, they can only set it up." Its line "A passkey satisfies the second step by itself" is made exact: a passkey sign-in needs no code, and the account's password does unless the app is on.
- [Status](../status.md): the gap closes when this is built, and section 1 gains the row of the test above; section 2 of `podbay-security` moves "nobody is required to have a second step" out of B3's open items.
- An instance whose owners never set up the app stops serving them mail after seven days. The release notes of the version that carries it say so first.
- The work comes in the usual order: the rule as a pure function of the role, the flag and the grace, with unit tests; the migration; the guard, the Better Auth hook and the key check, with tests in the Workers runtime; the app's line and page; a browser test (an owner without the app is led to set it up and can then read mail); the documents.

## Triggers

Look again when one of these is true:

- Better Auth gives a session the method it was made with: a passkey could count alone.
- An owner is locked out by the rule and recovery could not bring them back.
- Members are found signing in with reused passwords.

## Sources

- Issue [#15](https://github.com/cloudhal-dev/podbay/issues/15) (no comment).
- Better Auth 1.7.28 as installed: `better-auth/dist/plugins/two-factor/index.mjs` (`signInPaths`, `readSignInTwoFactorState`, the after-hook that asks for a code only when `twoFactorEnabled` is true), `@better-auth/core/dist/types/init-options.d.mts`.
- The repository at a51d239: `workers/auth/options.ts`, `workers/auth/fresh.ts`, `workers/auth/recovery.ts`, `workers/auth/middleware.ts`, `workers/auth/route-table.ts`, `workers/auth/authorize.ts`, `workers/auth/keys.ts`, `workers/routes/account.ts`, `workers/routes/recovery.ts`, `packages/contract/rights.ts`, `app/routes/security.tsx`; [sign-in and access](../auth-and-access.md), sections 2 and 3; [status](../status.md), the gaps of section 3.
