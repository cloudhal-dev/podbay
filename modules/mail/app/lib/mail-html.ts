// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The only way mail HTML reaches the screen (rule S4).
 *
 * A message body is written by a stranger. It is shown in three layers, each of which holds on
 * its own:
 *
 * 1. `sanitizeMailHtml` removes script, forms, frames, embedded objects and event handlers,
 *    takes remote resources out unless the reader asked for them, takes every link out of a
 *    message reported as phishing until the reader insists (`links: false`, ADR-0034), and
 *    takes out every resource address that is neither embedded data nor remote: a relative
 *    address would resolve against the app itself. It takes out the ways a message is known to move by itself, which the sizing
 *    script would take for a message at rest (see `readStyle`). It also folds the quoted text at
 *    the end of a reply away behind one line.
 * 2. `mailDocument` wraps the result in a document whose content policy allows no script except
 *    the one sizing script (by nonce), no network load unless remote content was allowed, no
 *    form submission and no `<base>`.
 * 3. The component shows that document in a sandboxed frame without same-origin access.
 *
 * The frame is a `srcdoc` document, so the page's own content policy applies to it as well
 * (packages/platform/security-headers.ts): the two are designed together, and a test holds the
 * page's policy to allowing exactly what this document needs.
 *
 * Nothing else in the app may inject HTML from a message.
 */

import { isShowableImage, MAIL_FRAME_SCRIPT } from "../../shared/index";
import { m, t } from "../i18n/index";

/** The part of DOMPurify this module uses. Tests pass an instance bound to their own DOM. */
export interface Purifier {
	sanitize(html: string, config: Record<string, unknown>): string;
	addHook(name: "afterSanitizeAttributes", hook: (node: Element) => void): void;
	removeHook(name: "afterSanitizeAttributes"): void;
}

export interface SanitizedMail {
	readonly html: string;
	/** How many remote resources were taken out. Zero when remote content is allowed. */
	readonly blockedRemote: number;
}

const RESOURCE_ATTRIBUTES = ["src", "srcset", "poster", "background"];
/** A property that makes the message move by itself: a transition or an animation, prefixed or not. */
const MOTION_PROPERTY = /^(?:-[a-z]+-)?(?:transition|animation)(?:-|$)/i;

const SANITIZE_CONFIG = {
	USE_PROFILES: { html: true },
	FORBID_TAGS: [
		"style",
		"form",
		"input",
		"button",
		"select",
		"textarea",
		"option",
		"iframe",
		"frame",
		"frameset",
		"object",
		"embed",
		"base",
		"meta",
		"link",
		"audio",
		"video",
		"source",
		"track",
	],
	FORBID_ATTR: ["action", "formaction", "ping", "srcdoc"],
	ADD_ATTR: ["target"],
	FORCE_BODY: true,
};

/**
 * A message reported as phishing is shown without links (ADR-0034, decision 5): an image map's
 * areas go with the rest, and every element loses what would make it one.
 */
const WITHOUT_LINKS_CONFIG = {
	...SANITIZE_CONFIG,
	FORBID_TAGS: [...SANITIZE_CONFIG.FORBID_TAGS, "area"],
};
/** What makes an element a link, or makes a link open somewhere. */
const LINK_ATTRIBUTES = ["href", "xlink:href", "target", "rel"];

/**
 * Puts a `<span>` with no attribute in the place of an element, holding its children. The
 * sanitiser walks the document in order, so the span and the children it holds are cleaned after
 * this, as any other element is.
 */
function asPlainText(node: Element): void {
	const span = node.ownerDocument.createElement("span");
	while (node.firstChild) span.appendChild(node.firstChild);
	node.replaceWith(span);
}

/** What an address parser drops wherever it stands in an address. */
const DROPPED_IN_ADDRESS = /[\t\n\r]/g;

/**
 * An address no message can name: a relative address is read against it, so that one which would
 * resolve against the app (in a `srcdoc` frame it would) is told apart from a remote one.
 */
const RELATIVE_BASE = "https://relative.invalid/";

