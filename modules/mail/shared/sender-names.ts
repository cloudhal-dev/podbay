// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A sender's name (ADR-0033): the words a stranger put before the address in `From`, kept when
 * the message is filed and shown beside the address, never instead of it. Pure, held by the unit
 * tests; the Worker cleans a name with it when a message is filed, and asks a stored name again
 * with it whenever a message is answered (decision 4).
 *
 * - **Cleaned once, by one function** (decision 2): a name of more than 1,000 characters is not
 *   read; a line break followed by a space or a tab (a folded header line) and every run of
 *   spaces and tabs become one space; every other space character becomes U+0020; the result is
 *   trimmed. Then the whole name is dropped when any character of it, as written or in NFKC form,
 *   is a control character, one that changes how a line reads, or one that is not shown: the test
 *   `hidesWhatTextSays` of `./recipient-names.ts`, shared with a recipient's name. What is left
 *   is cut to 120 characters, ADR-0012's limit for a name, and trimmed again.
 * - **A name shaped like an address is not kept** (decision 3): one that holds `@`, `<`, `>`,
 *   `‹`, `›` or `=?`, as written or in NFKC form (so `＠` counts as `@`), is no name at all, and
 *   the message is shown with its address alone.
 * - Commas, semicolons, colons and quotes are kept: `Brandt, Ilse` is a name, and this one is
 *   never written into a header.
 * - **A name stands beside a whole address, or not at all** (decision 6): a `From` with no
 *   address (words alone, an encoded word, an empty group) keeps no name, at filing and again when
 *   read, so a name is never shown in the place of an address. And a name with no letter or number
 *   (only marks, or a character drawn as blank such as U+2800) is no name.
 * - **A name decides nothing** (decisions 8 and 9): it never teaches the mailbox an address, and
 *   blocking, images and every other choice go by the address.
 */
import { hidesWhatTextSays } from "./recipient-names.ts";
import { isAddress } from "./rules.ts";

export const SENDER_NAME_LIMITS = {
	/** Characters of a name as given that are read at all: a longer one is not read. */
	given: 1000,
	/** Characters of a name as it is kept and shown: ADR-0012's limit for a name. */
	name: 120,
} as const;

/** The characters that make a name look like, or hold, an address (decision 3). */
const ADDRESS_MARKS = ["@", "<", ">", "‹", "›", "=?"] as const;

/** A line break that folds a header line: the parser may leave it before the space that follows. */
const FOLD = /\r?\n(?=[ \t])/g;
/** A space character other than the plain space, and the tab. */
const OTHER_SPACE = /[\t\p{Zs}]/gu;

/** A letter or a number, in any script: a name holds at least one. */
const SAYS_SOMETHING = /[\p{L}\p{N}]/u;

/**
 * Only the plain space is trimmed: a line break, a byte-order mark or another character that a
 * general trim takes off the ends is left for the refusals to see, and refuses the name.
 */
const spacesTrimmed = (text: string): string => text.replace(/^ +| +$/g, "");

/**
 * The name as it is kept, or `null` when there is none: nothing was given, it was too long to
 * read, it held a character that hides or bends what it says, or it looks like an address.
 */
export function senderName(given: unknown): string | null {
	if (typeof given !== "string" || given.length > SENDER_NAME_LIMITS.given) return null;
	const spaced = spacesTrimmed(
		given.replace(FOLD, "").replace(OTHER_SPACE, " ").replace(/ {2,}/g, " "),
	);
	for (const text of [spaced, spaced.normalize("NFKC")]) {
		for (const character of text) if (hidesWhatTextSays(character)) return null;
		if (ADDRESS_MARKS.some((mark) => text.includes(mark))) return null;
	}
	const name = spacesTrimmed([...spaced].slice(0, SENDER_NAME_LIMITS.name).join(""));
	return SAYS_SOMETHING.test(name) ? name : null;
}

/**
 * The name kept for a message whose sender, as its row keeps it, is `sender`: none unless that
 * is one whole address, so a name never stands where the address would be.
 */
export function senderNameBeside(sender: unknown, given: unknown): string | null {
	return typeof sender === "string" && isAddress(sender) ? senderName(given) : null;
}

/**
 * A stored name as it may be shown (decision 4): itself when the function gives it back
 * unchanged beside the row's sender, so a rule made stricter later applies to mail already
 * stored, and `null` otherwise.
 */
export function shownSenderName(stored: unknown, sender: unknown): string | null {
	return typeof stored === "string" && senderNameBeside(sender, stored) === stored ? stored : null;
}

/** An address in lower case to its sender's name, for the line of a conversation (decision 5). */
export type SenderNames = Record<string, string>;

/**
 * The names a conversation's line gives its participants: for each address of `participants`,
 * in lower case, the name of the newest message from it that has one. `named` is every message
 * of the conversation that keeps a name, with its sender and date; a name the function would
 * not give back now is passed over, and an address that is not a participant is left out.
 */
export function senderNamesOf(
	participants: string | null | undefined,
	named: readonly { sender: unknown; name: unknown; date: unknown }[],
): SenderNames {
	const wanted = new Set(
		(participants ?? "")
			.split(",")
			.map((one) => one.trim().toLowerCase())
			.filter((one) => one !== ""),
	);
	const newest = new Map<string, { name: string; date: string }>();
	for (const row of named) {
		if (typeof row.sender !== "string") continue;
		const address = row.sender.trim().toLowerCase();
		const name = shownSenderName(row.name, address);
		if (!wanted.has(address) || name === null) continue;
		const date = typeof row.date === "string" ? row.date : "";
		const before = newest.get(address);
		if (before === undefined || date > before.date) newest.set(address, { name, date });
	}
	return Object.fromEntries([...newest].map(([address, { name }]) => [address, name]));
}
