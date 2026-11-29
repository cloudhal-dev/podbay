// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What the search box offers while it has focus (ADR-0026, decision 8), as pure functions: the
 * person's own past searches, the operators of the grammar by name, with their values where the
 * grammar has a closed list of them and the mailbox's labels for `label:`, and known addresses
 * as `from:` and `to:`. The operators come from the parser's own list (`SEARCH_OPERATORS`), so
 * the box never offers one the parser does not read. Dates are not offered.
 */
import { KNOWN_LIMITS, typedForCompletion } from "@podbay/mail/shared";
import { m, t } from "~/i18n";
import type { PastSearch } from "~/lib/past-searches";
import { placeName } from "~/lib/places";
import { operand, SEARCH_OPERATORS, type SearchOperator } from "~/lib/search-parser";

/** Past searches offered at once (decision 8). */
export const PAST_OFFERED = 5;
/** Known addresses offered at once: as many as the mailbox answers (ADR-0012, decision 19). */
export const ADDRESSES_OFFERED = KNOWN_LIMITS.suggestions;

/** A few words of what each operator does: one for every operator of the parser's list. */
export const OPERATOR_WORDS: Readonly<Record<SearchOperator, string>> = {
	from: m("Who sent it"),
	to: m("Who it was sent to"),
	subject: m("Words in the subject"),
	in: m("A place, such as the inbox"),
	is: m("Unread, read, starred or muted"),
	has: m("With an attachment"),
	label: m("Carries a label"),
	before: m("Before a day, written as 2026-01-31"),
	after: m("After a day, written as 2026-01-31"),
};

/** The words for the values of `is:` and `has:`; a value without words here has none. */
const VALUE_WORDS: Readonly<Record<string, string>> = {
	"is:unread": m("Unread"),
	"is:read": m("Read"),
	"is:starred": m("Starred"),
	"is:unstarred": m("Not starred"),
	"is:muted": m("Muted"),
	"has:attachment": m("Has an attachment"),
};

/** One offer. `text` is what it puts in the box; `about` says what it does, or is null. */
export interface Offer {
	kind: "past" | "operator" | "address";
	text: string;
	about: string | null;
}

/** The text before the word being typed, and that word: what follows the last space. */
export function wordBeingTyped(text: string): { before: string; word: string } {
	const at = Math.max(text.lastIndexOf(" "), text.lastIndexOf("\t"), text.lastIndexOf("\n"));
	return { before: text.slice(0, at + 1), word: text.slice(at + 1) };
}

/**
 * The text of the box once an offer is chosen: a past search is the whole text; anything else
 * replaces the word being typed. A whole operator with its value is followed by a space, so the
 * next word can be typed; an operator's name alone waits for its value.
 */
export function chosen(text: string, offer: Offer): string {
	if (offer.kind === "past") return offer.text;
	const { before } = wordBeingTyped(text);
	return `${before}${offer.text}${offer.text.endsWith(":") ? "" : " "}`;
}

/** Past searches that contain what is typed, newest first; with nothing typed, the newest. */
export function pastOffers(past: readonly PastSearch[], typed: string): Offer[] {
	const wanted = typed.trim().toLowerCase();
	return past
		.filter((one) => wanted === "" || one.q.toLowerCase().includes(wanted))
		.slice(0, PAST_OFFERED)
		.map((one) => ({ kind: "past", text: one.q, about: null }));
}

/**
 * The operators whose name begins with the word being typed, each with its words; once the
 * word has its colon, the values of `in:`, `is:` and `has:` from the parser's own list and the
 * mailbox's labels for `label:` that begin with what follows it.
 */
export function operatorOffers(word: string, labels: readonly string[]): Offer[] {
	if (word === "") return [];
	const colon = word.indexOf(":");
	if (colon < 0) {
		const wanted = word.toLowerCase();
		return SEARCH_OPERATORS.filter((one) => one.name.startsWith(wanted)).map((one) => ({
			kind: "operator",
			text: `${one.name}:`,
			about: t(OPERATOR_WORDS[one.name]),
		}));
	}
	const name = word.slice(0, colon).toLowerCase();
	const rest = word
		.slice(colon + 1)
		.replace(/^"/, "")
		.toLowerCase();
	if (name === "label") {
		return labels
			.filter((label) => label.toLowerCase().startsWith(rest))
			.map((label) => ({ kind: "operator", text: `label:${operand(label)}`, about: null }));
	}
	const operator = SEARCH_OPERATORS.find((one) => one.name === name);
	if (operator === undefined) return [];
	return (operator.values as readonly string[])
		.filter((value) => value.startsWith(rest))
		.map((value) => {
			const text = `${operator.name}:${value}`;
			const words = operator.name === "in" ? placeName(value) : VALUE_WORDS[text];
			return {
				kind: "operator",
				text,
				about: words === undefined ? null : operator.name === "in" ? words : t(words),
			};
		});
}

/**
 * Whether known addresses may be asked for: only by a member who may write from the mailbox,
 * as the route's right says (ADR-0012, decision 18). A reader, or a role not known yet, is
 * offered no address and nothing is asked (ADR-0026, decision 9).
 */
export function asksForAddresses(role: string | undefined): boolean {
	return role === "owner" || role === "sender";
}

/**
 * What the mailbox is asked for while the word being typed is `from:` or `to:` with 1 to 64
 * characters after it, or null when nothing is to be asked.
 */
export function addressAsked(word: string): { operator: "from" | "to"; typed: string } | null {
	const found = /^(from|to):(.*)$/i.exec(word);
	if (found === null) return null;
	const typed = typedForCompletion(found[2] ?? "");
	if (typed === null) return null;
	return { operator: (found[1] ?? "").toLowerCase() as "from" | "to", typed };
}

/** Known addresses as the operator that asked for them, at most `ADDRESSES_OFFERED`. */
export function addressOffers(operator: "from" | "to", addresses: readonly string[]): Offer[] {
	return addresses
		.slice(0, ADDRESSES_OFFERED)
		.map((address) => ({ kind: "address", text: `${operator}:${address}`, about: null }));
}

/**
 * Everything offered for what the box says, in order: past searches, then the operators, then
 * known addresses. With nothing typed, only past searches.
 */
export function offersFor(
	text: string,
	past: readonly PastSearch[],
	labels: readonly string[],
	addresses: readonly string[],
): Offer[] {
	const { word } = wordBeingTyped(text);
	const asked = addressAsked(word);
	return [
		...pastOffers(past, text),
		...operatorOffers(word, labels),
		...(asked === null ? [] : addressOffers(asked.operator, addresses)),
	];
}
