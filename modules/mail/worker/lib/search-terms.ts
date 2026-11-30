// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What a person typed into the search box, read into terms for the mailbox's full-text index
 * (ADR-0031, decisions 6 to 8). Pure: no binding, no SQL.
 *
 * The app's parser takes the operators (`from:`, `in:` and the rest) and leaves one free text.
 * That text is read here into terms: a word, a phrase in double quotes, and either of them after
 * a `-`, which excludes it. A search has at most `MAX_TERMS` terms, each cut to `MAX_TERM` after
 * folding; a term with no letter and no number is dropped. Control characters are taken out of
 * what is typed before anything else.
 *
 * **What a person types never becomes the module's syntax** (decision 7). Every term is written
 * into the query as a string in double quotes, a quote inside doubled: a word as a prefix
 * (`"word"*`), a phrase as it is. So `AND`, `OR`, `NOT`, `NEAR`, `*`, `^`, `:` and braces are
 * words like any other. The query is given to the database as a bound value, never as SQL.
 */
import { fold } from "../../shared/search-text";

/** At most this many terms in a search (decision 6). */
export const MAX_TERMS = 16;
/** A term is cut to this many characters after folding (decision 6). */
export const MAX_TERM = 100;

export interface Term {
	/** The term folded and cut, as it is looked for. */
	text: string;
	/**
	 * The term in lower case and cut, not folded: what the old way also looks for in a message
	 * that is not indexed yet, whose text SQLite lower-cases in ASCII only (decision 11).
	 */
	plain: string;
	/** A phrase in double quotes: its words in this order, the last one whole. */
	phrase: boolean;
	/** After a `-`: what holds it is left out. */
	excluded: boolean;
}

const SPACE = /\s/;
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
/** Control characters: a NUL ends a string where the module reads it, so none is written. */
const CONTROL = /\p{Cc}/gu;

/** What is typed, without its control characters, folded and cut. */
const cleaned = (typed: string): string =>
	fold(typed.replace(CONTROL, "")).trim().slice(0, MAX_TERM);

/** The pieces of the free text, in order: words, phrases, and either after a `-`. */
function pieces(free: string): { raw: string; phrase: boolean; excluded: boolean }[] {
	const found: { raw: string; phrase: boolean; excluded: boolean }[] = [];
	let at = 0;
	while (at < free.length) {
		while (at < free.length && SPACE.test(free[at] ?? "")) at++;
		if (at >= free.length) break;
		let excluded = false;
		if (free[at] === "-" && at + 1 < free.length && !SPACE.test(free[at + 1] ?? "")) {
			excluded = true;
			at++;
		}
		if (free[at] === '"') {
			const close = free.indexOf('"', at + 1);
			const end = close === -1 ? free.length : close;
			found.push({ raw: free.slice(at + 1, end), phrase: true, excluded });
			at = end + 1;
			continue;
		}
		const start = at;
		while (at < free.length && !SPACE.test(free[at] ?? "")) at++;
		found.push({ raw: free.slice(start, at), phrase: false, excluded });
	}
	return found;
}

/** The terms of a free text, at most `MAX_TERMS`, each folded and cut. */
export function termsOf(free: string): Term[] {
	const terms: Term[] = [];
	for (const piece of pieces(free)) {
		if (terms.length >= MAX_TERMS) break;
		const text = cleaned(piece.raw);
		if (!LETTER_OR_NUMBER.test(text)) continue;
		const plain = piece.raw.replace(CONTROL, "").toLowerCase().trim().slice(0, MAX_TERM);
		terms.push({ text, plain, phrase: piece.phrase, excluded: piece.excluded });
	}
	return terms;
}

/** A string of the module's query language: in double quotes, a quote inside doubled. */
export function quoted(text: string): string {
	return `"${text.replace(/"/g, '""')}"`;
}

/** One term as the module looks for it: a word as a prefix, a phrase as it is. */
export function matchOf(term: Pick<Term, "text" | "phrase">): string {
	return term.phrase ? quoted(term.text) : `${quoted(term.text)}*`;
}

/** The columns of the index an operator looks in (decision 8). Never built from input. */
export const SEARCH_COLUMNS = {
	from: "sender",
	to: "recipients",
	subject: "subject",
} as const;
export type SearchOperator = keyof typeof SEARCH_COLUMNS;

/**
 * The value of `from:`, `to:` or `subject:` as the index looks for it: folded and cut, as a
 * phrase in its own column whose last word is a prefix. `null` when it holds no letter and no
 * number, and so finds nothing.
 */
export function operatorMatch(operator: SearchOperator, value: string): string | null {
	const text = cleaned(value);
	if (!LETTER_OR_NUMBER.test(text)) return null;
	return `${SEARCH_COLUMNS[operator]} : ${quoted(text)}*`;
}

/**
 * The value of an operator as the old way looks for it in a message not indexed yet, folded and
 * in plain lower case, or `null` when it finds nothing.
 */
export function operatorText(value: string): { text: string; plain: string } | null {
	const text = cleaned(value);
	if (!LETTER_OR_NUMBER.test(text)) return null;
	return { text, plain: value.replace(CONTROL, "").toLowerCase().trim().slice(0, MAX_TERM) };
}
