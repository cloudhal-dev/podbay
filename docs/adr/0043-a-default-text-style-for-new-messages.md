# ADR-0043: A person chooses the font, size and colour their new messages start in, from short fixed lists

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#77](https://github.com/cloudhal-dev/podbay/issues/77)
- Takes up: [ADR-0012](0012-a-persons-choices-and-known-addresses.md), decisions 2, 3, 4 and 25, which say how a person's choices are kept and which keys the document has.
- Sources: read on 2026-11-30 on `main` at a51d239 and listed at the end. No platform fact is relied on: fonts, the editor and the content policy are the browser's and the app's. Nothing of this record is built.

## Context

The formatting bar sizes and colours what is written, but every new message starts from the same style. The issue asks for a choice in the general settings, kept with the person's account like the other choices: a font from a short fixed list, a size, a colour, and a way back to the default. A new message and an answer start in that style; what leaves is literal markup with nothing of the app's theme, as the formatting bar already writes it; no font is loaded from another origin; and a browser test shows the choice in the markup of a message written after it.

The issue has no comment; nothing here is decided by the lead yet.

It is a decision for two reasons: it adds keys to the stored document of a person's choices, which ADR-0012 (decision 25) made sticky names, and it fixes the markup a message starts with, which other programs read.

## Findings

