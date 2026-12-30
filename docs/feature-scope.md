# Podbay: feature scope and phases

- Status: **Accepted** (2026-11-17, [ADR-0001](adr/0001-founding-decisions.md)). Companion to the [architecture](architecture.md), [sign-in and access](auth-and-access.md) and the [engineering rules](engineering-rules.md).
- The experience bar: **the mail experience people know from Gmail and Google Workspace.** A fast inbox, conversations, search that finds things, keyboard shortcuts, shared mailboxes, a layout that works on a phone. Podbay should feel that complete, in the user's own Cloudflare account.
- Podbay is an original work. It starts from Cloudflare's `agentic-inbox` reference app and builds everything else itself.

## 1. Original work only

| Allowed | Not allowed |
|---|---|
| Code written for Podbay | Code, database schema, test cases, UI text, translations, icons or images taken from any other mail product |
| Files copied from the seed, `cloudflare/agentic-inbox` (Apache-2.0), with their headers kept and each one listed in `copies.json` | A file or function ported "with changes" from a project under another licence |
| Open standards and public documentation as requirements (the mail RFCs, JMAP, Cloudflare's docs) | Dependencies under AGPL or GPL |
| Learning how good products behave by using them | Reading another product's source while writing the same part |

A feature is written down in Podbay's own words as a requirement and built from that. The engineering rules enforce this with a licence check on dependencies, the `copies.json` check and a pull-request checkbox (rule S17). This is an engineering rule, not legal advice; a short review by a licence lawyer before the first public release is worth its cost.

## 2. Phases

A complete mail product is large, and the seed is small (70 files, no tests). The scope is therefore ordered:

- **Phase A** is the standalone v0.1: the core mail experience, safe for more than one person.
- **Phase B** is the complete mail product, shipped in slices.
- **Phase C** is beyond mail. Whether to build it is decided after phase B. [ADR-0018](adr/0018-one-workspace-one-worker-many-modules.md) (accepted 2026-11-19) leaves room for it: a calendar, files, booking or administration would each be a module of the one Worker, off until an instance turns it on. It builds none of them and moves none of them forward.

## 3. Feature matrix

| Area | What Podbay delivers | Seed has it | Phase |
|---|---|---|---|
| Mailboxes | Personal and shared mailboxes with memberships; aliases; one address on several domains | A mailbox per address, no access control | A |
| Places and labels | Inbox, Starred, Snoozed, Sent, Drafts, Scheduled, Archive, Spam, Trash; any number of labels on a message ([ADR-0007](adr/0007-places-and-labels.md)). Snoozed holds a conversation until the time it comes back, and a conversation can be muted ([ADR-0010](adr/0010-snooze-and-mute.md)). Scheduled holds mail that was sent and has not left yet ([ADR-0016](adr/0016-outgoing-mail-waits-before-it-leaves.md)) | Inbox, Sent, Drafts, Archive, Spam, Trash | A |
| Conversations | Threading by message headers, with reply, reply all and forward | Yes | A |
| Compose | Rich text, attachments, several signatures of the mailbox with one for new messages and one for answers, chosen again while writing ([ADR-0022](adr/0022-more-than-one-signature.md)), addresses completed from mail sent ([ADR-0012](adr/0012-a-persons-choices-and-known-addresses.md)), a recipient's name typed beside the address, kept and offered again, never deciding where a message goes ([ADR-0024](adr/0024-a-recipients-name-beside-the-address.md)); a person's own templates, saved from what is written and put in from the writing window's menu ([ADR-0025](adr/0025-saved-texts-templates.md)); a send that can be taken back for a few seconds, and sending later at a time ([ADR-0016](adr/0016-outgoing-mail-waits-before-it-leaves.md), which moved scheduled send from phase B) | Rich text, attachments | A; follow-up reminders in B |
| Search | Full-text, words by their start, in each mailbox's own index ([ADR-0031](adr/0031-full-text-search-in-the-mailbox.md)), with a query grammar: phrases, exclusions, `from:`, `to:`, `subject:`, `has:attachment`, `is:unread`, `after:`, `before:`. While one types, the box offers the person's own past searches (kept in this browser only), the operators by name and known addresses as `from:` and `to:` ([ADR-0026](adr/0026-the-search-box-offers-suggestions.md)) | Substring match | A |
| Sender authentication | SPF, DKIM and DMARC results shown on each message; failures treated as suspicious | None | A |
| Spam | Authentication results, allow and block lists, Report spam and Not spam. The block list is built ([ADR-0008](adr/0008-rules-for-incoming-mail.md)): a blocked address or domain goes to Spam. Report phishing is built ([ADR-0034](adr/0034-reporting-phishing.md)): the message is marked for everyone in the mailbox, filed in Spam and opened with its links and pictures off; nothing is sent anywhere. The allow list is built since 2026-12-31 ([ADR-0035](adr/0035-an-allow-list-of-senders.md)): a trusted sender is one address, and its mail passes a block of the whole domain when the platform proved the domain | An empty Spam folder | A; scoring that learns per mailbox in B |
| Attachments | Download, and pictures of the plain kinds looked at in the app when the reader asks; risky types flagged and held until the user acknowledges, enforced by the server (ADR-0028) | Plain download | A |
| Original message | The raw message is kept and can be downloaded. Built on 2026-11-17 for mail that arrives from then on: shown as text, saved as a `.eml` file ([ADR-0015](adr/0015-the-original-message-is-kept.md)) | Not kept | A |
| Live updates | New mail appears without a refresh. Built on 2026-11-17: the mailbox tells the open app that something changed, and the app reads what changed as it always did ([ADR-0013](adr/0013-the-mailbox-tells-the-open-app.md)) | None | A; notifications while the app is closed in B |
| Sign-in | Password, passkeys, authenticator app, recovery, step-up ([sign-in and access](auth-and-access.md)) | Cloudflare Access only | A |
| Administration | Accounts, invitations, domains, mailboxes, memberships, audit log, exports | None | A |
| Figures | The instance's counts and its activity (the audit log's entries about the instance, by kind and day) for those who manage it; a mailbox's own figures for its members: received, sent (with automatic replies said apart), waiting and not sent, by UTC day for thirty days, with charts loaded only where they are shown ([ADR-0019](adr/0019-figures-in-the-administration-area.md), built on 2026-11-30). How full a mailbox is and bounced mail join them with their own records | None | A |
| Assistant | An agent panel that reads, searches and drafts with the user's rights, and never sends without confirmation | Yes, without per-user rights | A; limits and a usage view in B |
| MCP | AI tools connect with a key limited to chosen mailboxes, to read or to read and draft; they never send. Consent by OAuth with per-tool grants follows in phase B | Yes, without limits | A |
| Keyboard and mobile | Shortcuts for every common action; a phone layout | Partly | A |
| Languages | English and Turkish, with message keys everywhere | English and Turkish in the app; the Worker's own words are English | A; a wider list in B |
| Rules | Filters that sort incoming mail (skip the inbox, mark as read, star, label, Trash, Spam), blocked senders and an automatic reply while away: built on 2026-11-18 ([ADR-0008](adr/0008-rules-for-incoming-mail.md)). Since 2026-11-29 the automatic reply can answer only people the mailbox has written to ([ADR-0023](adr/0023-automatic-reply-to-known-addresses-only.md)). Forwarding and rejecting incoming mail, with a forwarding loop guard, stay in phase B | None | A; forwarding and rejecting in B |
| Contacts | An address book and notes on a conversation | None | B |
| Import and export | IMAP, mailbox archives, `.eml` and `.mbox` | None | B |
| Mail apps | JMAP (RFC 8620 and 8621) with app passwords, so mail apps that speak it can connect | None | B |
| Notifications | Installable app and push notifications | None | B |
| API and webhooks | Scoped API keys, a REST API, webhooks on new mail | None | B |
| List mail | One-click unsubscribe handling | None | B |
| Calendar, booking, files | Events with invitations, public booking links, file storage and sharing | None | C |

