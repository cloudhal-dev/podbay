# ADR-0038: One message is written at a time, and the others wait in Drafts, one press away

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#113](https://github.com/cloudhal-dev/podbay/issues/113)
- Builds on: [ADR-0011](0011-drafts-keep-their-files.md) (a draft keeps its files) and pull request [#121](https://github.com/cloudhal-dev/podbay/pull/121), merged on 2026-11-19, which made starting a second message save the first.
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. No Cloudflare fact is relied on. Nothing of this record is built beyond what #121 built.

## Context

Issue #113 found that starting a second message threw away the first. Pull request #121 fixed that and left the issue's last box open on purpose: "A decision says whether several messages can be open at once, each in a window of its own that can be put aside, as people know it from the mail they use, or whether there is one and the others wait in Drafts."

Today's behaviour is the second already, without a decision behind it. The app's guidance says so: "Several windows at once is a decision not taken (#113)" (`.claude/skills/podbay-ui/SKILL.md`, section 3, Writing).

It is a decision because it fixes how writing works for every person, and because the other answer would reshape the state that holds the message being written, which the code, the browser tests and the guidance all rest on.

## Findings

### What the app does today

- **One message, one place to hold it.** `useUIStore` (`app/hooks/useUIStore.ts`) has one `isComposing`, one `composeOptions` and one `composePlacement` (`window` or `inline`). `startCompose` replaces them.
- **One form.** `useComposeForm` (`app/hooks/useComposeForm.ts`) holds the fields, the draft's id, the save on its way, the files (`useDraftFiles`), the signature, the names of recipients and the mailbox the message belongs to (`writtenIn`). It is mounted once, by `ComposeSession` (`app/components/ComposeSession.tsx`), beside the signed-in pages in `SessionGate`, so the window and the answer under a conversation show the same message.
- **Starting another saves the first** (#121, the first effect of `useComposeForm`): what was written since the last save is saved as its draft and the note says "Draft saved"; if that fails the first stays open and says why, and the second does not begin; while a file is on its way the second waits. Opening from Drafts the draft that is open keeps it as it is. A `generation` counter keeps a late save of the first from giving its draft to the second.
- **A message belongs to its mailbox**: when another mailbox opens it is saved in its own and closed; if that save fails the person is taken back to it.
- **Everything is saved anyway.** A message saves itself 2.5 seconds after the last key (`AUTOSAVE_AFTER_MS`), and closing the window keeps it as a draft. So every message a person put aside is already in Drafts, with its files.
- **The window** can be minimised to its title bar, enlarged, and fills the screen below `md` (`app/components/ComposeWindow.tsx`). Notes are drawn above it (#122).
- **The proof.** `test/e2e/second-message.spec.ts` holds each way a second message starts (Compose, its key, an answer, a forward, "Write to this sender", a draft from Drafts), a save that fails, another mailbox, the way back, and a file on its way.

### What several windows would need

- A list of messages in the store, each with its own form: fields, draft id, save on its way, `generation`, files, signature, names, mailbox and place. `useComposeForm` would become one instance per window, and `ComposeSession` a list.
- Rules that one window does not need: which window `Ctrl+Enter`, the shortcut `c` and the editor's keys reach; where a new window stands when the row is full; which window an answer under a conversation is; what happens to every window when another mailbox opens; that a draft is never open in two windows; how a screen reader is told which message has the focus; where notes are drawn above several windows.
- A phone has room for one: below `md` the window fills the screen. Several windows would be one at a time there whatever is decided.

## Options

| | Option | For | Against |
|---|---|---|---|
| A | **One message at a time; the others wait in Drafts**, as today, with a way back to the one just put aside | Built and tested; one set of rules for the keyboard, the focus, the mailbox and the notes; the same on a phone and a wide screen; nothing is lost, because a message put aside is a draft | Going back to the message put aside takes a visit to Drafts, unless the note offers it |
| B | Several windows side by side, each of which can be minimised | What many people know; two messages in view at once | A rewrite of the form and its tests; every rule of the list above to decide and test; on a phone it is A anyway |
| C | One open window, and up to three put aside as title bars along the bottom | Quick switching without two open forms | Still a list of messages in the store and a form for each, kept alive while hidden; a second place, beside Drafts, where a draft can be |

## Decision

Option A. Everything here is proposed.

1. **One message is written at a time.** Starting another (Compose, its key, an answer, a forward, "Write to this sender", a draft opened from Drafts) saves the one being written as its draft first, and then begins the other, as #121 built. Its rules stay as they are: a failed save keeps the first open and says why; a file on its way makes the second wait; the draft that is open, opened again from Drafts, keeps its words; a message belongs to its mailbox.
2. **The others wait in Drafts.** A message put aside is a draft like any other, with its files (ADR-0011). Drafts is the one place where they are; there is no second list of put-aside messages.
3. **The way back is one press.** The note that says "Draft saved" when another message begins offers **Open**, which opens the draft just put aside, by the same rule: the message then being written is saved first. Nothing else changes in the note: it says the same, for the same few seconds.
4. **Minimising is not putting aside.** A minimised window is still the one message being written, and starting another saves it as decision 1 says.
5. **Several windows stay out** until a trigger below is met. A later record that takes them up starts from the list of rules in the findings.

### Questions for the lead

1. **One message at a time, or several?** (a) **Recommended:** one at a time, the others in Drafts (option A). (b) Several windows side by side (option B). (c) One open and up to three put aside along the bottom (option C). *Answered on 2026-11-30: as recommended, (a), one at a time, option A.*
2. **Does the note offer Open** (decision 3)? (a) **Recommended:** yes. (b) No: the note says "Draft saved" and nothing more, as today. *Answered on 2026-11-30: as recommended, (a), yes.*

## Security: the boundaries it touches

No trust boundary moves with option A: the Worker decides every save and every send by the mailbox in the route, as today, and the message's mailbox stays the one it was written in.

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B4: per-mailbox authorisation | The person writing, moving between mailboxes | A message is saved in its own mailbox and closed when another opens; Open (decision 3) opens a draft of the mailbox on screen only | The tests of `second-message.spec.ts` stay; Open after a move to another mailbox opens nothing of the first mailbox's in the second, and the second's Drafts stays without the draft |

What a test of decision 3 must show besides: a message begun at once after another, then Open on the note: the first is open with every word, and the second is in Drafts with every word.

## Persisted formats, routes and names (rule D12)

None. No route, no field, no stored format. The words of the note's button are a message of the app's catalog.

## What is not decided here

- Several windows (option B or C), until a trigger.
- A draft written in two browsers at once: the last save wins, as today (ADR-0011).
- How long Drafts keeps a draft nobody opens again.

## Consequences

- The line "Several windows at once is a decision not taken (#113)" in `.claude/skills/podbay-ui/SKILL.md` becomes the decision, with this record's number, when it is accepted; the last box of #113 closes.
- Decision 3 is a small change of `keepWritten` and the note, with a browser test beside the others in `test/e2e/second-message.spec.ts`.

## Triggers

Look again when one of these is true:

- People who use Podbay ask, more than once, to see two messages they are writing at the same time.
- The writing form is rewritten for another reason (an editor, the assistant writing beside the person), so that one form per message comes at little cost.
- The phone layout gets room for more than one message.

## Sources

- Issue [#113](https://github.com/cloudhal-dev/podbay/issues/113); pull request [#121](https://github.com/cloudhal-dev/podbay/pull/121).
- The repository at 55dcb3a: `app/hooks/useUIStore.ts`, `app/hooks/useComposeForm.ts`, `app/components/ComposeSession.tsx`, `app/components/ComposeWindow.tsx`, `app/router.tsx` (`SessionGate`), `test/e2e/second-message.spec.ts`, `.claude/skills/podbay-ui/SKILL.md` (section 3, Writing).
- [ADR-0011](0011-drafts-keep-their-files.md).