/**
 * What an address would load, read by the browser's own address parser: `embedded` data that is in
 * the message, a `remote` address on the web, or `neither`. A relative address is neither: in the
 * mail frame it would resolve against the app's own address, and a message has no business asking
 * the app for anything. So is any other scheme (`cid:` that was not resolved, `file:`, `blob:`).
 * Read as a browser reads it, `//host` and `\\host` are remote, and `https:host` is a path of the
 * app (the frame's base is the app's own `https:` address).
 */
type AddressKind = "embedded" | "remote" | "neither";
function addressKind(address: string): AddressKind {
	let url: URL;
	try {
		url = new URL(address, RELATIVE_BASE);
	} catch {
		return "neither";
	}
	if (url.protocol === "data:") return "embedded";
	if (
		(url.protocol === "https:" || url.protocol === "http:") &&
		url.origin !== new URL(RELATIVE_BASE).origin
	)
		return "remote";
	return "neither";
}

/**
 * Whether a picture type may be embedded: a kind the app shows (`isShowableImage`: never SVG),
 * or `image/jpg`, a common misspelling of JPEG that browsers draw as one.
 */
function isEmbeddablePicture(type: string): boolean {
	const bare = type.split(";")[0]?.trim() ?? "";
	return isShowableImage(bare) || bare === "image/jpg";
}

/**
 * Whether every `data:` address in a text is a picture that may be embedded. An SVG picture runs
 * its own animations, and one that changes its own size does so some time after the frame took
 * its height, which the sizing script would take for a message at rest (#110). The text is read as
 * an address parser reads it: tab, newline and carriage return dropped, letters lowered as ASCII
 * (so that nothing moves), and the type cut up to the first `,` and the first `;` of that same
 * text. Anything else in its place (no type, a type not in the list, a spelling this cannot read)
 * is refused. Pictures are told apart by their type: a browser does not take an SVG for a picture
 * of another type (`frame-size.spec.ts` holds that for Chrome, for SVG bytes typed `image/png` and
 * `image/jpg`).
 */
function embedsOnlyPictures(text: string): boolean {
	const plain = text
		.replace(DROPPED_IN_ADDRESS, "")
		.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
	for (let at = plain.indexOf("data:"); at !== -1; at = plain.indexOf("data:", at + 5)) {
		const rest = plain.slice(at + 5);
		const comma = rest.indexOf(",");
		if (!isEmbeddablePicture(comma === -1 ? rest : rest.slice(0, comma))) return false;
	}
	return true;
}

/**
 * Whether a value is one the parser has not decided: it holds `var()`, `env()`, `attr()` or `if()`,
 * which are decided only where the value is used, or it is the empty answer a longhand gives when
 * its shorthand holds one of them. Such a value is kept as written, and nothing in it can be checked.
 */
