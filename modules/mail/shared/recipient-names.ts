// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A recipient's name (ADR-0024): what both sides need. Pure, held by the unit tests.
 *
 * - **A name never decides where a message goes** (decisions 2 and 3). `to`, `cc` and `bcc`
 *   hold addresses only; names travel beside them in `recipient_names`, a map from an address
 *   in lower case to its name. Every count, check and recipient list is read from the three
 *   fields, never from the map.
 * - **The map names recipients only** (decision 4): an address in it that is not one of the
 *   message's recipients, or more than `RECIPIENT_NAME_LIMITS.entries` of them, refuses it whole.
 * - **Which names are taken** (decision 5): 1 to 120 characters once trimmed, and none of a
 *   control character, a character that changes how a line reads (`changesHowTextReads`, the
 *   set the original's view marks), a character that is not shown (`\p{Cf}`, default
 *   ignorables), a space other than U+0020, `=?`, or `@ < > ‹ › " \ , ; :`, as written or in
 *   NFKC form. No recipient's name can hold, or look like, an address, and none can end a
 *   header line. A comma, a semicolon and a colon wait for the ledger
 *   (`runtime.send_email.display_name`).
 * - **A lookup is by own key** (`nameOf`): a map is a plain object, and `__proto__` or
 *   `constructor` names nobody.
 */
import { KNOWN_LIMITS } from "./known-addresses.ts";
import { MAX_RECIPIENTS } from "./sending-limits.ts";

/** The code a route answers a name it does not take with. */
export const RECIPIENT_NAME_CODE = "RECIPIENT_NAME";

export const RECIPIENT_NAME_LIMITS = {
	/** Characters in a name once it is trimmed: ADR-0012's limit for a known address's name. */
	name: KNOWN_LIMITS.name,
	/** Names in one message: never more than it has recipients. */
	entries: MAX_RECIPIENTS,
	/** Characters of a name as given that are read at all: a longer one is refused unread. */
	given: 1000,
	/** Characters of an address that is a key of the map: the longest address that is kept. */
	key: KNOWN_LIMITS.address,
} as const;

/** An address in lower case to the name a person gave it. */
export type RecipientNames = Record<string, string>;

/**
 * Whether a character makes a line read otherwise than its characters stand without being a
 * control character: one that changes the direction of text, a separator that would break the
 * line, or one that takes no room at all. The original's view draws each as a mark
 * (`modules/mail/app/lib/original-text.ts`); a name refuses them.
 */
export function changesHowTextReads(code: number): boolean {
	if (code === 0x061c || code === 0x00ad || code === 0xfeff) return true;
	// Zero-width characters and the marks, embeddings and overrides of direction.
	if (code >= 0x200b && code <= 0x200f) return true;
	// Line and paragraph separators, and more embeddings and overrides.
	if (code >= 0x2028 && code <= 0x202e) return true;
	// The word joiner, invisible operators, isolates and the deprecated format characters.
	return code >= 0x2060 && code <= 0x206f;
}

/** Whether a character is a control character: C0 (tab and line feed included), DEL and C1. */
export function isControl(code: number): boolean {
	return code < 0x20 || (code >= 0x7f && code <= 0x9f);
}

/**
 * What no name may hold, as written and in its NFKC form (so `＠`, `﹫` and `＜` count as `@` and
 * `<`): an address's marks and the angle quotes that look like them, a quote and its escape,
 * and the separators of a list and of a header. A comma, a semicolon and a colon wait for the
 * ledger to record how the service quotes a name (`runtime.send_email.display_name`).
 */
const REFUSED_IN_NAME = new Set(["@", "<", ">", "‹", "›", '"', "\\", ",", ";", ":"]);

/** Characters that take no room or are not shown: format characters and default-ignorables. */
const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
/** A space character: only the plain space U+0020 is taken in a name. */
const SPACE = /\p{Zs}/u;

/**
 * Whether one character hides or bends what a line says: a control character, one that changes
 * how a line reads, or one that is not shown. A recipient's name refuses it, and so does a
 * sender's (ADR-0033, decision 2): the one test both names share.
 */
export function hidesWhatTextSays(character: string): boolean {
	const code = character.codePointAt(0) ?? 0;
	return isControl(code) || changesHowTextReads(code) || UNSEEN.test(character);
}

/** Whether one character is refused in a name (decision 5, and what the review added). */
function refusedInName(character: string): boolean {
	return (
		hidesWhatTextSays(character) ||
		(character !== " " && SPACE.test(character)) ||
		REFUSED_IN_NAME.has(character)
	);
}

