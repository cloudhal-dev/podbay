// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

/**
 * Parse a search query with operators into structured filters.
 *
 * Supported operators:
 *   from:user@example.com    — filter by sender
 *   to:user@example.com      — filter by recipient
 *   subject:hello             — filter by subject
 *   in:inbox / in:sent        — filter by folder
 *   is:unread / is:read       — filter by read status
 *   is:starred                — filter by starred status
 *   is:muted                  — conversations that are muted (ADR-0010)
 *   in:snoozed                — what is snoozed (ADR-0010)
 *   has:attachment             — filter by attachment presence
 *   label:name                — conversations that carry a label
 *   before:2025-01-01         — emails before date
 *   after:2025-01-01          — emails after date
 *
 * Quoted values are supported: from:"John Doe" subject:"Re: Hello"
 * Everything that isn't an operator becomes the free-text query.
 */

import { Folders } from "@podbay/mail/shared";

export interface ParsedSearch {
	query: string;
	from?: string;
	to?: string;
	subject?: string;
	folder?: string;
	is_read?: boolean;
	is_starred?: boolean;
	has_attachment?: boolean;
	/** Conversations that are muted (ADR-0010, decision 7). */
	is_muted?: boolean;
	/** A label's name, as the person wrote it. */
	label?: string;
	date_start?: string;
	date_end?: string;
}

/** What each value of `is:` asks for. The parser reads this table; the search box offers it. */
const IS_VALUES = {
	unread: { is_read: false },
	read: { is_read: true },
	starred: { is_starred: true },
	unstarred: { is_starred: false },
	muted: { is_muted: true },
} as const satisfies Record<string, Partial<ParsedSearch>>;

/** What each value of `has:` asks for. */
const HAS_VALUES = {
	attachment: { has_attachment: true },
} as const satisfies Record<string, Partial<ParsedSearch>>;

/**
 * The grammar's operators, one list: the parser reads every name from it, and the search box
 * offers exactly these (ADR-0026, decision 8). `values` are the words an operator takes, where
 * the grammar has a closed list of them: the places for `in:` (the parser keeps whatever place
 * is named and the mailbox finds what is there), and the tables above for `is:` and `has:`.
 */
export const SEARCH_OPERATORS = [
	{ name: "from", values: [] },
	{ name: "to", values: [] },
	{ name: "subject", values: [] },
	{ name: "in", values: Object.values(Folders) },
	{ name: "is", values: Object.keys(IS_VALUES) },
	{ name: "has", values: Object.keys(HAS_VALUES) },
	{ name: "label", values: [] },
	{ name: "before", values: [] },
	{ name: "after", values: [] },
] as const satisfies readonly { name: string; values: readonly string[] }[];

export type SearchOperator = (typeof SEARCH_OPERATORS)[number]["name"];

// Matches operator:value or operator:"quoted value", for the operators of the list above.
const OPERATOR_RE = new RegExp(
	`\\b(${SEARCH_OPERATORS.map((one) => one.name).join("|")}):(?:"([^"]*?)"|(\\S+))`,
	"gi",
);

const meaningOf = <T extends object>(table: T, value: string): Partial<ParsedSearch> | undefined =>
	Object.hasOwn(table, value) ? (table[value as keyof T] as Partial<ParsedSearch>) : undefined;

