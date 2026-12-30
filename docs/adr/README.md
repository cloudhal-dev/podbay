# Architecture decision records

Decisions are immutable once accepted. A later ADR supersedes an earlier one; the earlier file gets a "Superseded by" line and nothing else changes.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-founding-decisions.md) | Founding decisions | Accepted, 2026-11-17 |
| [0002](0002-project-home.md) | Project home is podbay.cloudhal.com | Superseded by 0003 |
| [0003](0003-project-home-on-cloudhal-dev.md) | Project home is podbay.cloudhal.dev; nothing runs under cloudhal.com | Accepted, 2026-11-17 |
| [0004](0004-mcp-keys-first.md) | MCP clients use keys first; OAuth follows | Accepted, 2026-11-17 |
| [0005](0005-client-stack.md) | The client stays a single-page app on one JSON API; TanStack Start and Exact are not adopted now | Accepted, 2026-11-17 |
| [0006](0006-guidance-for-engineers-and-agents.md) | How engineers and coding agents are guided | Accepted, 2026-11-17 |
| [0007](0007-places-and-labels.md) | A message is in one place and carries any number of labels | Accepted, 2026-11-17 |
| [0008](0008-rules-for-incoming-mail.md) | A mailbox has rules for its incoming mail: blocked senders, filters, an automatic reply | Accepted, 2026-11-17 |
| [0009](0009-emptying-trash-and-spam.md) | Trash and Spam can be emptied in one step | Accepted, 2026-11-17 |
| [0010](0010-snooze-and-mute.md) | A conversation can be snoozed, and a conversation can be muted | Accepted, 2026-11-17 |
| [0011](0011-drafts-keep-their-files.md) | A draft keeps its files | Accepted, 2026-11-17 |
| [0012](0012-a-persons-choices-and-known-addresses.md) | A person's choices are kept with their account, and a mailbox remembers the addresses it has written to | Accepted, 2026-11-17 |
| [0013](0013-the-mailbox-tells-the-open-app.md) | The mailbox tells the open app that something changed, and nothing more | Accepted, 2026-11-17 |
| [0014](0014-acting-on-many-conversations.md) | One request acts on many conversations, and a list has an order a person chooses | Accepted, 2026-11-17 |
| [0015](0015-the-original-message-is-kept.md) | The original message is kept | Accepted, 2026-11-17 |
| [0016](0016-outgoing-mail-waits-before-it-leaves.md) | Outgoing mail waits before it leaves | Accepted, 2026-11-17 |
| [0017](0017-the-repository-opens-before-the-name-is-reviewed.md) | The repository opens before the name is reviewed (amends 0001, decision 8, and 0003) | Accepted, 2026-11-18 |
| [0018](0018-one-workspace-one-worker-many-modules.md) | One workspace, one Worker, many modules: the shape that leaves room for a suite | Accepted, 2026-11-19 |
| [0019](0019-figures-in-the-administration-area.md) | Figures in the administration area: an instance's counts, a mailbox's own figures, and charts by echarts | Accepted, 2026-11-20 |
| [0020](0020-the-language-the-assistant-answers-in.md) | The language the assistant answers in | Accepted, 2026-11-29 |
| [0021](0021-remote-images-shown-for-a-sender.md) | Remote images can be shown always for a sender, and the mailbox keeps the answer | Accepted, 2026-11-29 |
| [0022](0022-more-than-one-signature.md) | A mailbox has several signatures, one chosen for new messages and one for answers | Accepted, 2026-11-29 |
| [0023](0023-automatic-reply-to-known-addresses-only.md) | The automatic reply can answer only addresses the mailbox has written to (amends ADR-0008, decision 9) | Accepted, 2026-11-29 |
| [0024](0024-a-recipients-name-beside-the-address.md) | A recipient's name travels beside the address and never decides where a message goes | Accepted, 2026-11-29 |
| [0025](0025-saved-texts-templates.md) | A person keeps saved texts, templates, and puts one into a message | Accepted, 2026-11-29 |
| [0026](0026-the-search-box-offers-suggestions.md) | The search box offers past searches, the operators and known addresses while one types | Accepted, 2026-11-29 |
| [0027](0027-a-mailbox-that-fills-up.md) | A mailbox that fills up is seen, warns at 80 percent, and refuses new mail before it is full | Accepted, 2026-11-29 |
| [0028](0028-an-attached-picture-can-be-looked-at.md) | An attached picture of a plain kind can be looked at in the app, when the reader asks | Accepted, 2026-11-29 |
| [0029](0029-where-mail-rests-and-how-storage-is-named.md) | An instance chooses once where its mail rests, and storage is named by ids that say nothing | Accepted, 2026-11-30 |
| [0030](0030-inbound-mail-goes-through-a-queue.md) | Inbound mail is filed from a queue, and the mailbox keeps the record of what waits | Accepted, 2026-11-30 |
| [0031](0031-full-text-search-in-the-mailbox.md) | A mailbox searches its mail through a full-text index in its own database | Accepted, 2026-11-30 |
| [0032](0032-exports-and-deletion-an-owner-can-verify.md) | A mailbox is exported as one archive of standard files, and deleting it says what was removed | Accepted, 2026-11-30 |
| [0033](0033-a-senders-name-is-shown.md) | A sender's name is kept when mail arrives, shown beside the address, and never trusted | Accepted, 2026-11-30 |
| [0034](0034-reporting-phishing.md) | Reporting phishing marks the message for everyone in the mailbox, files it in Spam, and sends nothing anywhere | Accepted, 2026-11-30 |
| [0035](0035-an-allow-list-of-senders.md) | A trusted sender is an address whose mail the platform proved, and it overrides only Podbay's own judgement | Accepted, 2026-11-30 |
| [0036](0036-a-mailbox-answers-to-more-than-one-address.md) | A mailbox answers to more than one address: an alias is a row of the instance, and the platform's routing stays the deployer's | Accepted, 2026-11-30 |
| [0037](0037-delivery-bounce-and-complaint-events.md) | What happened to a sent message is read from the sending service's events, matched by its id, kept for each recipient | Accepted, 2026-11-30 |
| [0038](0038-one-message-written-at-a-time.md) | One message is written at a time, and the others wait in Drafts, one press away | Accepted, 2026-11-30 |
| [0039](0039-swiping-a-line-on-a-phone.md) | On a phone a line can be swiped to archive or delete it, as the person chose, with the button's Undo | Accepted, 2026-11-30 |
| [0040](0040-a-full-mailbox-what-the-platform-allows.md) | A full mailbox, as far as the platform allows: only deleting for good is promised at 100 percent (amends ADR-0027, decisions 3, 7, 9 and 11) | Accepted, 2026-11-30 |
| [0041](0041-a-second-step-is-required.md) | Owners and administrators must have a second step, and until they do they can only set one up | Accepted, 2026-11-30 |
| [0042](0042-a-recovery-address-outside-podbay.md) | A person may prove an address outside Podbay, and a link to choose a new password is mailed there | Accepted, 2026-11-30 |
| [0043](0043-a-default-text-style-for-new-messages.md) | A person chooses the font, size and colour their new messages start in, from short fixed lists | Accepted, 2026-11-30 |
| [0044](0044-a-picture-in-the-text-of-a-message.md) | A picture put into the text of a message leaves as a part of the message that the text points to | Accepted, 2026-11-30 |
| [0045](0045-the-release-manifest.md) | A release carries one manifest, in JSON, that installers read, attested and signed with the build | Proposed, 2026-11-30 |
| [0046](0046-a-persons-photo.md) | A person may have a photo, made small in their browser, kept in R2 and seen only on their instance | Proposed, 2026-12-28 |
| [0047](0047-storage-shown-is-what-is-kept.md) | The storage a mailbox shows is all it keeps, files in the bucket included, and the bar is only for the part with a limit (amends ADR-0027, decisions 1, 10 and 11) | Proposed, 2026-12-28 |
| [0048](0048-tools-say-nothing-of-authentication.md) | A tool answers a message's headers without those that state its authentication (amends ADR-0015, decision 21) | Proposed, 2026-12-28 |
| [0049](0049-the-api-names-a-mailbox-by-its-id.md) | The API names a mailbox by its id, and no address or word of mail is in a request's URL (amends ADR-0036, decision 13, and ADR-0029, decision 4) | Accepted, 2026-12-28 |
| [0050](0050-the-documentation-site.md) | The documentation site is built from `docs/` and served by a Worker of its own that holds only files | Proposed, 2026-12-31 |
