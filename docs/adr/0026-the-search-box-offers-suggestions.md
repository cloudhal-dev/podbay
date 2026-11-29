# ADR-0026: The search box offers past searches, the operators and known addresses while one types

- Status: **Accepted**
- Date: 2026-11-29
- Decided by: Halil (@madraka), project lead, on 2026-11-29, as proposed ("Accept all", in the session where these records were written). The lead decided what to build on 2026-11-19 ([#115](https://github.com/cloudhal-dev/podbay/issues/115), comment 7021147722); this record proposes how, and what that decision left open.
- Proposed by: the coding agent, for issue [#115](https://github.com/cloudhal-dev/podbay/issues/115)
- Sources: read on 2026-11-29 on `main` at 32b968b and listed at the end. No Cloudflare fact is relied on. Nothing of this record is built.

## Context

The search box searches when Enter is pressed and offers nothing while one types: not what was searched before, not the people the mailbox knows, not the operators. The grammar is strong (`from:`, `has:attachment`, dates), and a person has to know it or open the options.

The project lead decided three things on 2026-11-19, asked in these words and answered "accepted":

1. "**The person's own last searches are offered**: seen by that person only, never by another member of a shared mailbox, and they can be forgotten."
2. "**The operators are offered by name.**"
3. "**The mailbox's known addresses are offered as `from:` and `to:`.**"

Left open, in the lead's words: "where past searches are kept and for how long (the person's choices of ADR-0012, or this browser only), how many, and how they are forgotten (one, and all). It touches what is remembered about a person, so it needs its record before any code." The issue adds that "nothing is offered that the person could not find by searching", and that the box "stays a text field for someone who types on".

## Findings

- **The box** is a field in `app/components/Header.tsx` with a Clear button and Search options. Nothing in `app/` keeps searches.
- **The grammar** is `app/lib/search-parser.ts`: `from:`, `to:`, `subject:`, `in:`, `is:` (`unread`, `read`, `starred`, `muted`), `has:attachment`, `label:`, `before:` and `after:`, with quoted values. A search that names no place leaves out Spam and Trash ([status](../status.md)).
- **Known addresses** are completed by `GET …/known-addresses?q=` with the right `mailbox.write`: 1 to 64 characters, at most 8 answers, compared as text and never put into a pattern (ADR-0012, decisions 18 and 19). A reader is refused it.
- **A person's choices** hold closed values only; "No choice is free text" (ADR-0012, decision 2), and a change is at most 4 KiB.
- **The accounts database holds no mail** (`migrations/0002_index.sql`). A search is text a person typed about mail: it names correspondents (`from:ayse@example.com`) and words of messages.
- **The browser already keeps** a few things of a person's under keys of its own: the device's choices (`podbay.display`), the rail, folded labels for each mailbox, the notes on failed sends for each mailbox.
- **The address field** of the writing window is a text field with `role="combobox"` and a list (`app/components/AddressField.tsx`); Kumo has an Autocomplete and a Combobox.

## Options

Where past searches are kept:

| | Option | For | Against |
|---|---|---|---|
| A | In the person's choices (ADR-0012) | On every device | Free text in a document of closed values (ADR-0012, decision 2); text about mail in the database that holds none; a search about a mailbox outlives the membership and the mailbox, unless something cleans it, which deletion that deletes (S13) would require |
| B | In the mailbox's database, for each person | Gone with the mailbox | The mailbox must clean a person's rows when their membership ends; new routes for one convenience; the mailbox's database would hold what one member typed, beside what the others can read |
| C | **In this browser only**, for each account and mailbox | Nothing on the server: no route, no table, nothing another person can be given by any route; forgotten at sign-out | Not on a second device; whoever uses the browser profile while the person is signed in could see them, as they could see the mail |

## Decision

Option C. Decisions 1 to 3 are the lead's; the rest is proposed.

1. **Decided:** the person's own last searches are offered, seen by that person only, never by another member, and they can be forgotten.
2. **Decided:** the operators are offered by name.
3. **Decided:** the mailbox's known addresses are offered as `from:` and `to:`.
4. **Proposed: past searches are kept in this browser only**, under a key that names the account and the mailbox. Another account signed in on the same browser is offered none of them, and the app removes the entries of every other account when a person signs in.
5. **Proposed: what is kept.** A search is kept when it is run (Enter, or an offer chosen), as it was typed, trimmed, at most 200 characters; an empty one is not. The same text again moves to the top and is kept once. At most 10 for a mailbox; the eleventh pushes out the oldest.
6. **Proposed: for how long.** A past search not run for 30 days is forgotten when the box is next opened. Signing out forgets every past search of that account in this browser.
7. **Proposed: forgetting one and all.** Each offered past search has a "Forget" button, also reached from the keyboard (Shift+Delete on the highlighted offer). "Forget past searches" at the foot of the list, and in the settings' general tab, forgets all of them for this mailbox in this browser. Nothing on the server is asked or changed.
8. **Proposed: what is offered, and in which order.** While the box is empty and has focus: up to 5 past searches. While one types: past searches that contain what is typed (up to 5); then the operators whose name begins with the word being typed, each with a few words of what it does, and for `is:`, `in:` and `has:` their values from the parser's own list, and for `label:` the mailbox's labels the app already has; then, when the word begins with `from:` or `to:` and has 1 to 64 characters after it, up to 8 known addresses as `from:address` or `to:address`. Dates are not offered. The operators come from one list that the parser also reads, so the box never offers an operator the parser does not know; a unit test holds the two together.
9. **Proposed: the known addresses come from the route that exists**, with its right. A member who may only read is offered past searches and operators and no address, and the app does not ask. The app asks at most once at a time, after a pause in typing, and keeps answers in memory only.
10. **Proposed: the keyboard.** The box stays a text field: typing goes on as before, and Enter with no offer highlighted searches what is typed. Down and Up move through the offers; Enter chooses the highlighted one, which replaces the word being typed (or the whole text, for a past search) and does not search until Enter is pressed again, except a past search, which searches at once. Escape closes the list; Tab leaves the field without choosing. It is the combobox pattern of the address field, on Kumo's Autocomplete or Combobox where it fits (`podbay-ui`).
11. **Proposed: nothing is offered that searching could not find.** Past searches are the person's own text for this mailbox; operators are the grammar; known addresses are the addresses the mailbox has written to, which Sent holds (with the one exception ADR-0012 accepts: an address whose messages were deleted for good).

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| What is remembered about a person | Another person on the same browser; another member of the mailbox | Nothing is on the server (decision 4); entries are keyed by account and mailbox, removed for other accounts at sign-in and for this one at sign-out (decisions 4, 6) | Browser (`pnpm e2e`): a search run by one person is offered to them again and is not offered after another person signs in on the same browser; after sign-out none is offered; "Forget" removes one and "Forget past searches" all; no request leaves the browser for any of it |
| B4: per-mailbox authorisation | A member who only reads | The known-addresses route and its right, unchanged (decision 9) | Browser: a reader is offered no address and the app makes no request to the route; the Workers-runtime tests of the route (403 to a reader, 404 to a non-member) stand |
| The grammar | Nobody: a mismatch | One list of operators (decision 8) | Unit: every operator offered is one the parser reads, and every operator the parser reads is offered |

Each kind of offer has its browser test, as the issue asks.

## Persisted formats, routes and names (rule D12)

None on the server: no route, no table, no field. The shape of what the browser keeps is the app's own and no contract, as the browser's copy of the choices is (ADR-0012, decision 25).

## What is not decided here

- Past searches on a second device; they would need a home on the server and their own record.
- Offering words of the mail itself, or subjects, while one types.
- Offering dates.

## Consequences

- The search box gets a list under it; the settings' general tab gets one button.
- [Status](../status.md) gains one line: past searches stay in the browser they were made in.
- The work comes in the usual order: the operator list shared with the parser, with its unit test; the store in the browser; the list and the keyboard; the browser tests.

## Triggers

Look again when one of these is true:

- People ask for their past searches on another device.
- A past search is found offered to someone it did not belong to.
- The grammar gains an operator.

## Sources

- Issue [#115](https://github.com/cloudhal-dev/podbay/issues/115) and the lead's comment of 2026-11-19.
- The repository at 32b968b: `app/components/Header.tsx`, `app/lib/search-parser.ts`, `app/components/AddressField.tsx`, `app/hooks/useDisplay.ts`, `app/hooks/useUIStore.ts`, `app/hooks/useFoldedLabels.ts`, `app/lib/unsent-told.ts`, `app/lib/session.ts` (`signOut`), `app/services/api.ts` (the known-addresses calls), `workers/auth/route-table.ts`, `migrations/0002_index.sql`.
- [ADR-0012](0012-a-persons-choices-and-known-addresses.md), decisions 2, 18, 19 and 25.
