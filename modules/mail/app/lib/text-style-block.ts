// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The block a new message starts in when the person chose a text style (ADR-0043, decision 7).
 * It is built with the document's own methods, never by joining strings: the element is made,
 * its mark and its `style` are set as attributes (the style only ever the table's literal values,
 * `textStyleCss`), and what the message begins with is parsed by the browser and moved into it.
 * The browser's parser is the default; a test hands in its own.
 */
import { TEXT_STYLE_MARK, type TextStyleNames, textStyleCss } from "../../shared/index";

/** What building the block needs from the page: a parser of HTML into a document. */
export type ParseHtml = (html: string) => Document;

const browserParse: ParseHtml = (html) => new DOMParser().parseFromString(html, "text/html");

/**
 * `html` inside the block of a text style, or `html` as it is when nothing is chosen. The block
 * holds what a message begins with; an empty message gets a line to write on.
 */
export function inTextStyle(
	html: string,
	style: TextStyleNames,
	parse: ParseHtml = browserParse,
): string {
	const css = textStyleCss(style);
	if (css === "") return html;
	const doc = parse(html);
	const block = doc.createElement("div");
	block.setAttribute(TEXT_STYLE_MARK, "");
	block.setAttribute("style", css);
	for (const node of [...doc.body.childNodes]) block.appendChild(node);
	if (block.childNodes.length === 0) block.appendChild(doc.createElement("p"));
	return block.outerHTML;
}

/**
 * `html` in the block of `style` in place of the block it began in, if any: what the block held
 * is moved out of it and into the new one, and nothing else is touched. For a message that began
 * before the person's choices were read, and nobody wrote in yet (ADR-0043). A body that does not
 * begin with a block of a text style is put in one whole, as `inTextStyle` does.
 */
export function restyled(
	html: string,
	style: TextStyleNames,
	parse: ParseHtml = browserParse,
): string {
	const doc = parse(html);
	const first = doc.body.firstElementChild;
	if (first?.hasAttribute(TEXT_STYLE_MARK)) first.replaceWith(...first.childNodes);
	return inTextStyle(doc.body.innerHTML, style, parse);
}
