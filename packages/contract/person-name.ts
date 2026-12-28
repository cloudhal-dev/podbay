// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What a person's name may be, for the Worker, which decides, and the app, which says so before
 * it asks. Others see the name beside the person's sign-in address, so it must not be able to
 * bend the line it stands in: no control character, no line break, nothing that changes the
 * direction of text or cannot be seen. The two joiners (U+200C, U+200D) are taken, because names
 * in Persian and in several scripts of India are written with them.
 */

/** Characters in a name once it is trimmed. */
export const MAX_PERSON_NAME = 120;

/** Controls, format characters but the two joiners, lone surrogates, private use, separators. */
const REFUSED = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/u;
/** Letters and a mark that are never drawn: with one, two names look the same and are not. */
const UNSEEN = /\u115f|\u1160|\u3164|\uffa0|\u034f/u;
/** A letter or a number that is drawn: a name of nothing else would look empty. */
const SEEN = /(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{N}]/u;

/** The name as it is kept, or `null` when it is not one. */
export function personName(given: string): string | null {
	const name = given.trim();
	const refused = REFUSED.test(name) || UNSEEN.test(name) || !SEEN.test(name);
	return refused || [...name].length > MAX_PERSON_NAME ? null : name;
}
