// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import DOMPurify from "dompurify";
/**
 * A signature in a message being written (ADR-0022, decisions 7 to 10). It is one block of the
 * body, an element marked `data-signature`; choosing another replaces that block whole, "None"
 * takes it out, and choosing one where there is none puts it where a new message's or an
 * answer's would be. Only the first such block outside the quoted text is the signature: a block
 * in quoted text is the other person's mail and is never touched.
 *
 * A signature's HTML is a manager's, so it is cleaned by DOMPurify when it is put into a
 * message (decision 10): no script, no handler and no `javascript:` link reaches another
 * member's message. DOMPurify keeps a remote picture, as it did before: pictures in a signature
 * are not decided by ADR-0022. The mark carries nothing of the person or the mailbox. The
 * browser's sanitiser and parser are the default; a test hands in its own.
 */
import { type MailboxSignatures, type Signature, TEXT_STYLE_MARK } from "../../shared/index";
import { m, t } from "../i18n/index";

/** The attribute that marks a signature's block, without a value. */
export const SIGNATURE_MARK = "data-signature";

/** What putting a signature in needs from the page. */
export interface SignatureTools {
	sanitize(html: string, config: Record<string, unknown>): string;
	parse(html: string): Document;
}

function browserTools(): SignatureTools {
	const parser = new DOMParser();
	return {
		sanitize: (html, config) => DOMPurify.sanitize(html, config) as unknown as string,
		parse: (html) => parser.parseFromString(html, "text/html"),
	};
}

/**
 * A signature's HTML, cleaned. Its own mark is taken out, so a block never holds another, and so
 * is the mark of a text style's block, so a message has one (ADR-0043).
 */
function cleaned(html: string, tools: SignatureTools): string {
	return tools.sanitize(html, { FORBID_ATTR: [SIGNATURE_MARK, TEXT_STYLE_MARK] }).trim();
}

/** The block a signature is in a message, or "" when it has nothing to put in. */
export function signatureBlock(html: string, tools: SignatureTools = browserTools()): string {
	const content = cleaned(html, tools);
	return content === "" ? "" : `<div ${SIGNATURE_MARK}="">${content}</div>`;
}

/**
 * Whether two bodies say the same words. The editor gives back a body in its own form, so the
 * HTML of a body nobody wrote in may differ from what it began with, while its words do not.
 */
export function sameWords(a: string, b: string, tools: SignatureTools = browserTools()): boolean {
	const words = (html: string) =>
		(tools.parse(html).body.textContent ?? "").replace(/\s+/g, " ").trim();
	return words(a) === words(b);
}

/** The word "Signature" in the app's language, for one whose name is empty (decision 5). */
const UNNAMED = m("Signature");

export function signatureName(signature: Pick<Signature, "name">): string {
	return signature.name.trim() === "" ? t(UNNAMED) : signature.name;
}

/** The signature a new message or an answer starts with, or `null` for none. */
export function startingSignature(
	settings: Partial<MailboxSignatures> | undefined,
	kind: "new" | "answer",
): Signature | null {
	const id = settings?.signatureFor?.[kind] ?? null;
	return settings?.signatures?.find((one) => one.id === id) ?? null;
}

/**
 * Where a message's own blocks are: inside the block of its text style when it begins with one
 * (ADR-0043, decision 7: the line to write on, the signature and the quoted text are all in
 * it), and otherwise the body itself.
 */
export function messageRoot(body: HTMLElement): HTMLElement {
	const first = body.firstElementChild;
	return first?.hasAttribute(TEXT_STYLE_MARK) ? (first as HTMLElement) : body;
}

/**
 * Where the quoted text begins: the first block of the body that is a quote, or that begins
 * with the words a forward begins with. `null` when the body quotes nothing.
 */
export function quoteStart(root: HTMLElement, forwardHeader: string): Element | null {
	for (const child of root.children) {
		if (child.tagName === "BLOCKQUOTE") return child;
		if (forwardHeader !== "" && (child.textContent ?? "").trimStart().startsWith(forwardHeader)) {
			return child;
		}
	}
	return null;
}

