// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A person's templates in a message being written (ADR-0025, decisions 8 and 9).
 *
 * **Saving** what is written keeps the person's own words: the message's files are never part of
 * its body, and the signature's block, the quoted text of an answer or a forward, and every
 * picture whose address is `data:` or `cid:` are taken out. The Worker checks only the type and
 * the sizes.
 *
 * **Putting one in** cleans it with DOMPurify, as a signature is cleaned, and takes out a
 * signature's mark and the same pictures, so what reaches the editor has no script, no handler
 * and no `javascript:` link, and never becomes a second signature. From then on it is the
 * message's text, checked by the send routes like anything written.
 *
 * The browser's sanitiser and parser are the default; a test hands in its own.
 */
import { TEXT_STYLE_MARK } from "@podbay/mail/shared";
import DOMPurify from "dompurify";
import { messageRoot, quoteStart, SIGNATURE_MARK, type SignatureTools } from "./signatures";

function browserTools(): SignatureTools {
	const parser = new DOMParser();
	return {
		sanitize: (html, config) => DOMPurify.sanitize(html, config) as unknown as string,
		parse: (html) => parser.parseFromString(html, "text/html"),
	};
}

/** An address a template does not keep a picture from: one inside a message, never a file. */
const EMBEDDED = /^\s*(data|cid):/i;

/**
 * Every element that can carry a picture or other media by its address, as DOMPurify lets
 * `data:` through on them by default, and the attributes that name such an address. The
 * editor's schema drops most of them, but this does not rely on it.
 */
const MEDIA = "img, source, image, video, audio, track";
const MEDIA_ADDRESSES = ["src", "srcset", "href", "xlink:href", "poster"] as const;

/**
 * Takes out every picture or other media whose address, or one of its sources, is `data:` or
 * `cid:`, and a paragraph that held nothing else.
 */
function withoutEmbedded(root: HTMLElement): void {
	for (const picture of [...root.querySelectorAll(MEDIA)]) {
		if (!picture.isConnected) continue;
		const sources = MEDIA_ADDRESSES.map((name) => picture.getAttribute(name) ?? "");
		if (!sources.some((source) => EMBEDDED.test(source) || /[\s,](data|cid):/i.test(source))) {
			continue;
		}
		const holder = picture.parentElement;
		picture.remove();
		if (
			holder !== null &&
			holder !== root &&
			holder.tagName === "P" &&
			holder.children.length === 0 &&
			(holder.textContent ?? "").trim() === ""
		) {
			holder.remove();
		}
	}
}

/** A body read into a document of its own, to be changed without touching the page. */
function bodyOf(html: string, tools: SignatureTools): HTMLElement {
	return tools.parse(`<!doctype html><html><body>${html}</body></html>`).body;
}

/**
 * What of a message being written is saved as a template: the body without its signature's
 * block, without the quoted text (from the first quote or forwarded message on, to the end),
 * and without pictures that are `data:` or `cid:`. `forwardHeader` is the words a forward begins
 * with. The answer is `""` when nothing of the person's own is left.
 */
export function templateFrom(
	body: string,
	forwardHeader: string,
	tools: SignatureTools = browserTools(),
): string {
	// The person's words, without the block of the message's text style: a template is put into
	// a message that has its own (ADR-0043).
	const root = messageRoot(bodyOf(body, tools));
	const quote = quoteStart(root, forwardHeader);
	if (quote !== null) {
		while (quote.nextSibling !== null) quote.nextSibling.remove();
		quote.remove();
	}
	for (const block of [...root.querySelectorAll(`[${SIGNATURE_MARK}]`)]) block.remove();
	withoutEmbedded(root);
	// The empty lines an answer begins with, or that stood above the signature, are not kept.
	const blank = (node: ChildNode | null) =>
		node !== null &&
		(node.nodeName === "BR" ||
			(node.nodeType === 3 && (node.textContent ?? "").trim() === "") ||
			(node.nodeName === "P" &&
				(node.textContent ?? "").trim() === "" &&
				(node as Element).querySelector("img") === null));
	while (blank(root.lastChild)) root.lastChild?.remove();
	while (blank(root.firstChild)) root.firstChild?.remove();
	return root.innerHTML.trim();
}

/**
 * A template's body as it is put into a message: cleaned by DOMPurify, with no signature's mark,
 * no mark of a text style's block (the message has its own, ADR-0043) and no picture that is
 * `data:` or `cid:`.
 */
export function templateToInsert(html: string, tools: SignatureTools = browserTools()): string {
	const cleaned = tools.sanitize(html, { FORBID_ATTR: [SIGNATURE_MARK, TEXT_STYLE_MARK] });
	const root = bodyOf(cleaned, tools);
	withoutEmbedded(root);
	return root.innerHTML.trim();
}
