// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { AllSelection, NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { canJoin, findWrapping } from "@tiptap/pm/transform";
import { Node } from "@tiptap/react";
import {
	NO_TEXT_STYLE,
	TEXT_STYLE_MARK,
	type TextStyleNames,
	textStyleCss,
	textStyleOf,
} from "../../../shared/index";

/**
 * The block a new message starts in when the person chose a text style (ADR-0043, decisions 7
 * to 9). The editor keeps it, like a signature's block, and shows the message in it, so what is
 * seen while writing is what leaves; a draft keeps it, and so the style it began with.
 *
 * What it holds is read as names: a `style` is understood only when it is exactly what the app
 * writes for a name of the table (`textStyleOf`), and the block is written again from the names,
 * with the table's literal values and nothing else. A style written another way, by a program
 * that saved the draft, is dropped and never reaches a message.
 *
 * It is isolating, so "Remove formatting" and a Backspace at its start leave the block where it
 * is: the formatting bar's marks inside it win over it for what they cover, and are what it takes
 * off.
 */
export const TextStyleNode = Node.create({
	name: "textStyleBlock",
	group: "block",
	content: "block+",
	defining: true,
	isolating: true,
	addAttributes() {
		const name = (key: keyof TextStyleNames) => ({
			default: NO_TEXT_STYLE[key],
			parseHTML: (element: HTMLElement) => textStyleOf(element.getAttribute("style") ?? "")[key],
			// The block writes its own style from the three names below.
			renderHTML: () => ({}),
		});
		return { font: name("font"), size: name("size"), colour: name("colour") };
	},
	addProseMirrorPlugins() {
		const type = this.type;
		return [
			new Plugin({
				key: new PluginKey("textStyleBlockKept"),
				// In a message that starts with the block nothing written lands outside it.
				appendTransaction: (transactions, before, after) => {
					if (!transactions.some((one) => one.docChanged || one.selectionSet)) return null;
					const tr = after.tr;
					// Selecting everything and writing over it, or deleting it, takes the block with the
					// rest: what is left is put back inside a block of the same style. A message put in
					// whole (a new one, a draft opened, the signature menu) is left as it is: that is
					// `setContent`, which marks its transaction.
					const had = before.doc.firstChild;
					const whole = transactions.some((one) => one.getMeta("preventUpdate") !== undefined);
					let kept = false;
					tr.doc.forEach((child) => {
						if (child.type === type) kept = true;
					});
					if (!whole && had?.type === type && !kept && tr.doc.childCount > 0) {
						const range = tr.doc.resolve(0).blockRange(tr.doc.resolve(tr.doc.content.size));
						const wrapping = range && findWrapping(range, type, had.attrs);
						if (range && wrapping) tr.wrap(range, wrapping);
					}
					// What stands after the block (typed where a click below it put the cursor, pasted
					// there, or in a stored draft) goes into it, at its end.
					const first = tr.doc.firstChild;
					if (first?.type === type && tr.doc.childCount > 1) {
						const range = tr.doc
							.resolve(first.nodeSize)
							.blockRange(tr.doc.resolve(tr.doc.content.size));
						const wrapping = range && findWrapping(range, type, first.attrs);
						if (range && wrapping) {
							tr.wrap(range, wrapping);
							if (canJoin(tr.doc, first.nodeSize)) tr.join(first.nodeSize);
						}
					}
					// The cursor is never between the blocks of the document: a click below the block,
					// or a key past its end, puts it at the end of the block's text.
					const block = tr.doc.firstChild;
					const selection = tr.selection;
					if (
						block?.type === type &&
						!(selection instanceof AllSelection) &&
						!(selection instanceof NodeSelection) &&
						selection.$head.depth === 0
					) {
						tr.setSelection(TextSelection.near(tr.doc.resolve(block.nodeSize - 1), -1));
					}
					return tr.docChanged || tr.selectionSet ? tr : null;
				},
			}),
		];
	},
	parseHTML: () => [{ tag: `div[${TEXT_STYLE_MARK}]` }],
	renderHTML: ({ node }) => {
		const css = textStyleCss({
			font: node.attrs.font,
			size: node.attrs.size,
			colour: node.attrs.colour,
		});
		// The element is made here and not as a spec: from a spec the editor writes a `style`
		// through the browser's CSS object, which writes the values again in its own form (a colour
		// as `rgb()`, quotes as it likes). The block's `style` must stay exactly the table's, or it
		// would not be read back when the draft is opened again.
		const dom = document.createElement("div");
		dom.setAttribute(TEXT_STYLE_MARK, "");
		if (css !== "") dom.setAttribute("style", css);
		return { dom, contentDOM: dom };
	},
});
