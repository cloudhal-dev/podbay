# ADR-0044: A picture put into the text of a message leaves as a part of the message that the text points to

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#99](https://github.com/cloudhal-dev/podbay/issues/99)
- Takes up: [ADR-0011](0011-drafts-keep-their-files.md) (a draft keeps its files) and [ADR-0028](0028-an-attached-picture-can-be-looked-at.md) (which kinds of picture the app draws, and how it checks their bytes).
- Sources: read on 2026-11-30 on `main` at a51d239 and listed at the end. Six platform facts are relied on; four were in the [ledger](../cloudflare/ledger.json) and were read again today, two are added by this record, and one of those holds a part that needs verification. Nothing of this record is built.

## Context

A person writing a message cannot put a picture into its text, and a pasted picture is lost without a word. The issue (seen at `d3496fe`, and the same on `main`) found that the editor loads the image extension but nothing puts a picture there, no code of the app reads the clipboard, a picture dropped on the window becomes an attached file, and reading already shows pictures that belong to a received message's text. It asks for a decision on how such a picture leaves (a part of the message that the text points to, never a remote address and never data written into the markup), which kinds and sizes are taken, and how it counts against the limits of a message's files; and for pasting, dropping and choosing, an honest refusal, drafts, answers and forwards, a text for people who do not see it, the kind read from the bytes, and tests at two tiers.

The issue has no comment; nothing here is decided by the lead yet.

It is a decision because it changes what a draft's file is and what the send routes accept (boundary B6), adds a check of bytes in the Worker (B2), and fixes markup other programs read.

## Findings

### The repository

- **Files of a draft** (ADR-0011; `modules/mail/worker/routes/drafts.ts`): declared first, so the limits are asked before a byte travels, then uploaded as a stream of exactly the declared length; a forward's files are copied inside the account (`…/attachments/copy`). Their rows already have `content_id` and `disposition`; a declared file is always `attachment` with no content id (`modules/mail/worker/durableObject/drafts.ts`).
- **Leaving** already hands the service `disposition: "inline"` and the `contentId` of a row that has them (`leaving.ts`); the adapter sends an inline part without a content id as an ordinary attachment (`email-sender.ts`).
- **The limits** (`modules/mail/shared/sending-limits.ts`): 25 MiB for the message, 18 MiB of files on disk, 32 files.
- **What Podbay's reader shows** of a message's own pictures (`app/lib/inline-images.ts`): parts marked `inline` with a content id, of a kind `isShowableImage` names (PNG, JPEG, GIF, WebP, AVIF, BMP; never SVG), at most 2 MiB each and 8 MiB together, put into the frame as `data:` addresses from bytes the app fetched; `app/lib/mail-html.ts` takes out a `cid:` that is not resolved.
- **Bytes checked by their beginning** (ADR-0028, decision 4; `app/lib/pictures.ts`): each kind by its own signature, the type the app's own word.
- **What a message starts with** (`app/hooks/useComposeForm.ts`, `app/lib/utils.ts`): an answer and a forward quote the earlier message as escaped plain text, so its pictures are not in the quote today; a forward carries its files by `carryFiles`.
- **The Worker never reads a message's HTML** before it is sent; it checks its size only (`modules/mail/worker/lib/outgoing.ts`).
- **The page's policy** (`shared/security-headers.ts`): `img-src 'self' data: blob: https:`. The writing window is part of the page, not a frame, so it runs under the page's policy; `https:` is there for the frame's remote pictures, and the editor in the page would load a remote picture put into it.
- **A signature's pictures** may be remote addresses: a signature's HTML is cleaned by DOMPurify, which keeps them, and ADR-0022 did not decide pictures in a signature (`app/lib/signatures.ts`).

### The platform

