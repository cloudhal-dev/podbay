// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The Worker's own lines in the assistant's chat (ADR-0020, decision 5). When a message arrives
 * and the assistant drafts a reply by itself, the Worker writes two lines into the mailbox's
 * chat: what arrived, and what became of the draft. They are stored as a code with its values,
 * a part of the chat message of its own kind, and never as English: the app shows each in its
 * words, in the person's language (`modules/mail/app/lib/assistant-words.ts`), and the Worker gives the model
 * its own English for it (`modules/mail/worker/agent/auto-draft.ts`). A line in the history
 * that is the model's own text stays what the model wrote, and lines stored before this record
 * stay the English text they were.
 *
 * The values are text from mail (the sender, the subject): the app shows them as text, never
 * as markup, and the model is given them between data markers.
 */

/** The kind of a chat message's part that holds a line of the Worker's. */
export const WORKER_LINE_PART = "data-worker-line";

export const WORKER_LINES = {
	/** A message arrived and the assistant drafts a reply to it: its sender and its subject. */
	arrived: "MAIL_ARRIVED",
	/** The automatic draft saved a reply: to the sender. */
	drafted: "DRAFT_SAVED",
	/** No draft: the scan found instructions for the assistant in the message. */
	blockedMessage: "DRAFT_BLOCKED_MESSAGE",
	/** No draft: the scan found instructions for the assistant in an earlier message. */
	blockedThread: "DRAFT_BLOCKED_THREAD",
	/** No draft: the message could not be read and scanned, so it was not given to the model. */
	unchecked: "DRAFT_NOT_CHECKED",
	/** No draft: the model wrote none. */
	none: "NO_DRAFT",
} as const;

export type WorkerLineCode = (typeof WORKER_LINES)[keyof typeof WORKER_LINES];
export const WORKER_LINE_CODES: readonly WorkerLineCode[] = Object.values(WORKER_LINES);

/** The values a line carries. */
export type WorkerLineValue = "sender" | "subject";

/** The values each line carries, and no other. */
export const WORKER_LINE_VALUES: Readonly<Record<WorkerLineCode, readonly WorkerLineValue[]>> = {
	MAIL_ARRIVED: ["sender", "subject"],
	DRAFT_SAVED: ["sender"],
	DRAFT_BLOCKED_MESSAGE: [],
	DRAFT_BLOCKED_THREAD: [],
	DRAFT_NOT_CHECKED: [],
	NO_DRAFT: [],
};

/** A line of the Worker's: its code, and the values that code carries. */
export interface WorkerLine {
	readonly code: WorkerLineCode;
	readonly sender?: string;
	readonly subject?: string;
}

/** A line as a part of a chat message. */
export interface WorkerLinePart {
	readonly type: typeof WORKER_LINE_PART;
	readonly data: WorkerLine;
}

/**
 * The most characters a value of a line keeps: the longest line a message's header may have
 * (RFC 5322, section 2.1.1). A longer value is cut to this, not refused: a subject that long is
 * still mail that arrived, and the line saying so is still true.
 */
export const WORKER_LINE_VALUE_LIMIT = 998;

/** A value of a line, cut to `WORKER_LINE_VALUE_LIMIT` characters (code points, never halves). */
function capped(value: string): string {
	const characters = Array.from(value);
	return characters.length > WORKER_LINE_VALUE_LIMIT
		? characters.slice(0, WORKER_LINE_VALUE_LIMIT).join("")
		: value;
}

/** The part of a chat message that holds `line`, with only the values its code carries. */
export function workerLinePart(line: WorkerLine): WorkerLinePart {
	const data: { code: WorkerLineCode } & Partial<Record<WorkerLineValue, string>> = {
		code: line.code,
	};
	for (const name of WORKER_LINE_VALUES[line.code]) data[name] = capped(line[name] ?? "");
	return { type: WORKER_LINE_PART, data };
}

function isCode(value: unknown): value is WorkerLineCode {
	return typeof value === "string" && (WORKER_LINE_CODES as readonly string[]).includes(value);
}

/**
 * The line a part of a chat message holds, or null when it holds none: another kind of part,
 * a code that is not on the list, or a value of the code's that is missing or not text. A
 * value the code does not carry is left out, and a value longer than the limit is cut to it.
 * The chat's history is written by the Worker and by the members' browsers, so the part is read
 * as anything.
 */
export function workerLineOf(part: unknown): WorkerLine | null {
	if (typeof part !== "object" || part === null) return null;
	if (!("type" in part) || part.type !== WORKER_LINE_PART) return null;
	if (!("data" in part) || typeof part.data !== "object" || part.data === null) return null;
	const data = new Map<string, unknown>(Object.entries(part.data));
	const code = data.get("code");
	if (!isCode(code)) return null;
	const line: { code: WorkerLineCode } & Partial<Record<WorkerLineValue, string>> = { code };
	for (const name of WORKER_LINE_VALUES[code]) {
		const value = data.get(name);
		if (typeof value !== "string") return null;
		line[name] = capped(value);
	}
	return line;
}
