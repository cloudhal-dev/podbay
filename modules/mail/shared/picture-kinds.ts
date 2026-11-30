// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What of pictures the app's first load needs (ADR-0028, ADR-0044): the one rule a picture's kind
 * is read from its first bytes by, the codes a picture is refused with, and a picture's text for
 * people who do not see it. The rest is in `./pictures.ts`, which only the Worker and parts of
 * the app loaded later use, so it stays out of the first load (rule D13).
 */

type Bytes = Uint8Array;

/** Whether `bytes` hold the characters of `text` from `at` on. */
function hasText(bytes: Bytes, at: number, text: string): boolean {
	if (bytes.length < at + text.length) return false;
	for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
	return true;
}

function hasBytes(bytes: Bytes, expected: readonly number[]): boolean {
	return bytes.length >= expected.length && expected.every((byte, i) => bytes[i] === byte);
}

/** An AVIF file is an ISO media file whose first box, `ftyp`, names the brand `avif` or `avis`. */
function isAvif(bytes: Bytes): boolean {
	if (!hasText(bytes, 4, "ftyp")) return false;
	const boxSize =
		(((bytes[0] ?? 0) << 24) |
			((bytes[1] ?? 0) << 16) |
			((bytes[2] ?? 0) << 8) |
			(bytes[3] ?? 0)) >>>
		0;
	if (boxSize < 16 || boxSize > bytes.length) return false;
	const brand = (at: number) => hasText(bytes, at, "avif") || hasText(bytes, at, "avis");
	// The major brand, then after the minor version the compatible brands.
	if (brand(8)) return true;
	for (let at = 16; at + 4 <= boxSize; at += 4) if (brand(at)) return true;
	return false;
}

/**
 * The plain kinds of picture, each with its own signature: whether bytes begin as a file of that
 * kind does. The keys are the types `isShowableImage` says yes to (`test/unit/pictures.test.ts`
 * holds the two lists equal), and each key is the type the bytes are given.
 */
export const PICTURE_SIGNATURES: Readonly<Record<string, (bytes: Bytes) => boolean>> = {
	"image/png": (bytes) => hasBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	"image/jpeg": (bytes) => hasBytes(bytes, [0xff, 0xd8, 0xff]),
	"image/gif": (bytes) => hasText(bytes, 0, "GIF87a") || hasText(bytes, 0, "GIF89a"),
	"image/webp": (bytes) => hasText(bytes, 0, "RIFF") && hasText(bytes, 8, "WEBP"),
	"image/avif": isAvif,
	"image/bmp": (bytes) => hasText(bytes, 0, "BM"),
};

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
