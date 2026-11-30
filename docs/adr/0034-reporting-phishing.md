# ADR-0034: Reporting phishing marks the message for everyone in the mailbox, files it in Spam, and sends nothing anywhere

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#55](https://github.com/cloudhal-dev/podbay/issues/55)
- Builds on: [ADR-0021](0021-remote-images-shown-for-a-sender.md) (remote images shown for a sender), [ADR-0008](0008-rules-for-incoming-mail.md) (blocked senders).
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. No platform fact is relied on: nothing in this record reaches the platform but the mailbox's own database. Nothing of this record is built.

## Context

A message's menu offers "Report spam". The [roadmap](../roadmap.md) (section 4, row 1) left "report phishing" out when the menu was built, because it needs the server. A person who sees a message that pretends to be someone else (a bank, a colleague, the instance's own sign-in page) has no way to say so that differs from spam, and nothing warns the next member of a shared mailbox who opens it.

Issue #55 asks for a short decision on what reporting phishing does in a self-hosted mailbox with nobody to report to: at least it files the message in Spam, marks it as reported so that it is shown with a warning wherever it is opened again, and offers to block the sender; links and remote images of such a message stay off until the reader insists; the other members of a shared mailbox see the mark; and nothing is sent anywhere outside the account because of a report.

It is a decision because it adds columns to the mailbox's database, routes, a field on the answer for a message and an option of the one renderer of mail HTML (boundary B2).

## Findings

- **Report spam** is a move to Spam: `reportSpam` in `app/hooks/useConversationActions.ts` makes a deed of the mailbox (`POST …/bulk`, `mailbox.write`) with Undo for an hour, from the list, the open conversation and a message's own menu (`MessageHeader.tsx`, `EmailPanel.tsx`). A move ends a snooze (ADR-0010). Nothing marks a message as reported.
- **Links.** The renderer keeps a link and gives it `target="_blank"` and `rel="noopener noreferrer nofollow"` (`sanitizeMailHtml` in `app/lib/mail-html.ts`); the frame is sandboxed and runs no script of the message. There is no way today to show a message with its links off. The frame's one script is the sizing script with its hash in the page's policy (`modules/mail/shared/mail-frame.ts`), so a link cannot be made to ask before it opens; it can only be taken out.
- **Remote images** stay out until "Show images" for one message in one tab, or until the sender is on the mailbox's list (ADR-0021); `imagesShownFor` in `modules/mail/shared/image-senders.ts` is false in Spam and is asked again where a message is: a message moved out of Spam by "Not spam" shows its listed sender's images again.
- **Blocking** is by the address in `From` (`blockedSenderOf`, ADR-0008, decision 4), and needs `mailbox.manage`. A message that pretends to be someone else may carry that someone's real address: at a domain without a strict DMARC policy, `From` can be written by anyone whose envelope passes SPF or DKIM (`runtime.email.unauthenticated_rejected`, as ADR-0021 records). Blocking that address would send the real sender's next mail to Spam.
- **What leaves the account.** Every request the Worker can make off the machine is named in `OUTWARD` (`scripts/checks/outward.ts`, `pnpm static outward`), and only one function calls the send binding (`durableObject/leaving.ts`, `pnpm static sender`).
- **The open app is told** of a change by four counters (ADR-0013, `LIVE_KINDS` in `modules/mail/shared/live.ts`); a change to a message counts as `mail`.

## Options

Where the mark is kept:

| | Option | For | Against |
|---|---|---|---|
| A | **On the message's row: when and by whom** | Follows the message wherever it is moved; read with the row; deleted with it | Two columns |
| B | A label | No migration | Labels are people's own and can be renamed or deleted, and do not reach Spam (ADR-0007) |
| C | A rule of the mailbox | Applies to later mail | A report is about one message; what should happen to later mail is the block of decision 8 |

What happens to the sender:

| | Option | For | Against |
|---|---|---|---|
| D | **An owner is offered to block the address, not ticked, and told what it may cost** | What the issue asks; nothing changes for later mail without a choice | One more question in the dialog |
| E | The address is blocked by the report | One step | A forged `From` would send the real sender's mail to Spam; a member who may not change rules would change them |
| F | Nothing | Simple | The issue asks for the offer |

Links of a reported message:

