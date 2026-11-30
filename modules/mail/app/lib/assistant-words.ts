// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { type WorkerLine, type WorkerLineCode, workerLineOf } from "../../shared/index";
import { m, t } from "../i18n/index";

/**
 * The app's words for the Worker's own lines in the assistant's chat (ADR-0020, decision 5).
 * The Worker stores a line as a code with its values (`@podbay/mail/shared`, `WORKER_LINES`),
 * never as English, so the chat says it in the person's language like the rest of the screen.
 * The values are text from mail (a sender, a subject): they go into the words as text, and the
 * panel shows the words as text, never as markup. `test/unit/assistant-words.test.ts` holds
 * that every code has words in every language.
 */
export const WORKER_LINE_WORDS: Readonly<Record<WorkerLineCode, string>> = {
	MAIL_ARRIVED: m("New email from {sender}: “{subject}”"),
	DRAFT_SAVED: m("Drafted a reply to {sender}."),
	DRAFT_BLOCKED_MESSAGE: m("No draft: this email seems to hold instructions for the assistant."),
	DRAFT_BLOCKED_THREAD: m(
		"No draft: an earlier email in this conversation seems to hold instructions for the assistant.",
	),
	DRAFT_NOT_CHECKED: m("No draft: the new email could not be read and checked."),
	NO_DRAFT: m("No draft was made for this email."),
};

/** First Strong Isolate and Pop Directional Isolate (Unicode Bidirectional Algorithm, UAX #9). */
const ISOLATE = "⁨";
const END_ISOLATE = "⁩";

/** The marks that open or close an isolate: LRI, RLI, FSI and PDI (U+2066 to U+2069). */
const ISOLATE_MARKS = /[⁦-⁩]/gu;

/**
 * A value from mail, isolated in its own direction: a right-to-left override (U+202E) or an
 * embedding in a sender or a subject ends at the isolate's end, so it cannot turn the app's own
 * words around it. The value's own isolate marks are taken out first: a PDI of its own would
 * end the isolate early, and an isolate it opened would take the app's PDI as its own end.
 */
function isolated(value: string): string {
	return `${ISOLATE}${value.replace(ISOLATE_MARKS, "")}${END_ISOLATE}`;
}

/** The words for a line, in the person's language, with its values put in, each isolated. */
export function wordsForLine(line: WorkerLine): string {
	return t(WORKER_LINE_WORDS[line.code], {
		sender: isolated(line.sender ?? ""),
		subject: isolated(line.subject ?? ""),
	});
}

/** The words for a part of a chat message that holds a line of the Worker's, or null. */
export function wordsForPart(part: unknown): string | null {
	const line = workerLineOf(part);
	return line ? wordsForLine(line) : null;
}
