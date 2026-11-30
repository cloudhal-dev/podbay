// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { type WorkerLine, type WorkerLineCode, workerLineOf } from "@podbay/mail/shared";
import { m, t } from "~/i18n";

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

/** The words for a line, in the person's language, with its values put in. */
export function wordsForLine(line: WorkerLine): string {
	return t(WORKER_LINE_WORDS[line.code], {
		sender: line.sender ?? "",
		subject: line.subject ?? "",
	});
}

/** The words for a part of a chat message that holds a line of the Worker's, or null. */
export function wordsForPart(part: unknown): string | null {
	const line = workerLineOf(part);
	return line ? wordsForLine(line) : null;
}
