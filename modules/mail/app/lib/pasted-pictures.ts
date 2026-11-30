// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Pasted markup, cleaned before it reaches the editor (ADR-0044, decisions 12 and 13). The
 * markup is first cleaned by DOMPurify, as the app cleans a signature's (no script, no handler, no
 * `javascript:` address), then parsed into a document that loads nothing and runs nothing
 * (`DOMParser`), and every picture in it is decided before the editor sees it:
 *
 * - a `cid:` of one of the draft's own pictures stays (a picture copied inside the message);
 * - `data:` becomes a file that is uploaded as any picture is, and is taken out of the markup:
 *   its kind is read from its bytes when it is uploaded, never from what the markup says;
 * - anything else (a remote address, a `blob:`, a `cid:` of another message) is left out, and the
 *   writer is told: nothing in it is ever fetched.
 *
 * `srcset` is taken off everything, and so is every other element that would load something.
 * What goes on is that inert document's nodes, never markup: the editor reads them as it reads
 * any markup it is given (`picture-ways.ts`), and no part of them is written into the page.
 */
import DOMPurify, { type UponSanitizeAttributeHook } from "dompurify";
import type { PictureWay } from "../components/editor/picture-node";
import { cidOf } from "./cid";
import { SIGNATURE_MARK } from "./signatures";

/** What a paste or a drop tells the writing window. */
export interface PasteDesk {
	/** Whether a content id is one of the draft's own pictures. */
	isOwn(contentId: string): boolean;
	/** Files to upload as pictures. */
	addPictures(files: readonly File[], way: PictureWay): void;
	/** What was left out, to be said under the text (decision 13). */
	leftOut(left: readonly PasteLeft[]): void;
}

/** Why something pasted was left out of the text. */
export type PasteLeft = "remote" | "unreadable";

export interface CleanedPaste {
	/** The paste without its pictures, but the draft's own: an element of a document that loads nothing. */
	readonly root: HTMLElement;
	/** The pictures written into it as `data:`, as files to upload, in their order. */
	readonly files: readonly File[];
	/** What was left out, one entry for each picture. */
	readonly left: readonly PasteLeft[];
}

/** Elements that load something by themselves; a pasted one is never kept. */
const LOADERS = "picture, source, video, audio, iframe, embed, object, track, input, link, script";

/**
 * The bytes a `data:` address holds, as a file without a name or a type, or `null` when it is
 * not written as base64. Its kind is decided by its bytes later, never by the type it names.
 */
export function fileOfDataAddress(source: string): File | null {
	const found = /^\s*data:[^,]*;base64,([a-z0-9+/=\s]*)$/i.exec(source);
	if (found === null) return null;
	try {
		const text = atob((found[1] ?? "").replace(/\s+/g, ""));
		const bytes = new Uint8Array(text.length);
		for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
		return bytes.length === 0 ? null : new File([bytes], "", { type: "" });
	} catch {
		return null;
	}
}

/**
 * Cleans pasted markup. `isOwn` says whether a content id is one of the draft's own pictures.
 */
export function cleanPastedHtml(html: string, isOwn: (contentId: string) => boolean): CleanedPaste {
	// What a paste holds is a stranger's: cleaned first, and the signature's mark is never a paste's.
	// A picture's address is kept through the cleaning, for the rule below to decide it and say
	// what it left out; every picture but the draft's own is taken out there.
	const keepPictureAddress: UponSanitizeAttributeHook = (node, data) => {
		if (node.nodeName === "IMG" && (data.attrName === "src" || data.attrName === "data-src")) {
			data.forceKeepAttr = true;
		}
	};
	DOMPurify.addHook("uponSanitizeAttribute", keepPictureAddress);
	let safe: string;
	try {
		safe = DOMPurify.sanitize(html, { FORBID_ATTR: [SIGNATURE_MARK] });
	} finally {
		DOMPurify.removeHook("uponSanitizeAttribute", keepPictureAddress);
	}
	const doc = new DOMParser().parseFromString(safe, "text/html");
	const files: File[] = [];
	const left: PasteLeft[] = [];
	for (const element of [...doc.querySelectorAll(LOADERS)]) element.remove();
	for (const element of [...doc.querySelectorAll("[srcset]")]) element.removeAttribute("srcset");
	// A signature's mark is the app's to put, never a paste's: pasted markup carries none.
	for (const element of [...doc.querySelectorAll(`[${SIGNATURE_MARK}]`)]) {
		element.removeAttribute(SIGNATURE_MARK);
	}
	for (const picture of [...doc.querySelectorAll("img")]) {
		// A picture copied inside the text keeps its address in `data-src` (`PICTURE_ADDRESS`).
		const source = picture.getAttribute("src") ?? picture.getAttribute("data-src") ?? "";
		const own = cidOf(source);
		if (own !== null && isOwn(own)) continue;
		picture.remove();
		// A picture with no source showed nothing: nothing was lost.
		if (source.trim() === "") continue;
		if (/^\s*data:/i.test(source)) {
			const file = fileOfDataAddress(source);
			if (file === null) left.push("unreadable");
			else files.push(file);
		} else left.push(own !== null ? "unreadable" : "remote");
	}
	return { root: doc.body, files, left };
}

/**
 * Cleans pasted or dropped markup for the editor of a message, and tells the writing window what
 * it found: the pictures written as `data:` are uploaded, and what was left out is said.
 */
export function cleanPaste(html: string, support: PasteDesk): HTMLElement {
	const cleaned = cleanPastedHtml(html, (id) => support.isOwn(id));
	if (cleaned.files.length > 0) support.addPictures(cleaned.files, "paste");
	if (cleaned.left.length > 0) support.leftOut(cleaned.left);
	return cleaned.root;
}
