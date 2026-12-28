// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Which messages that came back unsent a person has been told about, in this browser (#34).
 * A message that fails while nobody has the app open is marked in Drafts; the next time the
 * mailbox is opened the app says so, once. A failure is named by its message and the time it
 * was to leave: sending the message again gives it a new time, so a second failure is told
 * again. The list is a convenience of this browser: it is bounded, and when storage is refused
 * the person is told once more after a reload rather than never.
 */
import type { Submission } from "../../shared/index";
import { plural, t } from "../i18n/index";
import { reasonWords } from "./sending-words";

/** A message as a list shows it, with what it says about its way out. */
export interface WithSubmission {
	id: string;
	submission?: Submission;
}

/** How many told failures this browser keeps for a mailbox; the oldest are forgotten first. */
export const TOLD_KEPT = 200;

/** What names one failure of one message. */
export const toldMark = (id: string, sendAt: string): string => `${id} ${sendAt}`;

/**
 * The messages that came back unsent and were not told yet, in the order of the list. `told`
 * is what this browser remembers; `inHand` names a message whose fate this tab is already
 * watching and will tell itself (`sayWhenGone` in `useSending`), so it is not told twice.
 */
export function untold<T extends WithSubmission>(
	messages: readonly T[],
	told: Iterable<string>,
	inHand: (id: string) => boolean = () => false,
): T[] {
	const known = new Set(told);
	return messages.filter(
		(message) =>
			message.submission?.state === "failed" &&
			!inHand(message.id) &&
			!known.has(toldMark(message.id, message.submission.send_at)),
	);
}

/**
 * The remembered list with `marks` added as the newest, each once, and no longer than
 * `TOLD_KEPT`. A list shows at most a hundred messages, so what was just told always stays.
 */
export function withTold(told: readonly string[], marks: readonly string[]): string[] {
	const added = new Set(marks);
	return [...told.filter((mark) => !added.has(mark)), ...added].slice(-TOLD_KEPT);
}

/** What was kept, read back: only strings, and no more than the list may hold. */
export function readTold(saved: unknown): string[] {
	if (!Array.isArray(saved)) return [];
	return saved.filter((mark): mark is string => typeof mark === "string").slice(-TOLD_KEPT);
}

/**
 * What the notice says: that the messages did not leave and are in Drafts again, and why. One
 * message gets its reason in the app's own words; several get the place where each says why.
 */
export function unsentWords(failed: readonly WithSubmission[]): {
	title: string;
	description: string;
} {
	const count = failed.length;
	return {
		title: plural(
			count,
			"Message not sent. It is in Drafts again.",
			"{count} messages not sent. They are in Drafts again.",
		),
		description:
			count === 1
				? reasonWords(failed[0]?.submission?.error)
				: t("Each says why when you open it in Drafts."),
	};
}

// ── This browser ───────────────────────────────────────────────────

/** The key of one mailbox's list in this browser. */
export const toldKey = (mailboxId: string) => `podbay.told-unsent.${mailboxId}`;

/** What this page told, kept also in memory: without storage it is still told once a load. */
const toldHere = new Map<string, string[]>();

function stored(mailboxId: string): string[] {
	try {
		return readTold(JSON.parse(window.localStorage.getItem(toldKey(mailboxId)) ?? "[]"));
	} catch {
		return [];
	}
}

/** The failures of a mailbox this browser has told. */
export function toldBefore(mailboxId: string): string[] {
	return withTold(stored(mailboxId), toldHere.get(mailboxId) ?? []);
}

/** Remembers that these failures were told. */
export function rememberTold(mailboxId: string, marks: readonly string[]): void {
	if (marks.length === 0) return;
	toldHere.set(mailboxId, withTold(toldHere.get(mailboxId) ?? [], marks));
	try {
		window.localStorage.setItem(
			toldKey(mailboxId),
			JSON.stringify(withTold(stored(mailboxId), marks)),
		);
	} catch {
		// Private windows and blocked storage: the person is told once more after a reload.
	}
}

/** The messages this tab is watching after Send, by mailbox and message. */
const watched = new Set<string>();
const watchKey = (mailboxId: string, id: string) => `${mailboxId}\n${id}`;

/** Says that this tab watches a message and tells its fate itself. Returns the release. */
export function watchSending(mailboxId: string, id: string): () => void {
	const key = watchKey(mailboxId, id);
	watched.add(key);
	return () => watched.delete(key);
}

/** Whether this tab is watching a message and will tell its fate itself. */
export const isWatched = (mailboxId: string, id: string): boolean =>
	watched.has(watchKey(mailboxId, id));
