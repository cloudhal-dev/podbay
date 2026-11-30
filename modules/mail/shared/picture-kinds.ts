// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What of pictures the app's first load needs (ADR-0044): the codes a picture is refused with, and
 * a picture's text for people who do not see it. The rule a picture's kind is read by is in
 * `./picture-signatures.ts`. The rest is in `./pictures.ts`, which only the Worker and parts of
 * the app loaded later use, so it stays out of the first load (rule D13).
 */

/** The text for people who do not see a picture, at most (decision 15). */
export const MAX_PICTURE_TEXT_CHARS = 250;

/** The codes a picture is refused with (ADR-0044, decisions 7 and 9). */
export const PICTURE_CODES = {
	/** The bytes are not of a kind a picture in the text may be. */
	kind: "PICTURE_KIND",
	/** One picture over 2 MiB, or the pictures of a message over 8 MiB. */
	tooLarge: "PICTURE_TOO_LARGE",
	/** A source that is `data:` or `blob:`, or a `cid:` that names no picture of the message. */
	source: "PICTURE_SOURCE",
} as const;

/**
 * A text for people who do not see a picture, as the writer gave it: plain text on one line,
 * without the characters that change how text reads, at most 250 characters. `null` for none.
 */
export function pictureText(text: string): string | null {
	const plain = text
		// biome-ignore lint/suspicious/noControlCharactersInRegex: the controls are what is taken out
		.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
		.replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return plain === "" ? null : [...plain].slice(0, MAX_PICTURE_TEXT_CHARS).join("");
}