export function parseSearchQuery(input: string): ParsedSearch {
	const result: ParsedSearch = { query: "" };

	// Extract all operators
	let remaining = input;
	const matches: { fullMatch: string; op: string; value: string }[] = [];

	// `matchAll` works on its own copy of the expression, so no `lastIndex` is shared.
	for (const match of input.matchAll(OPERATOR_RE)) {
		const op = match[1].toLowerCase();
		const value = match[2] ?? match[3]; // quoted or unquoted
		matches.push({ fullMatch: match[0], op, value });
	}

	// Remove matched operators from the input to get the free-text query
	for (const m of matches) {
		remaining = remaining.replace(m.fullMatch, "");
	}

	// Clean up remaining text as the free-text query
	result.query = remaining.replace(/\s+/g, " ").trim();

	// Apply operators
	for (const { op, value } of matches) {
		switch (op) {
			case "from":
				result.from = value;
				break;
			case "to":
				result.to = value;
				break;
			case "subject":
				result.subject = value;
				break;
			case "in":
				result.folder = value.toLowerCase();
				break;
			case "is":
				Object.assign(result, meaningOf(IS_VALUES, value.toLowerCase()));
				break;
			case "has":
				Object.assign(result, meaningOf(HAS_VALUES, value.toLowerCase()));
				break;
			case "label":
				result.label = value;
				break;
			case "before":
				result.date_end = normalizeDate(value);
				break;
			case "after":
				result.date_start = normalizeDate(value);
				break;
		}
	}

	return result;
}

/**
 * Normalize a date string to ISO format. Accepts YYYY-MM-DD or various
 * Date-parseable strings.
 */
function normalizeDate(value: string): string | undefined {
	try {
		const d = new Date(value);
		if (Number.isNaN(d.getTime())) return undefined;
		return d.toISOString();
	} catch {
		return undefined;
	}
}

/** What the search options dialog collects. Dates are days, as a date field gives them. */
export interface SearchOptions {
	words: string;
	from: string;
	to: string;
	subject: string;
	/** A folder id, or "" for everywhere. */
	folder: string;
	/** A label's name, or "" for any. */
	label: string;
	hasAttachment: boolean;
	unreadOnly: boolean;
	after: string;
	before: string;
}

export const NO_SEARCH_OPTIONS: SearchOptions = {
	words: "",
	from: "",
	to: "",
	subject: "",
	folder: "",
	label: "",
	hasAttachment: false,
	unreadOnly: false,
	after: "",
	before: "",
};

/** A value as an operator takes it: quoted when it has a space, never with a quote inside. */
export function operand(value: string): string {
	const clean = value.replace(/"/g, "").trim();
	return /\s/.test(clean) ? `"${clean}"` : clean;
}

/** The query that says the same as the options, in the form `parseSearchQuery` reads. */
export function buildSearchQuery(options: SearchOptions): string {
	const parts: string[] = [];
	const add = (operator: string, value: string) => {
		if (operand(value) !== "") parts.push(`${operator}:${operand(value)}`);
	};
	add("from", options.from);
	add("to", options.to);
	add("subject", options.subject);
	add("in", options.folder);
	add("label", options.label);
	if (options.hasAttachment) parts.push("has:attachment");
	if (options.unreadOnly) parts.push("is:unread");
	add("after", options.after);
	add("before", options.before);
	const words = options.words.replace(/\s+/g, " ").trim();
	if (words !== "") parts.push(words);
	return parts.join(" ");
}

/** The options a query stands for, to fill the dialog with what the search box already says. */
export function searchOptionsOf(query: string): SearchOptions {
	const parsed = parseSearchQuery(query);
	return {
		words: parsed.query,
		from: parsed.from ?? "",
		to: parsed.to ?? "",
		subject: parsed.subject ?? "",
		folder: parsed.folder ?? "",
		label: parsed.label ?? "",
		hasAttachment: parsed.has_attachment === true,
		unreadOnly: parsed.is_read === false,
		after: parsed.date_start?.slice(0, 10) ?? "",
		before: parsed.date_end?.slice(0, 10) ?? "",
	};
}

/** Whether a query carries an operator such as `has:attachment`, as a word of its own. */
export function hasOperator(query: string, operator: string): boolean {
	return query.split(/\s+/).some((word) => word.toLowerCase() === operator.toLowerCase());
}

/** The query with an operator added, or taken out when it is there. Nothing else changes. */
export function toggleOperator(query: string, operator: string): string {
	const words = query.split(/\s+/).filter((word) => word !== "");
	return hasOperator(query, operator)
		? words.filter((word) => word.toLowerCase() !== operator.toLowerCase()).join(" ")
		: [...words, operator].join(" ");
}
