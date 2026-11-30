// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Pasted markup, cleaned before it reaches the editor (ADR-0044, decisions 12 and 13). The
 * markup is parsed into a document that loads nothing (`DOMParser`), and every picture in it is
 * decided before the editor sees it:
 *
 * - a `cid:` of one of the draft's own pictures stays (a picture copied inside the message);
 * - `data:` becomes a file that is uploaded as any picture is, and is taken out of the markup:
 *   its kind is read from its bytes when it is uploaded, never from what the markup says;
 * - anything else (a remote address, a `blob:`, a `cid:` of another message) is left out, and the
 *   writer is told: nothing in it is ever fetched.
 *
 * `srcset` is taken off everything, and so is every other element that would load something.
 */
import { cidOf } from "./picture-shelf";
import { SIGNATURE_MARK } from "./signatures";

/** Why something pasted was left out of the text. */
export type PasteLeft = "remote" | "unreadable";

export interface CleanedPaste {
	/** The markup without its pictures, but the draft's own. */
	readonly html: string;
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
 * `parse` is the page's parser; a test hands in its own.
 */
export function cleanPastedHtml(
	html: string,
	isOwn: (contentId: string) => boolean,
	parse: (markup: string) => Document = (markup) =>
		new DOMParser().parseFromString(markup, "text/html"),
): CleanedPaste {
	const doc = parse(html);
	const files: File[] = [];
	const left: PasteLeft[] = [];
	for (const element of [...doc.querySelectorAll(LOADERS)]) element.remove();
	for (const element of [...doc.querySelectorAll("[srcset]")]) element.removeAttribute("srcset");
	// A signature's mark is the app's to put, never a paste's: pasted markup carries none.
	for (const element of [...doc.querySelectorAll(`[${SIGNATURE_MARK}]`)]) {
		element.removeAttribute(SIGNATURE_MARK);
	}
	for (const picture of [...doc.querySelectorAll("img")]) {
		const source = picture.getAttribute("src") ?? "";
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
	return { html: doc.body.innerHTML, files, left };
}