- An attachment is `{ content, filename, type, disposition, contentId? }`, `disposition` being `"attachment"` or `"inline"` (`runtime.send_email.attachments`).
- The service's example puts a picture in the text "using Content-ID references": `<img src="cid:…">` with a part whose `disposition` is `inline` and whose `contentId` is the same (`runtime.send_email.inline_parts`, added). **How the service arranges the parts** (whether the text and its pictures go in one `multipart/related` part) and whether it checks that a reference names a part are not documented: **needs verification** on Cloudflare's network.
- A message carries at most 32 entries in `attachments`, inline parts among them, and 25 MiB in all (`limit.email.attachments_count`, `limit.email.outbound_size`).
- `HTMLRewriter` parses HTML inside a Worker (`runtime.html_rewriter`, added).
- `bucket.get(key, { range })` reads the start of an object only (`runtime.r2.get.range`).

## Options

Where a picture's bytes travel:

| | Option | For | Against |
|---|---|---|---|
| A | A remote address (the picture served by Podbay) | Small messages | Every reading tells Podbay's host who read it and when; it needs a public route to a mailbox's bytes; the issue rules it out |
| B | `data:` in the markup | One piece | Many programs refuse or strip it; the issue rules it out |
| C | **An inline part of the message, which the text names by `cid:`** | The form mail has for it; the service takes it; Podbay's reader already shows it | The text and its parts must agree, and the Worker must check that they do |

Where the kind of a picture is decided:

| | Option | For | Against |
|---|---|---|---|
| D | In the browser only | The check of ADR-0028 exists there | A request made by hand passes; the issue asks that what leaves be checked |
| E | **In the Worker, from the first bytes in the bucket, with the same rule the app uses** | Holds for every client; the stored type is Podbay's word | One read of the bucket's first bytes per picture |

## Decision

Options C and E, all proposed. Five questions are the lead's; each has the option this record recommends, and the decisions below follow it.

### Questions only the lead can answer

