// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What a mailbox's search index holds of a message, and how letters are compared for search
 * (ADR-0031, decisions 2 and 4). One pure module, run on both sides of a search: on the text
 * before it is indexed and on what a person typed before it is looked for.
 *
 * Both are persisted formats: changing the folding or the bound means indexing every message
 * again (ADR-0031, "Persisted formats").
 */
import { oneLineTextOf } from "./html-text.ts";

/** A message counts for search by the first this many characters of its text (decision 2). */
export const MAX_INDEXED_TEXT = 200_000;

/**
 * The subject, the sender and the recipients each count by their first this many characters,
 * before and after folding. Folding can make one character many (a ligature of a phrase becomes
 * eighteen letters), so every column is cut before it is folded and again after: no message's
 * row in the index can grow past what can be written, and every message keeps its sender.
 */
export const MAX_INDEXED_FIELD = 10_000;

const COMBINING_MARKS = /\p{M}/gu;

/**
 * Folds text for search (decision 4): Unicode's compatibility decomposition, combining marks
 * dropped, dotless `ı` made `i`, and lower case without regard to locale. So `İ`, `I`, `ı` and
 * `i` are one letter, and so are `ş` and `s`, `ç` and `c`, `ğ` and `g`, `ö` and `o`, `ü` and
 * `u`. What is shown is never folded.
 */
export function fold(text: string): string {
	return text.normalize("NFKD").replace(COMBINING_MARKS, "").replace(/ı/g, "i").toLowerCase();
}

/** A body that holds markup: received HTML, or what the editor wrote. */
const MARKUP = /<[a-zA-Z!/]/;

/** The first `limit` characters, without half a character at the cut. */
function bounded(text: string, limit: number): string {
	if (text.length <= limit) return text;
	const cut = text.slice(0, limit);
	const last = cut.charCodeAt(cut.length - 1);
	return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/** A text cut, folded and cut again to `limit`: what one column of the index holds. */
const folded = (text: string, limit: number): string => bounded(fold(bounded(text, limit)), limit);

/** The sender as the index holds it, also for a message whose other words cannot be written. */
export const indexedSender = (sender: string | null): string =>
	folded(sender ?? "", MAX_INDEXED_FIELD);

/** A message's row, as far as search reads it. */
export interface SearchableRow {
	subject: string | null;
	sender: string | null;
	recipient: string | null;
	cc: string | null;
	bcc: string | null;
	body: string | null;
	/** Why a message has no parsed fields (ADR-0015), or `null` when it has them. */
	unparsed: string | null;
}

/** The four columns of the index (decision 1), each folded. */
export interface SearchText {
	subject: string;
	sender: string;
	recipients: string;
	text: string;
}

/**
 * What the index holds of one message (decision 2): the subject, the stored addresses, and the
 * body as text, its first `MAX_INDEXED_TEXT` characters, each folded; the subject, the sender
 * and the recipients each their first `MAX_INDEXED_FIELD`. A message that could not be
 * read is found by its envelope sender only.
 */
export function searchTextOf(row: SearchableRow): SearchText {
	const sender = indexedSender(row.sender);
	if (row.unparsed !== null && row.unparsed !== undefined) {
		return { subject: "", sender, recipients: "", text: "" };
	}
	const body = row.body ?? "";
	const text = MARKUP.test(body) ? oneLineTextOf(body) : body;
	return {
		subject: folded(row.subject ?? "", MAX_INDEXED_FIELD),
		sender,
		recipients: folded(
			[row.recipient, row.cc, row.bcc].filter(Boolean).join(" "),
			MAX_INDEXED_FIELD,
		),
		text: folded(text, MAX_INDEXED_TEXT),
	};
}