function isUndecided(value: string): boolean {
	return value === "" || /\b(?:var|env|attr|if)\s*\(/i.test(value.replace(DROPPED_IN_ADDRESS, ""));
}

/**
 * The addresses a declared value names, read from the value as the parser wrote it back: the
 * argument of every `url()`, and every string that is itself an address (as in `image-set()`,
 * whatever function holds it). A string that is not an address (a font's name, the words of
 * `content`) is not one. The value must hold no escape: `readStyle` takes such a value out first,
 * so a quote here always ends its string.
 */
function addressesIn(value: string): string[] {
	const addresses: string[] = [];
	const string = (at: number): [string, number] => {
		const end = value.indexOf(value[at] ?? "", at + 1);
		return end === -1 ? [value.slice(at + 1), value.length] : [value.slice(at + 1, end), end + 1];
	};
	for (let at = 0; at < value.length; ) {
		const here = value[at];
		if (here === '"' || here === "'") {
			const [text, next] = string(at);
			if (addressKind(text) !== "neither") addresses.push(text);
			at = next;
		} else if (/^url\(/i.test(value.slice(at, at + 4)) && !/[\w-]/.test(value[at - 1] ?? "")) {
			let inside = at + 4;
			while (/\s/.test(value[inside] ?? "")) inside++;
			if (value[inside] === '"' || value[inside] === "'") {
				const [text, next] = string(inside);
				addresses.push(text);
				at = next;
			} else {
				const end = value.indexOf(")", inside);
				addresses.push(value.slice(inside, end === -1 ? value.length : end).trim());
				at = end === -1 ? value.length : end + 1;
			}
		} else {
			at++;
		}
	}
	return addresses;
}

/** The addresses a resource attribute names: one, or several in a `srcset`. */
function addressesOf(attribute: string, value: string): string[] {
	return attribute === "srcset" ? value.split(",") : [value];
}

/**
 * What a resource attribute would load: `embedded` data that is in the message, a `remote`
 * address, or `neither`. A relative address is neither: in the mail frame it would resolve
 * against the app's own address, and a message has no business asking the app for anything.
 */
function resourceKind(addresses: readonly string[]): AddressKind {
	const kinds = addresses.map(addressKind);
	if (kinds.includes("neither")) return "neither";
	return kinds.includes("remote") ? "remote" : "embedded";
}

/**
 * Whether one of these addresses is embedded data that may not be embedded. Only an embedded
 * address is a picture to check: a remote one may hold the letters `data:` (`?metadata:1`).
 */
function unembeddable(addresses: readonly string[]): boolean {
	return addresses.some(
		(address) => addressKind(address) === "embedded" && !embedsOnlyPictures(address),
	);
}

/** The words on the line that stands for folded quoted text. */
export const QUOTE_SUMMARY = m("Show quoted text");
const QUOTE_CLASS = "podbay-quote";

/** Whether a node has something to read or to look at. */
function hasContent(node: Node): boolean {
	if ((node.textContent ?? "").trim() !== "") return true;
	if (node.nodeType !== 1) return false;
	const element = node as Element;
	return element.tagName === "IMG" || element.querySelector("img") !== null;
}

/**
 * Whether an element is the quoted text at the end of a reply: a `blockquote` that is not
 * inside another quote, has nothing to read after it, and is not the whole message.
 */
function isTrailingQuote(node: Element): boolean {
	if (node.tagName !== "BLOCKQUOTE" || !hasContent(node)) return false;
	if (node.parentElement?.closest(`blockquote, details`) != null) return false;
	let top: Element = node;
	for (let at: Element = node; at.parentElement !== null; at = at.parentElement) {
		for (let next = at.nextSibling; next !== null; next = next.nextSibling) {
			if (hasContent(next)) return false;
		}
		top = at.parentElement;
	}
	// Something of the message must stay on screen.
	return (top.textContent ?? "").trim().length > (node.textContent ?? "").trim().length;
}

/** Puts the quote inside a `details` element, which folds and opens without any script. */
function foldQuote(node: Element): void {
	const document = node.ownerDocument;
	const details = document.createElement("details");
	details.setAttribute("class", QUOTE_CLASS);
	const summary = document.createElement("summary");
	summary.textContent = t(QUOTE_SUMMARY);
	node.parentNode?.insertBefore(details, node);
	details.appendChild(summary);
	details.appendChild(node);
}

/**
 * Reads an element's own style as its parser made it, declaration by declaration, and keeps of it
 * only what may stay (#117). Nothing here looks at the text as the sender wrote it: an escape, a
 * capital or a space changes nothing once the value is parsed. It returns how many declarations
 * were taken out because they load a remote picture the reader has not allowed.
 *
 * Pictures: every address a value names (`addressesIn`), whatever function holds it, is read by the
 * address parser (`addressKind`), as an attribute's is. A declaration that names embedded data that
 * may not be embedded, or an address that is neither embedded nor remote, is taken out whatever the
 * reader allowed and is not counted; one that names a remote address is taken out and counted until
 * the reader allows it.
 *
 * A fixed or absolute position becomes `relative`, so a box stays in the message's own flow and
 * cannot lie over another part of it.
 *
 * The ways a message is known to move by itself are taken out. A height that changes some time
 * after the frame took it looks to the sizing script like a message at rest (#110), so these would
 * hold the frame to its two hard stops alone (`FRAME_MAX_REPORTS` and `FRAME_MAX_HEIGHT`, which
 * hold whatever a message does). The ways known, each with a test that fails without its line:
 *
 * - a transition or an animation, prefixed or not;
 * - a picture in a `data:` address that may not be embedded (an SVG runs its own animations);
 * - a value the parser has not decided (`isUndecided`: `var()`, `env()`, `attr()`, `if()`): then the
 *   whole style goes, since what it becomes is decided only where it is used, and a longhand of
 *   such a shorthand reads as "";
 * - a custom property (`--name`), whose text is kept as written; and a value still holding an
 *   escape. Chrome decodes escapes as it parses and the unit tests' parser leaves some, but both
 *   write a tab or a newline inside a string back as one, so this also holds a tab in a scheme
 *   that dropping tabs (`embedsOnlyPictures`) holds too.
 *
 * An element without a style object loses its style whole. `<marquee>` is kept by the sanitiser
 * and moves its text sideways, which changes no height. The declarations are read by the parser of
 * the document the sanitiser works in: the browser's own in the app, as the frame's, and jsdom's in
 * the unit tests. A style the message writes elsewhere cannot reach the frame: `<style>` is
 * forbidden and the document's own sheet defines no keyframes. This is a list, and a list of what
 * CSS can do is never whole: what is not on it is held by the two stops.
 */
function readStyle(node: Element, allowRemote: boolean): number {
	if (!node.hasAttribute("style")) return 0;
	const style = (node as Partial<ElementCSSInlineStyle>).style;
	if (style === undefined) {
		node.removeAttribute("style");
		return 0;
	}
	const names: string[] = [];
	for (let index = 0; index < style.length; index++) names.push(style.item(index));
	if (names.some((name) => !name.startsWith("--") && isUndecided(style.getPropertyValue(name)))) {
		node.removeAttribute("style");
		return 0;
	}
	let blockedRemote = 0;
	const out: string[] = [];
	for (const name of names) {
		const value = style.getPropertyValue(name);
		if (name.startsWith("--") || MOTION_PROPERTY.test(name) || value.includes("\\")) {
			out.push(name);
			continue;
		}
		const addresses = addressesIn(value);
		if (addresses.length === 0) continue;
		const kind = resourceKind(addresses);
		if (kind === "neither" || unembeddable(addresses)) {
			out.push(name);
		} else if (kind === "remote" && !allowRemote) {
			out.push(name);
			blockedRemote++;
		}
	}
	for (const name of out) style.removeProperty(name);
	const position = style.getPropertyValue("position").toLowerCase();
	if (position === "fixed" || position === "absolute") style.setProperty("position", "relative");
	if (style.length === 0) node.removeAttribute("style");
	return blockedRemote;
}

/**
 * Sanitise a message body. With `allowRemote` false, every attribute that would load a remote
 * resource is removed and counted, so the reader can be told and can choose to load them. With
 * `links` false (a message reported as phishing, ADR-0034), no element of the result is a link:
 * every element loses `href`, `xlink:href`, `target` and `rel`, each `<a>` becomes a plain
 * `<span>` holding its words, so nothing looks like a link, and an image map's `<area>` is taken
 * out; nothing in the frame can be followed.
 */
export function sanitizeMailHtml(
	body: string,
	options: { readonly allowRemote: boolean; readonly links: boolean; readonly purify: Purifier },
): SanitizedMail {
	let blockedRemote = 0;
	const { purify, allowRemote, links } = options;
	purify.addHook("afterSanitizeAttributes", (node) => {
		if (!links) {
			for (const attribute of LINK_ATTRIBUTES) node.removeAttribute(attribute);
			node.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
			if (node.nodeName.toLowerCase() === "a") {
				// What was a link reads as plain text: no link style invites a press that does nothing.
				asPlainText(node);
				return;
			}
		} else if (node.tagName === "A") {
			// A link opens outside the frame and tells the destination nothing about the reader.
			node.setAttribute("target", "_blank");
			node.setAttribute("rel", "noopener noreferrer nofollow");
		}
		for (const attribute of RESOURCE_ATTRIBUTES) {
			const value = node.getAttribute(attribute);
			if (value === null) continue;
			const addresses = addressesOf(attribute, value);
			const kind = resourceKind(addresses);
			if (kind === "neither" || unembeddable(addresses)) {
				// Never loadable, whatever the reader allowed: not counted as something to allow.
				node.removeAttribute(attribute);
			} else if (kind === "remote" && !allowRemote) {
				node.removeAttribute(attribute);
				blockedRemote++;
			}
		}
		blockedRemote += readStyle(node, allowRemote);
		if (isTrailingQuote(node)) foldQuote(node);
	});
	try {
		return {
			html: purify.sanitize(body, links ? SANITIZE_CONFIG : WITHOUT_LINKS_CONFIG),
			blockedRemote,
		};
	} finally {
		purify.removeHook("afterSanitizeAttributes");
	}
}

/** The content policy of the mail document. Remote images load only when the reader allowed them. */
export function mailContentPolicy(options: {
	readonly allowRemote: boolean;
	readonly nonce: string;
}): string {
	// Embedded images arrive as `data:` URLs (modules/mail/app/lib/attachments.ts); nothing is fetched for them.
	const images = options.allowRemote ? "img-src data: https:" : "img-src data:";
	return [
		"default-src 'none'",
		"style-src 'unsafe-inline'",
		images,
		`script-src 'nonce-${options.nonce}'`,
		"form-action 'none'",
		"base-uri 'none'",
	].join("; ");
}

const NONCE = /^[A-Za-z0-9+/_-]{16,}={0,2}$/;

const BASE_STYLE = `
* { box-sizing: border-box; }
html { background: #ffffff; color-scheme: light; }
body {
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
	font-size: 14px;
	line-height: 1.6;
	color: #1a1a1a;
	background: #ffffff;
	margin: 0;
	word-wrap: break-word;
	overflow-wrap: break-word;
}
a { color: #2563eb; }
img { max-width: 100%; height: auto; }
blockquote { border-left: 3px solid #d1d5db; padding-left: 1em; margin-left: 0; color: #6b7280; }
details.podbay-quote > summary {
	display: inline-block; list-style: none; cursor: pointer; user-select: none;
	margin: 8px 0; padding: 0 10px; border: 1px solid #d1d5db; border-radius: 9999px;
	font-size: 12px; line-height: 20px; color: #6b7280; background: #f9fafb;
}
details.podbay-quote > summary::-webkit-details-marker { display: none; }
pre { background: #f3f4f6; padding: 12px; border-radius: 6px; overflow-x: auto; font-size: 13px; }
table { border-collapse: collapse; max-width: 100%; }
td, th { padding: 4px 8px; }
p { margin: 4px 0; }
h1, h2, h3 { margin: 8px 0 4px; }
ul, ol { padding-left: 20px; margin: 4px 0; }
`;

/**
 * The full document for the sandboxed frame. `sanitizedBody` must come from `sanitizeMailHtml`.
 * `nonce` must be fresh random data for each document.
 */
export function mailDocument(options: {
	readonly sanitizedBody: string;
	readonly autoSize: boolean;
	readonly allowRemote: boolean;
	readonly nonce: string;
}): string {
	if (!NONCE.test(options.nonce)) throw new Error("mailDocument: the nonce is not base64 text");
	const policy = mailContentPolicy(options);
	const bodyStyle = options.autoSize
		? "padding: 0; overflow: hidden; display: flow-root;"
		: "padding: 24px;";
	const script = options.autoSize
		? `<script nonce="${options.nonce}">${MAIL_FRAME_SCRIPT}</script>`
		: "";
	return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${BASE_STYLE}body { ${bodyStyle} }</style>
</head>
<body>${options.sanitizedBody}${script}</body>
</html>`;
}

/** A fresh nonce for one mail document. */
export function freshNonce(): string {
	const bytes = new Uint8Array(18);
	crypto.getRandomValues(bytes);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}
