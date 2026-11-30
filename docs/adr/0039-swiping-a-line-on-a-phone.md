# ADR-0039: On a phone a line can be swiped to archive or delete it, as the person chose, with the button's Undo

- Status: **Accepted**
- Date: 2026-11-30
- Decided by: Halil (@madraka), project lead, on 2026-11-30, as proposed ("Accept all as recommended", in the session where these records were written)
- Proposed by: the coding agent, for issue [#52](https://github.com/cloudhal-dev/podbay/issues/52)
- Builds on: [ADR-0012](0012-a-persons-choices-and-known-addresses.md) (a person's choices, kept with the account) and [ADR-0014](0014-acting-on-many-conversations.md) (one request acts on many conversations).
- Sources: read on 2026-11-30 on `main` at 55dcb3a and listed at the end. No Cloudflare fact is relied on. The accessibility rules are quoted from WCAG 2.2, read today. Nothing of this record is built.

## Context

Issue #52 lists what a person on a phone still misses. Every box but one is done: writing one tap away, room for a finger, the settings' tabs, choices that cannot apply, long addresses, a phone in the browser tests. The one left reads: "**A line answers to a swipe**, for what a person chose it to do (archive or delete), with the same Undo as the button. Nothing is lost when the gesture is cancelled halfway."

It is a decision because it adds a choice to the document a person's choices are kept in (a persisted format, ADR-0012), and a way to act on mail that the keyboard and the pointer do not have.

## Findings

### What the app does today

- **A line** is one real button with a box and a star beside it (`app/components/MessageList.tsx`). On a wide screen the line under the pointer, or the line the keyboard is on, shows quick actions in place of its date: Archive (not in Archive, not for sent mail), Delete (Delete forever in Trash), Snooze in the Inbox, Unsnooze in Snoozed, read or unread. The choice `hoverActions` ("Actions on a line", General settings) turns them off.
- **On a phone** a finger does not hover, so a line's quick actions are not in reach. A line is opened by a tap; the box takes a press on 44 by 44 px (`app/lib/touch.ts`), and a ticked line is archived or deleted from the toolbar above the list. `test/e2e/phone.spec.ts` holds the room for a finger, the write button, the rail and the reading pane, at a phone's width.
- **Every deed on lines is one request** (`act` in `app/hooks/useConversationActions.ts`, `POST …/bulk`, `mailbox.write`) and says what happened in a note with **Undo**, which asks the mailbox to put back what is still as the deed left it (ADR-0014). Delete inside Trash deletes for good, asks first in the app's dialog, and has no Undo.
- **A line is `draggable`**: dropped on a place or a label of the rail it does what "Move to" does. On a phone the rail is closed over the list.
- **A person's choices** are a table in mail's module (`modules/mail/shared/mail-choices.ts`), joined with the two that belong to no module (`packages/contract/choices.ts`). Each has values (never free text), an initial value that is not stored, and where it is kept: `person` (with the account) or `device` (in the browser, when its right value depends on the device). Writing is strict, reading is lenient: a stored value no longer known reads as the default, and a key not known is left where it is. The Worker stores the document and never decides by it.

### Accessibility, read on 2026-11-30 in WCAG 2.2

- **Pointer Gestures** (level A): "All functionality that uses multipoint or path-based gestures for operation can be operated with a single pointer without a path-based gesture". A swipe is a path-based gesture, so it may only ever be a second way.
- **Pointer Cancellation** (level A) asks that a function done on the up-event can be aborted before it completes or undone after; **Dragging Movements** (level AA) asks the same of dragging as Pointer Gestures does of paths.
- A screen reader on a phone takes the swipes for itself, to move from one thing to the next. A person using one does not reach a swipe on a line at all, and must lose nothing by it.

## Options

What a swipe does:

| | Option | For | Against |
|---|---|---|---|
| A | **One choice, the same deed in both directions: archive, delete, or nothing** | One sentence explains it; no left and right to remember; the same in any writing direction | Two deeds cannot both be on a swipe |
| B | Two choices, one for each direction | Archive one way, delete the other | Two settings, and a deed done the wrong way round by a finger that went the wrong way |
| C | A swipe that shows the line's actions, to be pressed | Nothing happens by the swipe alone | A second press each time; it is the quick actions again, not a shortcut |

Where the choice is kept:

| | Option | For | Against |
|---|---|---|---|
| D | **With the person** (`kept: "person"`) | What a person wants a swipe to do does not depend on the phone; the same on a second phone or a tablet | It is shown in the settings of a wide screen too, where it does nothing |
| E | With the device | Shown only where it applies | A new phone starts from the default |

## Decision

Options A and D. Everything here is proposed.

1. **A swipe is only a shortcut.** It does what a button of the line already does, through the same request (`act`), with the same rights, the same note and the same **Undo**. Every deed it does stays reachable without it, on a phone by the line's box and the toolbar, and on a wide screen also by the line's quick actions and its menu. Nothing is offered by a swipe alone.
2. **The choice.** Mail's table gains `lineSwipe`, with the values `archive`, `delete` and `off`, kept with the person. Its initial value is the lead's question 1. It stands in General settings beside "Actions on a line", with one sentence that says it is for a touch screen. The Worker stores it and never decides by it, as for every choice.
3. **Where it applies.** On a list of conversations, below `md` (768 px), to a finger: a touch on the line, never a mouse or a pen, which keep the line's drag onto the rail. Not in Scheduled, whose lines have no deeds, and not while a line is ticked: then the toolbar acts, and a swipe could not say whether it means one line or all.
4. **What it does in each place.** Exactly what the line's own button of that name does there. **Archive** files the conversation in Archive, and does nothing where the line has no Archive button (in Archive, and for sent mail). **Delete** moves it to Trash, a draft included, and does nothing in Trash: **a swipe never deletes for good**, and never opens a question. Where it does nothing, the line follows the finger a little and comes back, and nothing is sent.
5. **The gesture.** The line follows the finger sideways once the move is more sideways than up or down; a move that begins up or down is a scroll, and the line does not move (`touch-action: pan-y` on it). Past a threshold (proposed: 40 percent of the line's width) the line shows the deed's icon and its name behind it. Let go past the threshold, the line slides out and the deed is done; let go before it, or come back under it before letting go, and the line returns and nothing is done (Pointer Cancellation). A second touch, a scroll of the list or the page losing the focus cancels it the same way. With reduced motion asked for, the line moves to its place without sliding.
6. **What the person is told** is the note the button gives, with its Undo, for the same time. Assistive technology hears it as it hears that note. The line's own button is not changed: its name, its role and its tap stay as they are.
7. **The drag.** On a phone a touch that moves a line sideways is the swipe and never starts the line's drag. On a wide screen the drag onto the rail is as it is.

### Questions for the lead

1. **What does a swipe do for someone who never chose?** (a) **Recommended:** archive. (b) Nothing (`off`) until the person turns it on. *Answered on 2026-11-30: as recommended, (a), archive.*
2. **One deed in both directions, or one for each?** (a) **Recommended:** one, in both (option A). (b) One for each direction (option B). *Answered on 2026-11-30: as recommended, (a), one deed in both directions, option A.*
3. **Kept with the person or with the device?** (a) **Recommended:** with the person (option D). (b) With the device (option E). *Answered on 2026-11-30: as recommended, (a), with the person, option D.*

## Security: the boundaries it touches

No trust boundary moves. A swipe calls the same request as the button, and the Worker decides it by the route's right (`mailbox.write`) as today: a person who may not archive is refused, by the swipe as by the button.

| Boundary | Who, and what they control | What stops them | What a test must show |
|---|---|---|---|
| B4: per-mailbox authorisation | A member who may only read | The route's right, unchanged | A reader's swipe sends nothing the Worker takes, and the line is where it was after the answer |

What the tests must show besides, at a phone's width with touches made for the test: a swipe past the threshold archives the line with the note and its Undo, and Undo brings it back; a swipe let go before the threshold, and one that comes back under it, sends no request; a move that begins downward scrolls the list and sends nothing; in Trash and in Scheduled, with the choice `off`, and while a line is ticked, a swipe sends nothing; a draft swiped with `delete` is in Trash; a mouse on a wide screen still drags a line onto the rail. The decision of decision 4 is a pure function with unit tests: for each place and each value, the deed or none.

## Persisted formats, routes and names (rule D12)

- The key `lineSwipe` in the document of a person's choices, with its three values (mail's table, `modules/mail/shared/mail-choices.ts`, and its place in the join's order in `shared/choices.ts`). Adding a key is additive: a document without it reads as the initial value.
- No route, no table.

## What is not decided here

- A swipe in an open conversation (to the next or the one before).
- Other deeds on a swipe (snooze, read), and a long press.
- A swipe on a tablet wider than `md`.

## Consequences

- The last box of #52 closes when this is built.
- `test/unit/choices.test.ts`, which pins the list of choices, gains the key; the Turkish words come with it.
- `.claude/skills/podbay-ui/SKILL.md`, section 3, gains a line under "The list", with its test.

## Triggers

Look again when one of these is true:

- People who use Podbay on a phone say a swipe did what they did not mean, or ask for two deeds.
- The app speaks a language written right to left (option A does not change, but the sentence in the settings does).
- A screen reader on a phone is found to lose a deed because of the gesture.

## Sources

- Issue [#52](https://github.com/cloudhal-dev/podbay/issues/52) and its comments.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/), read on 2026-11-30: 2.5.1 Pointer Gestures, 2.5.2 Pointer Cancellation, 2.5.7 Dragging Movements.
- The repository at 55dcb3a: `app/components/MessageList.tsx`, `app/hooks/useConversationActions.ts`, `app/lib/touch.ts`, `app/components/settings/GeneralSettings.tsx`, `modules/mail/shared/mail-choices.ts`, `packages/contract/choices.ts`, `shared/choices.ts`, `test/e2e/phone.spec.ts`, `workers/auth/route-table.ts`.
- [ADR-0012](0012-a-persons-choices-and-known-addresses.md), [ADR-0014](0014-acting-on-many-conversations.md).
