// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A picture by its bytes, and a picture in the text of a message (ADR-0028, decision 4; ADR-0044).
 * Pure functions that the app and the Worker both run, so the two decide a kind by one rule:
 *
 * - **The kind is read from the first bytes**, each kind by its own signature, and the type is
 *   the word of this table, never a type a sender, a person or a request gave (ADR-0028,
 *   decision 4; ADR-0044, decision 7).
 * - **A picture in the text** is a part of the message marked `inline`, which the text names by
 *   `cid:` (ADR-0044, decision 6). It is one of four kinds (question 1), at most 2 MiB, and the
 *   pictures of one message are at most 8 MiB together (question 2): what Podbay's own reader
 *   draws, so a message shows in Sent as it was written.
 * - **A source in the text** (`src`, `srcset`) is never `data:` or `blob:`, and a `cid:` names a
 *   picture of the message (decision 9). `sourceVerdict` decides one value; the Worker reads the
 *   values with `HTMLRewriter` (`modules/mail/worker/lib/picture-sources.ts`).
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

/** The kinds a picture in the text of a message may be (ADR-0044, question 1). Never SVG. */
export const INLINE_PICTURE_TYPES: readonly string[] = [
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
];

/** How many of a picture's first bytes decide its kind among `INLINE_PICTURE_TYPES`. */
export const PICTURE_HEAD_BYTES = 16;

/** One picture in the text of a message, at most (ADR-0044, question 2). */
export const MAX_PICTURE_BYTES = 2 * 1024 * 1024;
/** The pictures in the text of one message, together, at most (question 2). */
export const MAX_PICTURES_BYTES = 8 * 1024 * 1024;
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
 * The kind the bytes are of among `INLINE_PICTURE_TYPES`, as its type, or `null`. Only the
 * beginning is read; whatever was declared about them is not.
 */
export function inlinePictureKind(bytes: Bytes): string | null {
	for (const type of INLINE_PICTURE_TYPES) {
		if (PICTURE_SIGNATURES[type]?.(bytes) === true) return type;
	}
	return null;
}

/** The host every content id Podbay makes ends with: a name that is never a real host. */
export const CONTENT_ID_HOST = "podbay.invalid";

/** 32 hexadecimal digits (128 bits) at `podbay.invalid`: the only form Podbay makes (decision 6). */
const PODBAY_CONTENT_ID = /^[0-9a-f]{32}@podbay\.invalid$/;

/** Whether a content id is one Podbay made. */
export const isPodbayContentId = (value: string): boolean => PODBAY_CONTENT_ID.test(value);

/**
 * A new content id: 128 random bits, written `<hex>@podbay.invalid` (decision 6). Nothing of a
 * request becomes part of it.
 */
export function newContentId(
	random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>,
): string {
	const bytes = random(new Uint8Array(16));
	return `${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}@${CONTENT_ID_HOST}`;
}

const NAMED_REFERENCES: Record<string, string> = {
	colon: ":",
	tab: "\t",
	newline: "\n",
	lt: "<",
	gt: ">",
	amp: "&",
	quot: '"',
	apos: "'",
	nbsp: " ",
	sol: "/",
};

/**
 * Whether a value holds a numeric character reference. The app never writes one in a source, and
 * a browser reads forms of them (leading zeros, no semicolon) that a check would have to copy
 * exactly: a source with one is refused whole, whatever it decodes to.
 */
const NUMERIC_REFERENCE = "&#";

