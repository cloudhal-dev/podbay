// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * An attached picture looked at in the app (ADR-0028, boundary B2). The bytes are a stranger's,
 * and so are the name, the declared type and the size, so a picture is drawn only when all of
 * these hold:
 *
 * - it is offered (decision 3): a plain kind (`isShowableImage`, never SVG), nothing that
 *   `attachmentRisk` names, at most 20 MiB, and not in Spam;
 * - its bytes are checked before they are drawn (decision 4): exactly as many as its row says,
 *   beginning as its declared kind begins, and made into a `Blob` with the type from the list
 *   below, never a type the server or the sender gave.
 *
 * What draws it is an `<img>` in the app's own dialog (`app/components/PictureViewer.tsx`).
 */
import { attachmentRisk, Folders, isShowableImage } from "@podbay/mail/shared";
import type { Attachment } from "~/types";

/** The largest picture the app offers to show (ADR-0028, decision 3). */
export const MAX_SHOWN_PICTURE_BYTES = 20 * 1024 * 1024;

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

interface PictureKind {
	/** The type the app gives the bytes: its own word, never the sender's or the server's. */
	readonly type: string;
	/** Whether the bytes begin as a file of this kind does. */
	readonly begins: (bytes: Bytes) => boolean;
}

/**
 * The plain kinds, each with its own signature. The keys are the image types `isShowableImage`
 * says yes to, and `test/unit/pictures.test.ts` holds the two lists equal.
 */
export const PICTURE_KINDS: Readonly<Record<string, PictureKind>> = {
	"image/png": {
		type: "image/png",
		begins: (bytes) => hasBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	},
	"image/jpeg": { type: "image/jpeg", begins: (bytes) => hasBytes(bytes, [0xff, 0xd8, 0xff]) },
	"image/gif": {
		type: "image/gif",
		begins: (bytes) => hasText(bytes, 0, "GIF87a") || hasText(bytes, 0, "GIF89a"),
	},
	"image/webp": {
		type: "image/webp",
		begins: (bytes) => hasText(bytes, 0, "RIFF") && hasText(bytes, 8, "WEBP"),
	},
	"image/avif": { type: "image/avif", begins: isAvif },
	"image/bmp": { type: "image/bmp", begins: (bytes) => hasText(bytes, 0, "BM") },
};

/** The kind a declared type names, read as `isShowableImage` reads it, or null. */
export function pictureKind(mimetype: string | null | undefined): PictureKind | null {
	if (!isShowableImage(mimetype)) return null;
	const type = (mimetype ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
	return Object.hasOwn(PICTURE_KINDS, type) ? (PICTURE_KINDS[type] ?? null) : null;
}

/**
 * Whether a file gets "Show" beside its download (ADR-0028, decisions 3 and 8). `folderId` is
 * the place of the message the file belongs to; a message whose place is not known is not
 * known to be outside Spam, and offers nothing.
 */
export function offersShow(
	attachment: Pick<Attachment, "filename" | "mimetype" | "size">,
	folderId: string | null | undefined,
): boolean {
	return (
		typeof folderId === "string" &&
		folderId !== "" &&
		folderId !== Folders.SPAM &&
		pictureKind(attachment.mimetype) !== null &&
		attachmentRisk(attachment) === null &&
		Number.isInteger(attachment.size) &&
		attachment.size > 0 &&
		attachment.size <= MAX_SHOWN_PICTURE_BYTES
	);
}

/**
 * The picture the bytes make, or null when they may not be drawn (decision 4): another number
 * of bytes than the row says, more than the limit, or a beginning that is not its kind's.
 */
export function pictureOf(
	attachment: Pick<Attachment, "mimetype" | "size">,
	bytes: Bytes,
): Blob | null {
	const kind = pictureKind(attachment.mimetype);
	if (kind === null) return null;
	if (bytes.length !== attachment.size || bytes.length > MAX_SHOWN_PICTURE_BYTES) return null;
	if (!kind.begins(bytes)) return null;
	return new Blob([bytes.slice()], { type: kind.type });
}

/**
 * Fetches a picture's bytes from the attachment route the app already uses and checks them.
 * Never throws: whatever goes wrong is a picture that is not drawn.
 */
export async function fetchPicture(
	url: string,
	attachment: Pick<Attachment, "filename" | "mimetype" | "size">,
	signal?: AbortSignal,
): Promise<Blob | null> {
	if (pictureKind(attachment.mimetype) === null) return null;
	try {
		const res = await fetch(url, { signal });
		if (!res.ok) return null;
		return pictureOf(attachment, new Uint8Array(await res.arrayBuffer()));
	} catch {
		return null;
	}
}
