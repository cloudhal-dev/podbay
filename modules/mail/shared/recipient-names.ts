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
 *   set the original's view marks), or `@ < > " \ , ;`. No name can hold, or look like, an
 *   address, and none can end a header line. A comma and a semicolon wait for the ledger
 *   (`runtime.send_email.display_name`).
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
} as const;

/** An address in lower case to the name a person gave it. */
export type RecipientNames = Record<string, string>;

/**
 * Whether a character makes a line read otherwise than its characters stand without being a
 * control character: one that changes the direction of text, a separator that would break the
 * line, or one that takes no room at all. The original's view draws each as a mark
 * (`app/lib/original-text.ts`); a name refuses them.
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

/** What no name may hold: an address's marks, a quote and its escape, and list separators. */
const REFUSED_IN_NAME = new Set(["@", "<", ">", '"', "\\", ",", ";"]);

/**
 * The name as it is kept, or `null` when it is not taken. Every character of what was given is
 * asked, before it is trimmed: a line break at the end refuses a name as one in the middle
 * does. Only spaces are trimmed.
 */
export function recipientName(given: string): string | null {
	for (const character of given) {
		const code = character.codePointAt(0) ?? 0;
		if (isControl(code) || changesHowTextReads(code) || REFUSED_IN_NAME.has(character)) {
			return null;
		}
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

/** The column a map is kept in: JSON text, or `null` when it names nobody. */
export const namesColumn = (names: RecipientNames | null): string | null =>
	names === null || Object.keys(names).length === 0 ? null : JSON.stringify(names);
