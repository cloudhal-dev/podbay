# ADR-0048: A tool answers a message's headers without those that state its authentication (amends ADR-0015, decision 21)

- Status: **Proposed**
- Date: 2026-12-28
- Proposed by: the coding agent, for issue [#235](https://github.com/cloudhal-dev/podbay/issues/235). The project lead was given this recommendation on 2026-12-28 and answered to go on with the recommendations.
- Amends: [ADR-0015](0015-the-original-message-is-kept.md), decision 21, its last sentence ("`raw_headers` stays in those answers as it is today; taking it out is not decided here"). ADR-0015 is accepted and is not edited; everything else of it stands.
- Sources: read on 2026-12-28 on `main` at 5c199f5. Built in the same change: it takes something out of an answer, and is easy to take back.

## Context

What a tool answers about a message has the message's header list in it, `raw_headers`, as the parser read it. The platform writes its finding about a message's authentication into a header of that list, `Authentication-Results`. A sender can write one too, in the platform's name, and it arrives in the same list. The app tells the two apart: it reads the platform's own field when the message arrives, keeps it by itself, and shows it as the platform's statement. A model or a program that reads the list sees two fields that look alike and may take the forged one for the platform's word.

ADR-0015 meant tools to be told nothing of authentication. Two tests and two documents said they are not. The tests passed because the message they were given had no such header.

## Options

| | Option | For | Against |
|---|---|---|---|
| A | Say in the documents that the raw text travels there | Nothing changes | A forged pass keeps reaching a model |
| B | **Leave out the headers that state authentication, whoever wrote them** | What the documents say becomes true; the rest of the list stays | A program that wants the finding has to ask its person |
| C | Leave out only the forged ones | A program gets the real finding | It gives tools something they were not meant to have, and one mistake in telling them apart is a pass a stranger wrote |
| D | Take out `raw_headers` whole | The shortest | Programs lose headers that harm nobody, as a list's own |

## Decision

1. **Option B.** A tool answers `raw_headers` without any header whose name holds `Authentication-Results`, `Received-SPF` or `ARC-Seal`, whatever the case and however many there are. So the ARC form goes, and so do names a sender makes from them, such as `X-Authentication-Results`. The signature of a message (`DKIM-Signature`) stays: it states nothing until someone checks it.
2. **A header list that cannot be read is answered as `null`**, since what is in it is then not known.
3. **One place does it**, where every answer about a message is built for the assistant and for MCP. What is stored does not change, and neither does what a person is shown.

## What this does not do

- The text of a message can still claim anything about its authentication. It is a stranger's text, and a model is told so.
- A header with a name of a sender's own making can claim anything too, as the text can.
- A conversation with the assistant that was kept before this change keeps the answers its tools gave then.
- A line of a list or of a search never had headers.

## Sources

- Issue [#235](https://github.com/cloudhal-dev/podbay/issues/235); `modules/mail/worker/lib/tools.ts`, `modules/mail/worker/filing.ts` and `modules/mail/worker/lib/original.ts` at 5c199f5.
- [ADR-0015](0015-the-original-message-is-kept.md), decisions 17 to 21.