/**
 * The name as it is kept, or `null` when it is not taken. Every character of what was given is
 * asked, before it is trimmed, as written and in its NFKC form: a line break at the end refuses
 * a name as one in the middle does, and a character that only looks like a refused one is
 * refused. `=?`, which starts an encoded word that could decode to an address, is refused too.
 * Only spaces are trimmed.
 */
export function recipientName(given: string): string | null {
	if (given.length > RECIPIENT_NAME_LIMITS.given) return null;
	const folded = given.normalize("NFKC");
	for (const text of [given, folded]) {
		if (text.includes("=?")) return null;
		for (const character of text) if (refusedInName(character)) return null;
	}
	const name = given.replace(/^ +| +$/g, "");
	const length = [...name].length;
	return length >= 1 && length <= RECIPIENT_NAME_LIMITS.name ? name : null;
}

/** The addresses of a field as a request or a row has it, each in lower case. */
export function addressesIn(field: string | readonly string[] | null | undefined): string[] {
	if (field === undefined || field === null) return [];
	const pieces = typeof field === "string" ? field.split(",") : field;
	return pieces.map((one) => one.trim().toLowerCase()).filter((one) => one !== "");
}

/** Why a map of names is refused: its shape or whom it names, or one of its names. */
export type NamesRefusal = "map" | "name";

/**
 * Checks the names a request gives against the message's recipients, as To, Cc and Bcc have
 * them. Gives the map as it is kept (names trimmed, `null` when there is none), or why it is
 * refused. A map is refused whole: nothing of it is kept when any part is wrong.
 */
export function checkedNames(
	given: unknown,
	recipients: readonly (string | readonly string[] | null | undefined)[],
): { names: RecipientNames | null } | { refused: NamesRefusal } {
	if (given === undefined || given === null) return { names: null };
	if (typeof given !== "object" || Array.isArray(given)) return { refused: "map" };
	const entries = Object.entries(given);
	if (entries.length > RECIPIENT_NAME_LIMITS.entries) return { refused: "map" };
	const allowed = new Set(recipients.flatMap((field) => addressesIn(field)));
	const kept: [string, string][] = [];
	for (const [address, name] of entries) {
		// Keys are addresses in lower case, as the recipients are compared.
		if (!allowed.has(address)) return { refused: "map" };
		if (typeof name !== "string") return { refused: "map" };
		const taken = recipientName(name);
		if (taken === null) return { refused: "name" };
		kept.push([address, taken]);
	}
	return { names: kept.length === 0 ? null : Object.fromEntries(kept) };
}

/**
 * The names a row keeps, as far as they name its recipients now. A column that is not a map of
 * text, and a name that is not taken any more, give nothing: a stored name is asked again
 * before it is used.
 */
export function storedNames(
	stored: string | null | undefined,
	recipients: readonly (string | readonly string[] | null | undefined)[],
): RecipientNames {
	if (stored === undefined || stored === null || stored === "") return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(stored);
	} catch {
		return {};
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
	return namesFor(parsed as Record<string, unknown>, recipients);
}

/**
 * The names of a map that belong to the recipients now, each asked again: a name whose
 * address was taken off goes with it, and one that is not taken is left out.
 */
export function namesFor(
	names: Readonly<Record<string, unknown>>,
	recipients: readonly (string | readonly string[] | null | undefined)[],
): RecipientNames {
	const allowed = new Set(recipients.flatMap((field) => addressesIn(field)));
	const kept: [string, string][] = [];
	for (const [address, name] of Object.entries(names)) {
		if (!allowed.has(address) || typeof name !== "string") continue;
		const taken = recipientName(name);
		if (taken !== null) kept.push([address, taken]);
	}
	return Object.fromEntries(kept);
}

/**
 * The name a map gives an address, by the address in lower case and as the map's own key only:
 * `__proto__`, `constructor` and the rest of what every object has name nobody.
 */
export function nameOf(
	names: Readonly<Record<string, string>>,
	address: string,
): string | undefined {
	const key = address.toLowerCase();
	return Object.hasOwn(names, key) ? names[key] : undefined;
}

/** The column a map is kept in: JSON text, or `null` when it names nobody. */
export const namesColumn = (names: RecipientNames | null): string | null =>
	names === null || Object.keys(names).length === 0 ? null : JSON.stringify(names);