| | Option | For | Against |
|---|---|---|---|
| G | **Taken out, the text kept, until the reader turns them on for this message in this tab** | Nothing in the frame can be followed; works with the frame as it is | The reader cannot see where a link went without turning links on |
| H | Kept, with a question before one opens | The reader sees what was linked | Needs a script of the app in the frame or a page between, neither of which exists; a new path for a stranger's address |

## Decision

Options A, D and G. Every decision is proposed.

1. **"Report phishing"** is in a message's own menu, under "Report spam", and in the More menu of an open conversation for the message open last. It acts on one message.
2. **Reporting does two things, in one call to the mailbox:** it marks the message, keeping the time and the reporting person's user id in `emails.phishing_reported_at` and `emails.phishing_reported_by`, and it moves the message to Spam, as "Report spam" does, ending a snooze. The note says "Reported as phishing and moved to Spam." It has no Undo: the mark is taken off only by decision 7. A message already marked is not marked again.
3. **The mark follows the message.** "Not spam" and every move keep it; deleting the message for good deletes it with the row.
4. **Wherever the message opens, it is shown with a warning**: a bar above it, in the app's colour for danger, that says it was reported as phishing and when, that its links and pictures are off, and in one sentence what phishing is. A line of the list and of search results carries a mark named "Reported as phishing". The warning is drawn by the app from the field `phishing` of the answer (`{ "at": <time> }`); nothing of the message decides it.
5. **Links stay off until the reader insists.** `sanitizeMailHtml` gets a second option, `links`: when it is false every `<a>` loses `href`, `target` and `rel` and keeps its text, and an `<area>` is taken out. A message whose answer carries `phishing` is rendered with `links: false` and `allowRemote: false`. The bar offers "Turn on links and pictures", which asks first in the app's own dialog; yes turns both on for this message, in this tab, until it is closed, and is kept nowhere.
6. **Pictures stay off even for a sender whose images are always shown.** `imagesShownFor` takes the mark as well and is false for a reported message, wherever it is; the Worker never puts `remote_images: "sender"` on one, and neither "Show images" nor "Always show images from this sender" is offered on it. Decision 5's question is the only way to load them.
7. **Rights.** Reporting needs `mailbox.write`, as moving to Spam does: an owner or a sender, not a reader. Taking the mark off ("Not phishing", on the warning bar) moves nothing and needs `mailbox.manage` (*question 1*). Both are written to the audit log with the mailbox and the person, never an address, a subject or the message's id.
8. **The offer to block.** The dialog of the report asks an owner of the mailbox, and only an owner, whether to block the sender's address too, not ticked, with one sentence: a message that pretends to be someone else may carry their real address, and blocking it sends their real mail to Spam. Ticked, it calls the route that blocks a sender today, which decides the right as it does now. Nobody else is offered it.
9. **Everyone in the mailbox sees the mark.** It is on the row, so every member's answer for the message carries it, and the change counts as `mail` for the open apps. Who reported it is not shown in the app; it is kept for the audit log (*question 2*).
10. **Nothing leaves the account.** A report sends no mail, calls no service of the platform or of anyone else, and makes no request to any host. No `OUTWARD` entry and no caller of the send binding is added.
11. **Routes**, each in `workers/auth/route-table.ts`: `POST …/emails/:emailId/phishing` (`mailbox.write`) reports; `DELETE …/emails/:emailId/phishing` (`mailbox.manage`) takes the mark off. Neither takes a body. No tool of the assistant or of MCP calls them, and what a tool answers about a message is not changed by this record.

### Questions for the project lead