/** The signature's block in a body: the first one outside the quoted text, if there is one. */
function signatureIn(root: HTMLElement, quote: Element | null): Element | null {
	for (const block of root.querySelectorAll(`[${SIGNATURE_MARK}]`)) {
		if (block.closest("blockquote") !== null) continue;
		// A block inside the quote, or after where it begins, is the other person's mail. (2 is
		// DOCUMENT_POSITION_PRECEDING: the block comes before the quote.)
		if (quote !== null && !(quote.compareDocumentPosition(block) & 2)) continue;
		return block;
	}
	return null;
}

/**
 * The body with `html` as its signature, or with none when `html` is `null`. The rest of the
 * body, the quoted text above all, is left as it is. `forwardHeader` is the words a forward
 * begins with, so that a signature is put above a forwarded message as above a quote.
 */
export function withSignature(
	body: string,
	html: string | null,
	forwardHeader: string,
	tools: SignatureTools = browserTools(),
): string {
	const doc = tools.parse(`<!doctype html><html><body>${body}</body></html>`);
	// Inside the block of the message's text style, when it has one (ADR-0043).
	const root = messageRoot(doc.body);
	const quote = quoteStart(root, forwardHeader);
	const present = signatureIn(root, quote);
	const content = html === null ? "" : cleaned(html, tools);
	if (content === "") {
		present?.remove();
		return doc.body.innerHTML;
	}
	const block = doc.createElement("div");
	block.setAttribute(SIGNATURE_MARK, "");
	for (const node of [...tools.parse(content).body.childNodes]) {
		block.appendChild(doc.importNode(node, true));
	}
	if (present !== null) present.replaceWith(block);
	else if (quote !== null) root.insertBefore(block, quote);
	else {
		// A new message: under what is written, with a line to write on when there is nothing.
		if (root.childNodes.length === 0) root.appendChild(doc.createElement("p"));
		root.appendChild(block);
	}
	return doc.body.innerHTML;
}

/** The part of a mailbox's settings the signature changes below make, and leave the rest of. */
interface WithSignatures {
	signatures?: readonly Signature[];
	signatureFor?: MailboxSignatures["signatureFor"];
}

const noneChosen = { new: null, answer: null } as const;

/**
 * The settings with one signature saved: the one with `id` changed in place, or a new one put
 * at the end when `id` is `null`, without an id (the Worker makes it). Made on the copy that is
 * read again when another save came first (#32), so a signature deleted since stays deleted.
 */
export function savingSignature<T extends WithSignatures>(
	settings: T,
	id: string | null,
	written: { name: string; html: string },
): T {
	const list = settings.signatures ?? [];
	const signatures =
		id === null
			? // Without an id until the Worker gives it one, in its answer to this save.
				[...list, { name: written.name, html: written.html } as Signature]
			: list.map((one) => (one.id === id ? { ...one, ...written } : one));
	return { ...settings, signatures, signatureFor: settings.signatureFor ?? noneChosen };
}

/** The settings without the signature `id`; a default that named it is none. */
export function deletingSignature<T extends WithSignatures>(settings: T, id: string): T {
	const chosen = settings.signatureFor ?? noneChosen;
	const kept = (one: string | null) => (one === id ? null : one);
	return {
		...settings,
		signatures: (settings.signatures ?? []).filter((one) => one.id !== id),
		signatureFor: { new: kept(chosen.new), answer: kept(chosen.answer) },
	};
}

/** The settings with the two defaults chosen; one that names no signature of theirs is none. */
export function choosingDefaults<T extends WithSignatures>(
	settings: T,
	chosen: MailboxSignatures["signatureFor"],
): T {
	const signatures = settings.signatures ?? [];
	const known = (one: string | null) =>
		one !== null && signatures.some((sig) => sig.id === one) ? one : null;
	return {
		...settings,
		signatures,
		signatureFor: { new: known(chosen.new), answer: known(chosen.answer) },
	};
}