## 4. Design principles

What Podbay holds to, whatever the feature:

| Principle | Meaning |
|---|---|
| Your account, your mail | Everything runs and is stored in the user's own Cloudflare account. No Cloudhal service sees a message |
| No account credential inside | The Worker has bindings only. It never holds a Cloudflare API token |
| A mailbox is the unit | One Durable Object per mailbox: the unit of isolation, export and deletion |
| Managing is not reading | Administrators manage; they need an audited membership to read |
| Rules are checked by machines | Every rule in the [engineering rules](engineering-rules.md) has an automated check, from the first commit |
| Latest and stable | Current versions, pinned, kept current; no pre-release package in production without a written exception |
| Signed releases | Each version is built once, attested and signed, so any installer can verify it |
| One platform, fully tested | Cloudflare only. Fewer code paths, each one covered |
| The Cloudflare dashboard's design system | Kumo components, with the polish of the experience bar above |
| Open, nothing gated | Apache-2.0. No paid tier or licence key inside the product |

## 5. Out of scope, and why

- **Third-party mail providers, other databases and object stores, other hosts.** Each one multiplies code paths and tests, and breaks "entirely in your Cloudflare account".
- **Domain setup from inside the app.** It would need an account token inside the Worker. Setup is done by the user from the guide, or by an installer.
- **A self-updater.** It would need a source-control token and would rewrite the installation. Podbay ships signed releases instead.
- **Antivirus.** Podbay does not run a scanner. Risk flags stop one-click mistakes; they do not detect malware, and the docs say so.
- **IMAP and POP servers.** Not possible on the platform. JMAP in phase B is the route for mail apps.

## 6. Decisions

Accepted on 2026-11-17 and recorded in [ADR-0001](adr/0001-founding-decisions.md): Cloudflare only, JMAP in phase B, the original-work rule, and phase C decided after phase B.