- **The choices.** A choice is one of a few values, "never free text" (`packages/contract/choices.ts`, `ChoiceRule`; ADR-0012, decision 2). Mail's table is `modules/mail/shared/mail-choices.ts`; `shared/choices.ts` joins it with the two that belong to no module in one written order, and `test/unit/choices.test.ts` pins the list. The Worker refuses a key or a value the joined table does not have and never acts on a choice (ADR-0012, decisions 3 and 11). The document is at most 4 KiB.
- **ADR-0012 and new keys.** Decision 25 fixed "the document's `v` and its ten keys" as sticky names. Reading is lenient and a stored key the running version does not know is kept, so a key can be added without a new `v`. Keys were added since by the records of the features that needed them: `order` (ADR-0014) and `undoSeconds` (ADR-0016). So the mechanism needs no change to ADR-0012; each new key is a sticky name that a record names, as here.
- **The formatting bar** (`app/components/editor/Toolbar.tsx`) offers four sizes ("Small" 13px, "Normal" as no size at all, "Large" 18px, "Huge" 26px), seven text colours as hex numbers, six highlights, and no font. It writes literal values, "never a token of the app's theme". The editor has the text-style package's `TextStyle`, `FontSize` and `Color` (`app/components/RichTextEditor.tsx`); the same package, at the pinned 3.35.0, also exports `FontFamily`, so a font needs no new dependency.
- **What a message starts with** (`app/hooks/useComposeForm.ts`): an empty paragraph, then the signature's block (`data-signature`, ADR-0022), then for an answer the quoted text, which is the earlier message as escaped plain text inside a `blockquote` with its own grey colour (`buildQuotedReplyBlock` in `app/lib/utils.ts`). A draft opened again keeps the signature it has.
- **The page's policy** allows fonts from the app's own origin and `data:` only (`font-src 'self' data:` in `shared/security-headers.ts`), and style attributes (`style-src 'unsafe-inline'`, there for a message's own styles). A font named in a style is looked up on the device and fetches nothing.
- **Dark mode.** The editor sits in the page, which may be dark; a message keeps the colours its sender gave it. A dark colour chosen for text is hard to read on a dark editor; the bar's colours have the same effect today.

## Options

How the style reaches a message:

| | Option | For | Against |
|---|---|---|---|
| A | Marks on the text, as the bar sets them while typing | The editor's own mechanism | Every run of text carries a `span`; pasted text and text after "remove formatting" fall back to no style; the default is then not a default but a habit of the editor |
| B | **One block around the whole message, with the three properties in its `style`, kept by the editor and the draft** | One element, literal values, the same in every program; what is inside inherits it; a draft keeps the style it began with | A new block the editor must keep, like the signature's |
| C | A block added only when the message is sent | Nothing in the editor | What the person sees while writing is not what leaves, and a draft sent later takes a style it was not written in |

## Decision

Option B, all proposed. Three questions are the lead's; each has the option this record recommends, and the decisions below follow it.

### Questions only the lead can answer

1. **Which fonts?** (a) **Five, each a list of fonts that common devices have and ending in a generic family** (recommended; decision 5). (b) Three: sans serif, serif, fixed width. *Answered on 2026-11-30: as recommended, (a), five.*
2. **Does the formatting bar gain a font menu from the same list?** (a) **Yes** (recommended): otherwise a person who chose a font for every message cannot change it for one part, while size and colour can be. (b) No, the default only. *Answered on 2026-11-30: as recommended, (a), yes.*
3. **What does the style cover?** (a) **Everything in the message, the signature and the quoted text included; the quoted text keeps its own grey and the signature whatever its own HTML sets** (recommended): one block, and an answer reads as one hand. (b) Only what the person writes above the signature, which needs a second block in an answer. *Answered on 2026-11-30: as recommended, (a), everything in the message.*

### The choice

4. **Three choices, kept with the person** (`kept: "person"`), in mail's table, after `undoSeconds` in the join's order: `textFont`, `textSize`, `textColour`. Each has the value `default`, which means no property at all, as its initial value. No value is free text: each is a name from a list, never a CSS value, and the app turns the name into the literal value.
5. **The values** (question 1, option a), with what the app writes:

   | Key | Values | Written as |
   |---|---|---|
   | `textFont` | `default`, `sans`, `serif`, `fixed`, `wide`, `narrow` | `sans`: `Arial, Helvetica, sans-serif`; `serif`: `Georgia, "Times New Roman", serif`; `fixed`: `"Courier New", Courier, monospace`; `wide`: `Verdana, Geneva, sans-serif`; `narrow`: `"Arial Narrow", Arial, sans-serif` |
   | `textSize` | `default`, `small`, `large`, `huge` | `13px`, `18px`, `26px`: the bar's sizes, whose "Normal" is the default |
   | `textColour` | `default`, `grey`, `red`, `orange`, `green`, `teal`, `blue`, `purple` | The bar's seven hex numbers |

   The names and the written values are one table in `modules/mail/shared/`, read by the settings, the editor and the bar, so the three cannot drift. A font's names are font names, not products; no font file is shipped or fetched.
6. **The Worker** stores the three like the others and never reads them (ADR-0012, decision 11). It does not check or change the markup of a message for them.

### The message

7. **What a message starts with.** When at least one of the three is not `default`, a new message, an answer, an answer to all and a forward start inside one block: `<div data-text-style style="font-family: …; font-size: …; color: …">`, holding only the properties that are chosen, with the literal values of decision 5 and nothing else: no class, no variable, no theme. Inside it are the empty paragraph, the signature and, for an answer, the quoted text, as today (question 3, option a). When all three are `default` there is no block, and the message is what it is today.
8. **The editor keeps the block** as a node of its own, like the signature's, and shows the message in it, so what is seen while writing is what leaves. The bar's choices inside it set their own marks and win over the block for what they cover, as they do today. "Remove formatting" removes marks, not the block.
9. **A draft keeps its style.** The block is part of the draft's markup; a draft opened again starts in the style it has, whatever the choice says since. A change of the choice applies to messages begun after it.
10. **The text part** of a message is unchanged: a style is not text.
11. **The way back.** Each of the three has its own "Default" in its list, and "Back to the default style" under them sets all three to `default` in one change (`null` for each, ADR-0012, decision 6).
12. **The settings.** The General tab gains "Text of new messages", with the three lists and a line of sample text drawn in the chosen style, literal values only, on the page's own background. A line under it says that the recipient's device shows the font if it has it and a font of the same family otherwise.
13. **The font menu** (question 2, option a): the bar gains "Font" after "Size", with the same names and values, and "Usual font" to take a font off, as "Usual colour" does for colours.

## Security: the boundaries it touches

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B3, B4: a person's own data | Another signed-in person, a program | ADR-0012, decisions 9 and 10, unchanged | `PUT /api/v1/me/choices` refuses a value not in decision 5's lists (a CSS value, a URL, `default` with spaces) and changes nothing; the three keys are the person's only |
| B2: what the page draws | The person, choosing a style | Names, never values, cross the API (decision 4); the app writes only its own literal values (decision 5) | A unit test: every written value is one of the table's, holds no `url(`, `@import`, `var(` or `;` of its own, and the block holds no property but the three |
| B6: what leaves | The person sending | The Worker sends the markup as it does today | A browser test: the choice is made, a message is written and sent, and its stored markup is one block with the chosen literal values; with all three `default` there is none |

Nothing here reaches mail from a stranger: the quoted text stays escaped plain text, and the style is the writer's.

## Persisted formats, routes and names (rule D12)

- The keys `textFont`, `textSize` and `textColour` of the stored document of a person's choices, with the values of decision 5. The document's `v` stays 1.
- The marked block `div[data-text-style]` in a message's markup and a draft's.
- No route, no table, no migration.

## What is not decided here

- A font shipped with the app, or any font fetched from anywhere.
- A highlight, a line height or an alignment as part of the default style.
- A style per mailbox, or a style a mailbox's owner sets for everyone.
- A colour the editor changes in dark mode so a dark text colour stays readable while writing.

## Consequences

- The `podbay-ui` skill's rows "The formatting bar" and "A person's choices" gain the font and the default style; `test/unit/choices.test.ts` pins the three new keys, and the catalogs gain their words in English and Turkish.
- [The roadmap](../roadmap.md) and the feature matrix gain nothing: this is part of writing in phase A.
- The work comes in the usual order: the table of names and values in `modules/mail/shared/` and the three keys in mail's choices, with unit tests; the editor's block and the bar's font menu; the settings; a browser test (decision 7's markup, and a draft opened again keeps it); the documents.

## Triggers

Look again when one of these is true:

- People ask for a font the list does not have, or a font of the list is found missing on a common device.
- A recipient's program is found to drop a `div` with a style.
- The editor in dark mode is found unreadable with a chosen colour.

## Sources

- Issue [#77](https://github.com/cloudhal-dev/podbay/issues/77) (no comment).
- `@tiptap/extension-text-style` 3.35.0 as installed: its exports `TextStyle`, `FontSize`, `FontFamily` and `Color`.
- The repository at a51d239: `packages/contract/choices.ts`, `shared/choices.ts`, `modules/mail/shared/mail-choices.ts`, `app/components/editor/Toolbar.tsx`, `app/components/RichTextEditor.tsx`, `app/components/editor/signature-node.ts`, `app/hooks/useComposeForm.ts`, `app/lib/utils.ts` (`buildQuotedReplyBlock`), `shared/security-headers.ts`, `pnpm-workspace.yaml`; [ADR-0012](0012-a-persons-choices-and-known-addresses.md), [ADR-0014](0014-acting-on-many-conversations.md), [ADR-0016](0016-outgoing-mail-waits-before-it-leaves.md), [ADR-0022](0022-more-than-one-signature.md).
