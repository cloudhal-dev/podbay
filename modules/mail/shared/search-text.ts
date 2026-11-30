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

/** The first `MAX_INDEXED_TEXT` characters, without half a character at the cut. */
function bounded(text: string): string {
	if (text.length <= MAX_INDEXED_TEXT) return text;
	const cut = text.slice(0, MAX_INDEXED_TEXT);
	const last = cut.charCodeAt(cut.length - 1);
	return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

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
 * body as text, its first `MAX_INDEXED_TEXT` characters, each folded. A message that could not be
 * read is found by its envelope sender only.
 */
export function searchTextOf(row: SearchableRow): SearchText {
	const sender = fold(row.sender ?? "");
	if (row.unparsed !== null && row.unparsed !== undefined) {
		return { subject: "", sender, recipients: "", text: "" };
	}
	const body = row.body ?? "";
	const text = MARKUP.test(body) ? oneLineTextOf(body) : body;
	return {
		subject: fold(row.subject ?? ""),
		sender,
		recipients: fold([row.recipient, row.cc, row.bcc].filter(Boolean).join(" ")),
		text: fold(bounded(text)),
	};
}
