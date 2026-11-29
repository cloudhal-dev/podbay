# ADR-0028: An attached picture of a plain kind can be looked at in the app, when the reader asks

- Status: **Accepted**
- Date: 2026-11-29
- Decided by: Halil (@madraka), project lead, on 2026-11-29, as proposed ("Accept all", in the session where these records were written). The lead decided what to build on 2026-11-19 ([#120](https://github.com/cloudhal-dev/podbay/issues/120), comment 7017854560); this record proposes how, and what that decision left open.
- Proposed by: the coding agent, for issue [#120](https://github.com/cloudhal-dev/podbay/issues/120)
- Changes, when accepted: the [feature matrix](../feature-scope.md#3-feature-matrix), row "Attachments", which says "Download only".
- Sources: read on 2026-11-29 on `main` at 32b968b and listed at the end. One platform fact is relied on, and it is in the [ledger](../cloudflare/ledger.json). Nothing of this record is built.

## Context

A picture attached to a message is a chip with a name and a size; the only thing a person can do with it is download it. In the mail people know from Gmail and Google Workspace an attached image is shown under the message and opens on the screen, with a way to the next one and a button to download.

The project lead decided two things on 2026-11-19, asked in these words and answered "accepted":

1. "**Yes, for pictures of the plain kinds only** (the ones `isShowableImage` names; never SVG). A PDF is out of this issue and waits for a record of its own."
2. "**A picture is fetched when the reader asks to see it**, not when the message opens. Until then the chip stays as it is today."

Left open, in the lead's words: "where the picture is drawn (points 2 and 5 of the issue), the size limit (point 3), and whether 'download all' becomes its own issue (point 6). The feature scope says 'Download only' for attachments, so this needs its record before any code."

It is a decision because it changes a line of the feature scope that was written for safety, and it moves boundary B2: a stranger's bytes decoded in the reader's page.

## Findings

- **The kinds.** `isShowableImage` in `modules/mail/shared/attachment-risk.ts` takes the declared type, before any `;`, in lower case, and says yes only for `image/…` types on the short list served as they are: PNG, JPEG, GIF, WebP, AVIF and BMP. Never SVG. The declared type is the sender's claim.
- **The route.** `GET …/emails/:emailId/attachments/:attachmentId` (`mailbox.read`) serves these kinds with their own type, `nosniff`, `Content-Disposition: attachment` and `Cross-Origin-Resource-Policy: same-origin`. A file `attachmentRisk` names as harmful is refused to a GET with 409 and leaves only through the app's own POST.
- **Pictures a message embeds** are fetched by the app from that route and put into the mail frame as `data:` addresses, at most 2 MiB each and 8 MiB in a message (`app/lib/attachments.ts`, `app/lib/inline-images.ts`).
- **The page's content policy** has `img-src 'self' data: blob: https:` and `connect-src 'self'` (`shared/security-headers.ts`). Showing a picture from bytes the app fetched needs no change to it.
- **The app's dialogs** are Kumo's `LayerDialog` (rule D16).
- **The platform.** An inbound message, and so every file in it, is at most 25 MiB (`limit.email.inbound_size`).

## Options

Where the picture is drawn:

| | Option | For | Against |
|---|---|---|---|
| A | **In the page**: the bytes the app fetched, as a `blob:` address on an `<img>`, in the app's own dialog | An image element runs no script in any of these kinds, and SVG is not one of them. Keyboard, focus and a screen reader work as everywhere in the app. The policy already allows it | The page's own process decodes a stranger's bytes |
| B | In a sandboxed frame without same-origin rights, as the mail frame | A frame of its own for a stranger's content | The browser decodes the same bytes with the same decoder either way; whether a frame isolates a decoder flaw from the page is the browser's arrangement, not something Podbay can show. Focus, keys and sizing cross a frame boundary, which the mail frame shows is costly |

When a picture is fetched (decided: when asked), and how many are held:

| | Option | For | Against |
|---|---|---|---|
| C | Every picture of the message when the first is shown | Stepping is instant | A phone on mobile data fetches five photographs to see one |
| D | **The one shown, and each next one when it is stepped to** | Only what the reader asks for | A short wait at each step |

## Decision

Options A and D. Decisions 1 and 2 are the lead's; the rest is proposed.

1. **Decided:** pictures of the plain kinds only, the ones `isShowableImage` names; never SVG. A PDF waits for a record of its own.
2. **Decided:** a picture is fetched when the reader asks to see it, not when the message opens; until then the chip stays as it is today.
3. **Proposed: which files are offered.** A file gets "Show" beside "Download" when all of these hold: `isShowableImage` says yes for its declared type; `attachmentRisk` names nothing; it is at most 20 MiB; and the message is not in Spam. Any other file is the chip of today, unchanged.
4. **Proposed: the bytes are checked before they are drawn.** The app fetches them from the route that exists and reads their first bytes: they must begin as the declared kind does (PNG, JPEG, GIF, WebP, AVIF or BMP, each by its own signature). Bytes that do not, a size other than the row's, or a failed fetch draw nothing: the chip stays and says the picture cannot be shown, and "Download" is still there. The app makes the `Blob` with the type from its own list for that kind, never with a type the server or the sender gave.
5. **Proposed: drawn in the page**, as a `blob:` address on an `<img>` inside Kumo's `LayerDialog`. The address is revoked when the viewer closes, when the message closes, and when another message opens; nothing is kept in the browser's storage.
6. **Proposed: the viewer.** The picture fits the screen. The file name is shown as text, as the chip shows it, and is the picture's text alternative. "2 of 5" counts the message's pictures that decision 3 offers. Previous and Next, also by the arrow keys, step among them, each fetched when it is reached. "Download" goes the way the chip's goes. Escape and a Close button close it, and focus returns to the chip it was opened from. A phone pinches and pans as the browser does.
7. **Proposed: after a picture was shown**, its chip shows it small for as long as that message stays open, from the bytes already fetched. Nothing is fetched to make a small picture, and the Worker makes none.
8. **Proposed: Spam shows none.** In Spam every file is a chip, as today. A message moved out of Spam is offered as anywhere else. The bytes are Podbay's own, so showing tells no sender anything; the reason is the one risk left, a flaw in a browser's decoder, and Spam is where hostile files gather.
9. **Proposed: "Download all" becomes its own issue**, for the lead to file: a zip made in the browser is a dependency (B9), one made by the Worker is a route, and neither is needed to look at a picture.
10. **Proposed: nothing on the server changes.** No route, no stored form, no header and no content policy. The 2 MiB limit for embedded pictures and the mail frame stay as they are.
11. **Proposed: the feature scope's row** reads, when this is accepted: "Download, and pictures of the plain kinds looked at in the app when the reader asks; risky types flagged and held until the user acknowledges, enforced by the server".

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B2: attachments in the browser | A stranger: the bytes, the declared type, the name and the size of a file | The kind list, the risk check, the size, Spam (decision 3); the first bytes and the app's own type (decision 4); an image element, no frame, no script (decision 5) | Browser (`pnpm e2e`), the issue's proof: a message with two pictures, an SVG, a program and a picture over 20 MiB; the two are shown and stepped through, the other three are chips exactly as today, and the proxy records no contact. Also: nothing is fetched from the attachment route when the message opens; a file declared `image/png` whose bytes are an SVG or HTML is not drawn; in Spam no file offers "Show"; Escape closes and focus returns. Unit: the signature check for each kind and for bytes of another kind |
| B4: per-mailbox authorisation | A signed-in person | The route that exists and its right | Unchanged: the Workers-runtime tests of the attachment route stand |

What stays possible, and is accepted: a picture whose decoded size is very large can make the tab slow or end it. The frame of option B would not prevent that.

## Persisted formats, routes and names (rule D12)

None: no route, no stored form, no field, no header and no change to a content policy.

## What is not decided here

- PDFs and every other kind (decision 1).
- "Download all" (decision 9).
- Small pictures shown before the reader asks.
- Zooming beyond fitting the screen.

## Consequences

- The feature matrix's row "Attachments" changes when this record is accepted, and not before.
- A chip of a plain picture gets "Show"; the app gets one dialog.
- [Status](../status.md), the row on attachments, and B2 in `podbay-security` gain the viewer when it is built.
- The work comes in the usual order: the pure checks (which files are offered, the signatures) with unit tests; the viewer; the browser tests.

## Triggers

Look again when one of these is true:

- A PDF viewer is taken up, by its own record.
- People ask for pictures shown before they ask.
- A flaw in a browser's image decoder is published that reaches a page from an image element.

## Sources

- Issue [#120](https://github.com/cloudhal-dev/podbay/issues/120) and the lead's comment of 2026-11-19.
- The ledger: `limit.email.inbound_size`.
- The repository at 32b968b: `modules/mail/shared/attachment-risk.ts` (`isShowableImage`, `attachmentRisk`), `modules/mail/worker/router.ts` (the attachment routes), `app/lib/attachments.ts`, `app/lib/inline-images.ts`, `shared/security-headers.ts`, `docs/feature-scope.md`.