1. **Who may take the mark off?** (a) **An owner of the mailbox** (`mailbox.manage`) (recommended: the mark protects every member, and a sender who was fooled should not be able to clear it for the others); (b) anyone who may report (`mailbox.write`); (c) the person who reported it, and an owner. *Answered on 2026-11-30: as recommended, (a), an owner of the mailbox.*
2. **Do members see who reported it?** (a) **No; the time only, and the audit log keeps the person** (recommended: the warning is about the message, not about a colleague); (b) yes, "Reported by Ayşe on …". *Answered on 2026-11-30: as recommended, (a), no.*

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B2: what a message makes the browser contact or open | A stranger: every link and remote address in the body | `links: false` and `allowRemote: false` from the field (decisions 5 and 6); `imagesShownFor` with the mark | Unit: with `links: false` no element of the result has `href`, for `http:`, `https:`, `mailto:`, `javascript:`, `data:`, a relative address, `<area>`, an SVG `<a>` with `xlink:href`, and a link wrapped around an image; with `links: true` the result is as today. `imagesShownFor` is false for a reported message of a listed sender in the Inbox. Browser (`pnpm e2e`): a reported message of a listed sender, moved back to the Inbox, loads nothing (the proxy records no request); pressing the text of a link opens no window (the fixtures record none); after the question, the link opens and the image loads; after a reload both are off again. Each fails without its line |
| B4: per-mailbox authorisation | A signed-in person: the message in the path | The route table and `authorize` | 404 to a non-member and to an administrator without a membership on both routes; 403 to a reader on `POST`, and to a sender on `DELETE`; a message of another mailbox is 404; the mark is in the answer read by a second member |
| B6 and B10: nothing leaves | Anyone who may report | Decision 10 | In the Workers runtime the send binding of the tests records no call after a report and a block; `pnpm static outward` and `pnpm static sender` pass with no new entry |
| B1: the sender's claim | A stranger: the `From` address | The block is offered, not made (decision 8), and only to an owner | A sender's report blocks nothing; an owner's report with the box left unticked blocks nothing |

What remains: a reader can still turn links on and be fooled; the warning and the question are what stand in the way. A message reported in one mailbox says nothing in another mailbox of the same instance.

## Persisted formats, routes and names (rule D12)

- The columns `emails.phishing_reported_at` and `emails.phishing_reported_by`, by one migration of the mailbox's database (the next free number at build time; today's last is `22_recipient_names`). Nothing is rewritten.
- The routes `POST` and `DELETE …/emails/:emailId/phishing`.
- The field `phishing` (`{ "at": <time> }`) on a message's answer and on a line of a list.
- The option `links` of `sanitizeMailHtml`.
- Two audit actions, for reporting and for taking the mark off.

## What is not decided here

- Reporting a whole conversation, or many from the list.
- A search for reported messages (`is:phishing`).
- Telling the assistant and MCP that a message was reported.
- Anything that learns from reports (phase B, with spam scoring).
- Sending a report to anyone: a provider, the platform, the sender's domain. If that is ever wanted it is a new record, because it would be mail leaving with nobody pressing Send.

## Consequences

- The message menu gets one more line, the list one more mark, and the renderer one more option, which goes through `test/unit/content-policy.test.ts` with the rest of it (hard rule 5).
- The roadmap's "Still left out: report phishing" closes when this is built; section 2 of `podbay-security` adds the option to B2.
- The work comes in the usual order: the renderer's option and `imagesShownFor` with their unit tests; the migration, the routes and the field, with tests in the Workers runtime; the app (menu, dialog, bar, mark on the line); the browser tests; the documents.

## Triggers

Look again when one of these is true:

- A reported message is found to have loaded a remote resource or opened a link without the question.
- The platform's authentication statement is shown (issue [#28](https://github.com/cloudhal-dev/podbay/issues/28)): a failed DMARC result may be shown in the warning, and the offer to block may say whether the address was proven.
- People ask for reports to be sent somewhere.

## Sources

- Issue [#55](https://github.com/cloudhal-dev/podbay/issues/55); [roadmap](../roadmap.md), section 4, row 1.
- The ledger: `runtime.email.unauthenticated_rejected`.
- The repository at 55dcb3a: `app/lib/mail-html.ts` (`sanitizeMailHtml`, `mailContentPolicy`), `app/hooks/useConversationActions.ts` (`reportSpam`), `app/components/email-panel/MessageHeader.tsx`, `app/components/EmailPanel.tsx`, `modules/mail/shared/image-senders.ts` (`imagesShownFor`), `modules/mail/worker/lib/remote-images.ts`, `modules/mail/shared/rules.ts` (`blockedSenderOf`), `modules/mail/shared/live.ts`, `modules/mail/shared/mail-frame.ts`, `workers/auth/route-table.ts`, `scripts/checks/outward.ts`.
- [ADR-0007](0007-places-and-labels.md); [ADR-0008](0008-rules-for-incoming-mail.md), decisions 4 and 7; [ADR-0010](0010-snooze-and-mute.md); [ADR-0013](0013-the-mailbox-tells-the-open-app.md); [ADR-0021](0021-remote-images-shown-for-a-sender.md), decisions 3 to 6.
