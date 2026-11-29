# ADR-0020: The language the assistant answers in

- Status: **Accepted**
- Decided by: Halil (@madraka), project lead, on 2026-11-29, as proposed ("Accept all", in the session where these records were written).
- Date: 2026-11-29
- Proposed by: the coding agent, for issue [#39](https://github.com/cloudhal-dev/podbay/issues/39) (its second box)
- Sources: the repository on `main` at 1a585e4, with #39's first box built on top of it, read on 2026-11-29. No Cloudflare fact and no fact about a model is relied on. Nothing of this record is built.

## Context

The app speaks English and Turkish (rule D8). Since #39's first box, a refusal from the Worker reaches a screen in the app's words for its code. What the assistant says does not: its built-in prompt is English and names no language, so it answers in whatever language the model picks. Issue #39 asks for a decision on which language that is. The assistant is optional and off by default (rule D7); this record decides what it does when it is on.

It is a decision because it changes what goes into the assistant's prompt (boundary B5) and adds a value from the browser to it.

## Findings

- **Two kinds of words.** The assistant writes to two readers: **the person** in the chat of the assistant's panel, and **the correspondent** in a draft it saves (`draft_reply`, `draft_email`), which a person reviews and sends. A draft is mail, and mail is never translated (podbay-ui skill, section 4).
- **Two ways it starts.** A person asks in the chat (`onChatMessage` in `modules/mail/worker/agent/index.ts`), or a message arrives and the assistant drafts a reply by itself (`runAutoDraft` in `agent/auto-draft.ts`). The second has no person present.
- **One chat per mailbox.** The assistant's object is named after the mailbox (`/agents/<agent>/<mailbox address>`, `this.name`), so every member who opens the panel of a mailbox shares one history. Two members may choose different languages.
- **The person's language** is a choice kept with their account (ADR-0012): `system`, `en` or `tr` (`LANGUAGE_CHOICES` in `packages/contract/choices.ts`). `system` is resolved in the browser from the device; the Worker cannot resolve it, and reads no `Accept-Language`.
- **The mailbox's voice** is its owners' to set: a mailbox's own prompt (`agentSystemPrompt` in its settings) replaces the built-in one, and the fixed rules (`FIXED_RULES` in `agent/prompt.ts`, rule S9) follow either. A mailbox has no language setting.
- **The message's language** is not known to the Worker: nothing detects it. The model reads the message and the thread in the prompt.
- **Words of the Worker in the chat.** The automatic draft writes English lines into the shared history: the line it starts with (`autoTriggerLine`), "Created draft reply to …", and the reasons there is no draft (`BLOCKED_BODY`, `BLOCKED_THREAD`, `BLOCKED_UNREAD`, `NO_DRAFT`).
- **MCP** answers a program that holds a key (ADR-0004), not a person; its tools' words are read by the client's own model.

## Options

### A. The language of the chat, to the person

| | Option | For | Against |
|---|---|---|---|
| A1 | **The person's choice**, as the app shows it: the app says `en` or `tr` with each message it sends to the assistant | The panel speaks like the rest of the screen; `system` is resolved where it can be; one member's choice does not change another's | The shared history holds turns in two languages when two members use it; the value comes from the browser, so it must be held to a list |
| A2 | The mailbox's language, a new setting of its owners | One language in the shared history | A new setting; a member who reads only the other language is answered in it, against D8's promise that the screen is in their language |
| A3 | The language the person writes in, left to the model (as today) | Nothing to build | Nothing holds it: a Turkish question about an English thread may be answered in English; no test can say what is right |

### B. The language of a draft, to the correspondent

| | Option | For | Against |
|---|---|---|---|
| B1 | **The language of the message it answers**; a new message in the language of the person who asked, unless they ask otherwise | A reply reads as a reply in the correspondent's language; it works for the automatic draft, which has no person; it needs no detection in the Worker | The model decides what the message's language is; a short or mixed message may be misread, and the person sees the draft before it is sent |
| B2 | The person's choice | Simple; the same as the chat | A Turkish member answering an English customer gets a Turkish draft to translate; the automatic draft has no person |
| B3 | The mailbox's language, a new setting | One voice for a mailbox | A new setting; a mailbox that writes to people in two languages answers half of them in the wrong one |

### C. Where it is said

| | Option | For | Against |
|---|---|---|---|
| C1 | **A short line of its own after the system prompt (the built-in one or the mailbox's), before the fixed rules, that gives the two defaults "unless the instructions above name a language"** | A mailbox's prompt that says "always reply in German" still wins, so the owners keep the voice; a mailbox's prompt that says nothing does not lose the line | One more part of the prompt to test |
| C2 | In the built-in prompt | Nothing new to put together | A mailbox's own prompt replaces it, and the line is gone |
| C3 | In the fixed rules | Cannot be removed | The fixed rules are what keeps the assistant safe (S9); a language is the mailbox's voice, which its owners may set |

## Decision

1. **The chat is in the person's language** (option A1). The app sends, with each message to the assistant, the language it shows (`en` or `tr`, never `system`). The Worker takes it only from the app's list of languages and otherwise uses English; no free text from the request reaches the prompt. How the agents library carries the field is checked when it is built.
2. **A draft is in the language of the message it answers** (option B1). A new message the person asks for is in the language of the chat (decision 1) unless the person asks for another; an automatic draft follows the message alone.
3. **It is said once, after the system prompt** (option C1): one line built by a pure function next to `withFixedRules`, with the two defaults and "unless the instructions above name a language". A mailbox's own prompt can name another language; it cannot remove the fixed rules, which do not change.
4. **The built-in prompt stays English.** It is an instruction to the model, not words a person reads.
5. **The Worker's own lines in the chat become codes.** The line that starts an automatic draft, "Created draft reply to …" and the reasons a draft was blocked are stored as a code with their values (the sender, the subject), and the app shows them in its words, as #39's first box does for refusals. A line in the history that is the model's own text stays what the model wrote.
6. **MCP stays English.** Its tools answer a program; this record does not change them.
7. **Proof:** a unit test of the line (each language, an unknown value giving English, a value that is not on the list never reaching the prompt); a test with the fake model (`test/helpers/fake-ai.ts`) that the chat's system prompt holds the line after a mailbox's own prompt and before the fixed rules; and the messages check holding the app's words for decision 5's codes.

## What is not decided here

- A chat history per person instead of per mailbox. Decision 1 leaves a shared history with turns in each asker's language.
- A language setting of the mailbox (options A2 and B3), and detecting a message's language in the Worker.
- Translating mail. Mail is never translated.

## Security: the boundaries it touches

| Boundary | What changes | What holds |
|---|---|---|
| B5, the agent | A value from the browser joins the prompt; one more line between the system prompt and the fixed rules | The value is one of the app's language codes or nothing (decision 1); the fixed rules still come last and are not changed; the assistant still cannot send |
| B2, words on a screen | The chat shows the app's words for decision 5's codes | They are messages of the app; the values in them (a sender, a subject) are text from mail and are shown as text, never as markup |

## Consequences

- The assistant's chat speaks the language of the screen, and its drafts answer correspondents in theirs.
- A shared chat can hold two languages.
- The chat's history gains a stored form for the Worker's own lines (decision 5); lines stored before it stay English.

## Triggers

Look again when one of these is true:

- Members of one mailbox ask for a chat of their own.
- Drafts are found in the wrong language for messages that are clearly in one.
- The app gains a third language.