/** The named character references of a value decoded; one this does not know is left as it is. */
function decodeNamed(value: string): string {
	return value.replace(/&([a-z]+);?/gi, (whole: string, name: string) => {
		return NAMED_REFERENCES[name.toLowerCase()] ?? whole;
	});
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: the controls are what is taken out
const SPACES_AND_CONTROLS = /[\u0000-\x20\u007f]/g;

/**
 * A source as a browser reads its scheme: named character references decoded, and every ASCII
 * space, tab, line break and control character taken out (a browser drops them inside an
 * address). A reference this does not know is left as it is, and then reads as no scheme Podbay
 * takes.
 */
function plainSource(value: string): string {
	return decodeNamed(value).replace(SPACES_AND_CONTROLS, "").toLowerCase();
}

/** What a source in the text is: one Podbay leaves as it is, or one it refuses (decision 9). */
export type SourceVerdict =
	| { readonly is: "kept" }
	| { readonly is: "picture"; readonly id: string }
	| {
			readonly is: "refused";
	  };

/**
 * Decides one source of the text (`src`, or one address of a `srcset`). `data:` and `blob:` are
 * refused, and so is a `cid:` that names no picture of `parts` (the content ids of the message's
 * pictures in the text), or a source whose scheme cannot be read plainly. A remote address is
 * left as it is: the app never puts one in, and a signature's are not decided by ADR-0044.
 */
export function sourceVerdict(value: string, parts: ReadonlySet<string>): SourceVerdict {
	if (value.includes(NUMERIC_REFERENCE)) return { is: "refused" };
	const plain = plainSource(value);
	if (plain.startsWith("data:") || plain.startsWith("blob:")) return { is: "refused" };
	const colon = plain.indexOf(":");
	// A reference left undecoded before the scheme ends: what a browser makes of it is not known.
	if (plain.slice(0, colon === -1 ? plain.length : colon).includes("&")) return { is: "refused" };
	if (!plain.startsWith("cid:")) return { is: "kept" };
	// The content id as the part has it: without angle brackets, as written after `cid:`.
	const id = plain.slice(4).replace(/^<|>$/g, "");
	return parts.has(id) ? { is: "picture", id } : { is: "refused" };
}

/**
 * The addresses of a `srcset`, read as a browser reads them: an address runs to the next space
 * (a `data:` address holds commas of its own), and its descriptors to the next comma outside
 * brackets. It is read after its named references are decoded, as a browser decodes the attribute
 * before it reads it; a value with a numeric reference is given back whole, for `sourceVerdict`
 * to refuse.
 */
export function srcsetSources(raw: string): string[] {
	if (raw.includes(NUMERIC_REFERENCE)) return [raw];
	const value = decodeNamed(raw);
	const found: string[] = [];
	const space = (char: string | undefined) => char !== undefined && /\s/.test(char);
	let at = 0;
	while (at < value.length) {
		while (at < value.length && (space(value[at]) || value[at] === ",")) at += 1;
		if (at >= value.length) break;
		let end = at;
		while (end < value.length && !space(value[end])) end += 1;
		let address = value.slice(at, end);
		at = end;
		if (address.endsWith(",")) address = address.replace(/,+$/, "");
		else {
			let depth = 0;
			while (at < value.length) {
				const char = value[at];
				at += 1;
				if (char === "(") depth += 1;
				else if (char === ")") depth = Math.max(0, depth - 1);
				else if (char === "," && depth === 0) break;
			}
		}
		if (address !== "") found.push(address);
	}
	return found;
}

/**
 * The addresses a piece of CSS loads (a `style` attribute, or the text of a `<style>`): each
 * `url(…)`, or `null` when the CSS is refused whole. CSS has escapes of its own (`\64 ata:`) and
 * other ways to name an address (`image-set("…")`, `@import "…"`), so CSS that holds a backslash,
 * a numeric character reference, or `data:` or `blob:` anywhere (comments and spaces taken out,
 * in any case) is refused; the app writes none of these.
 */
export function styleSources(css: string): string[] | null {
	if (css.includes("\\") || css.includes(NUMERIC_REFERENCE)) return null;
	const plain = plainSource(withoutComments(decodeNamed(css)));
	if (plain.includes("data:") || plain.includes("blob:")) return null;
	return urlsOf(css);
}

/**
 * CSS without its comments; an unclosed comment runs to the end, as CSS reads it. A scan, never
 * a regular expression: the text is a stranger's and may be long (one pass over it).
 */
function withoutComments(css: string): string {
	let out = "";
	let at = 0;
	while (at < css.length) {
		const open = css.indexOf("/*", at);
		if (open === -1) return out + css.slice(at);
		out += css.slice(at, open);
		const close = css.indexOf("*/", open + 2);
		if (close === -1) return out;
		at = close + 2;
	}
	return out;
}

const isCssSpace = (char: string | undefined) =>
	char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f";

/**
 * The address of each `url(…)` of CSS, quoted or not, in the order they stand. A scan that moves
 * forward only, so its time grows with the text and never with the square of it.
 */
function urlsOf(css: string): string[] {
	const lower = css.toLowerCase();
	const found: string[] = [];
	let at = 0;
	while (at < css.length) {
		const start = lower.indexOf("url(", at);
		if (start === -1) break;
		let from = start + 4;
		while (isCssSpace(css[from])) from += 1;
		const quote = css[from];
		if (quote === '"' || quote === "'") {
			const end = css.indexOf(quote, from + 1);
			if (end === -1) {
				found.push(css.slice(from + 1));
				break;
			}
			found.push(css.slice(from + 1, end));
			at = end + 1;
			continue;
		}
		const end = css.indexOf(")", from);
		if (end === -1) {
			found.push(css.slice(from).trim());
			break;
		}
		found.push(css.slice(from, end).trim());
		at = end + 1;
	}
	return found;
}

/**
 * The text a picture starts with for people who do not see it (ADR-0044, question 4): the
 * file's name without its extension, as plain text on one line, at most 250 characters. `null`
 * when the name gives none (a pasted picture has none), and the app then says "Picture" in the
 * writer's language.
 */
export function pictureTextOf(filename: string | null | undefined): string | null {
	const name = (filename ?? "").trim();
	const dot = name.lastIndexOf(".");
	return pictureText(dot > 0 ? name.slice(0, dot) : name);
}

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

/** The extension a file of each kind is named with. */
const EXTENSIONS: Readonly<Record<string, string>> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/gif": "gif",
	"image/webp": "webp",
};

/**
 * The name a picture's file is stored under: the name it came with, or for a pasted picture
 * without one `base` and the kind's extension.
 */
export function pictureFilename(filename: string | null | undefined, type: string, base: string) {
	const given = (filename ?? "").trim();
	return given !== "" ? given : `${base}.${EXTENSIONS[type] ?? "png"}`;
}