1. **Which kinds?** (a) **PNG, JPEG, GIF and WebP** (recommended): the kinds the programs mail is read in show most widely. (b) Every kind `isShowableImage` names, AVIF and BMP too. Never SVG either way. *Answered on 2026-11-30: as recommended, (a), PNG, JPEG, GIF and WebP.*
2. **How large?** (a) **At most 2 MiB for one picture and 8 MiB for the pictures of one message** (recommended): what Podbay's own reader draws, so a message shows in Sent as it was written. A larger picture is offered to be attached instead. (b) Up to the limits of the files (18 MiB together), with Podbay's reader showing a chip for what is larger. *Answered on 2026-11-30: as recommended, (a), 2 MiB and 8 MiB.*
3. **Answers and forwards.** (a) **Both carry the pictures of the earlier message's text, after the quoted text, in their order** (recommended), copied inside the account as a forward's files are; none from a message in Spam. (b) Only a forward. (c) Neither. *Answered on 2026-11-30: as recommended, (a), both.*
4. **The text for people who do not see it starts as:** (a) **the file's name without its extension, or "Picture" in the writer's language when a paste has no name** (recommended); the writer changes it. (b) Empty until the writer gives one. *Answered on 2026-11-30: as recommended, (a), the file's name or "Picture".*
5. **Is a picture re-encoded in the browser** (which takes out a photo's place and camera data, and changes its bytes)? (a) **No: it leaves as it was given, like an attached file** (recommended); the line beside the picture button says so. (b) Yes, every picture is drawn again as PNG or JPEG before it is uploaded. *Answered on 2026-11-30: as recommended, (a), no.*

### How it leaves

6. **A picture in the text is a file of the draft marked `inline`**, declared with `inline: true` on `POST …/drafts/:draftId/attachments`. The Worker makes its content id (128 random bits, written `<hex>@podbay.invalid`), stores it with the row, and answers with it. The text names it as `<img src="cid:<hex>@podbay.invalid" alt="…">`. Nothing of a request becomes the content id.
7. **The kind is read from the bytes** when the upload ends: the Worker reads the first bytes from the bucket and decides the kind by the rule of ADR-0028, decision 4 (one function, moved to `modules/mail/shared/` for the app and the Worker), within question 1's kinds. The row's type is set from that kind, never from the request. Bytes of no such kind remove the file and answer 415 `PICTURE_KIND`; a picture over question 2's size is refused at the declaration with 413 `PICTURE_TOO_LARGE`.
8. **It counts as a file**: in the 32 and the 18 MiB of the message's files, with question 2's limits within them. The app says how much room is left as it does for files.
9. **The Worker checks the text at the send** (and at a draft's save), reading every `<img>` and every `src` with `HTMLRewriter`: a `data:` or `blob:` source, and a `cid:` that names no inline part of the draft, refuse the request with 400 `PICTURE_SOURCE` and store nothing. A remote address is left as it is: the app never puts one in (decision 12), and a signature's remote pictures are not decided here.
10. **An inline part the text no longer names** is kept while the message is a draft, so the editor's Undo can bring the picture back, and is neither sent nor kept when the message is sent: the Worker leaves it out and deletes its bytes with the draft's other leftovers.
11. **The text part** of the message shows a picture as its text in brackets.

### Writing

12. **Three ways in, one way it lands.** A picture pasted into the text, dropped on the text, or chosen with a new button of the formatting bar ("Picture", after "Link") is uploaded as decision 6 says and placed where the cursor is; a file dropped elsewhere on the window is attached, as today. Pasted markup is cleaned before it reaches the editor: an `<img>` with a remote address is left out, and one with `data:` of question 1's kinds becomes an uploaded picture; the editor takes `<img>` only with a `cid:` of the draft.
13. **Nothing is lost in silence.** A paste or a drop that holds something the message cannot take (another kind, too large, over the limits, more than 32 files) says what was left out and why, in one line under the text; when it would fit as a file, the line offers "Attach it instead".
14. **The editor draws a picture from bytes it holds**: the file just uploaded, or the draft's part fetched through the attachment route and checked as ADR-0028 checks, shown as a `blob:` address that is revoked when the window closes. The editor's markup holds the `cid:` only, so a draft never holds a `blob:` address. The page's policy and the frame's are unchanged.
15. **The text for people who do not see it** is the `alt` of the picture (question 4), at most 250 characters, plain text. A picture selected in the editor has a small menu: "Describe" opens a dialog of the app with one field; "Remove" takes it out. A picture is selected with the arrow keys like a character and removed with Delete or Backspace.

### Drafts, answers and forwards

16. **A draft keeps its pictures** (ADR-0011): they are its files, so a draft opened in another browser has them and the editor fetches them as decision 14 says.
17. **Answers and forwards** (question 3): the pictures of the earlier message's text that Podbay's reader would draw are copied into the new draft inside the account, as `inline` with new content ids, each checked again by decision 7, and named after the quoted text, each with its file's name as its text. What does not fit is named and left, as a forward's files are.

### Reading

18. **The renderer does not change.** A message Podbay sent is read back as any message with pictures in its text: `inlineImages` takes its parts, the frame gets them as `data:`, and `mail-html.ts` takes out what is not resolved.

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B6: the outbound sender | A member who sends, or a program with a session: the HTML, the files, their declared types | Decisions 7 and 9: the kind from the bytes, every source checked | In the Workers runtime, with the send binding of the tests: a pasted PNG leaves as one inline part whose content id the text names, with the type read from its bytes; a file declared PNG whose bytes are an SVG or a page is refused with `PICTURE_KIND` and removed; HTML with `data:`, `blob:` or a `cid:` of no part is refused with `PICTURE_SOURCE` and nothing is stored or leaves; a part the text does not name is not sent; 32 files and 18 MiB hold with pictures counted. Each fails with its check taken out |
| B2: what the page draws | Bytes of a draft, also a stranger's copied by an answer or a forward | Decision 14: only checked bytes, as `blob:`; decision 12: no remote address in the editor | A browser test: a pasted picture is shown, sent and read back in the text in Sent; a paste of markup with a remote picture contacts no host and says what was left out; a copied picture whose bytes are not its kind is not drawn |
| B4: per-mailbox authorisation | A non-member, a reader | The routes and rights of ADR-0011, unchanged | Unchanged: a reader cannot declare a picture |
| B5: the assistant and MCP | A hostile message, through a model | Their draft tools add no file of any kind | Unchanged; a tool's HTML with a `cid:` of no part is refused by decision 9 when a person sends it |

What stays possible, and is accepted: a photo leaves with whatever data its file holds about where and with what it was taken (question 5); a signature's remote pictures still leave as remote addresses.

## Persisted formats, routes and names (rule D12)

- `inline: true` in the body of `POST …/drafts/:draftId/attachments`, and the content id in its answer.
- The form of a content id: 128 random bits in hex, `@podbay.invalid`.
- The rows' `disposition` `inline` and `content_id` are written for a draft's files for the first time; the columns exist. No migration.
- The codes `PICTURE_KIND`, `PICTURE_TOO_LARGE` and `PICTURE_SOURCE`.

## What is not decided here

- Pictures in a signature, and whether the Worker takes remote pictures out of what is sent.
- Making a picture smaller, cropping it, or setting its width in the text.
- Pictures from the assistant or from MCP.

## Consequences

- The `podbay-ui` skill's row "Files" and "The formatting bar" gain the picture; the B2 and B6 sections of `podbay-security` gain the checks of decisions 7 and 9; [status](../status.md) gains the rows of the tests.
- The service's arrangement of inline parts is verified on Cloudflare's network before this is called done, and the ledger entry is completed then.
- The work comes in the usual order: the byte rule moved to `modules/mail/shared/` and the source check, with unit tests; the declaration, the upload's check and the send's, with tests in the Workers runtime; the editor's picture, paste, drop, button, menu and words; answers and forwards; a browser test that pastes a picture, sends, and reads it back in the text; the documents.

## Triggers

Look again when one of these is true:

- A message with pictures sent by Podbay is found shown without them, or with them as attachments, in a common program.
- People ask for pictures larger than question 2 allows.
- The service documents how it arranges inline parts, or checks references itself.

## Sources

- Issue [#99](https://github.com/cloudhal-dev/podbay/issues/99) (no comment).
- Cloudflare, read on 2026-11-30 as `index.md`: the Workers API for sending (page dated 2026-11-24), the example "Email attachments" (2026-10-30), Email Service limits (2026-11-24), `HTMLRewriter` (2026-04-23), the R2 Workers API (2026-11-04). The facts are in the [ledger](../cloudflare/ledger.json): `runtime.send_email.attachments`, `runtime.send_email.inline_parts`, `limit.email.attachments_count`, `limit.email.outbound_size`, `runtime.html_rewriter`, `runtime.r2.get.range`.
- The repository at a51d239: `modules/mail/worker/routes/drafts.ts`, `modules/mail/worker/durableObject/drafts.ts`, `modules/mail/worker/durableObject/leaving.ts`, `modules/mail/worker/email-sender.ts`, `modules/mail/worker/lib/outgoing.ts`, `modules/mail/shared/sending-limits.ts`, `modules/mail/shared/attachment-risk.ts` (`isShowableImage`), `app/lib/inline-images.ts`, `app/lib/attachments.ts`, `app/lib/pictures.ts`, `app/lib/mail-html.ts`, `app/lib/signatures.ts`, `app/lib/utils.ts`, `app/hooks/useComposeForm.ts`, `app/components/RichTextEditor.tsx`, `app/components/editor/Toolbar.tsx`, `shared/security-headers.ts`; [ADR-0011](0011-drafts-keep-their-files.md), [ADR-0022](0022-more-than-one-signature.md), [ADR-0028](0028-an-attached-picture-can-be-looked-at.md).
