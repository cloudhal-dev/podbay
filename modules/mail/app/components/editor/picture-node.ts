// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { type Editor, Node } from "@tiptap/react";
import { pictureText } from "../../../shared/index";
import { cidOf } from "../../lib/cid";
import { SIGNATURE_MARK } from "../../lib/signatures";

/** How files reached the text: their name is the picture's text, but for a paste. */
export type PictureWay = "paste" | "drop" | "chosen";

/**
 * What the writing window gives the editor for pictures in the text (ADR-0044). Its methods read
 * the window's state when they are called, so the editor is made once.
 */
export interface PictureSupport {
	/** Files pasted, dropped on the text or chosen: each is uploaded and placed at the cursor. */
	addPictures(files: readonly File[], way: PictureWay): void;
	/**
	 * The editor of the text, while there is one; `null` when it goes. The window then gives the
	 * editor what draws a picture and takes pastes and drops (`picture-ways.ts`), loaded when it is
	 * first needed so that it is not part of the app's first load (rule D13).
	 */
	attach(editor: Editor | null): void;
}

/**
 * The attribute a picture's address is kept in where the editor draws it without its own view
 * (and in what it copies): never `src`, so the page never tries to load a `cid:` address, nor a
 * signature's remote one. The HTML the window keeps writes `src` (`htmlOf` in `./html.ts`).
 */
export const PICTURE_ADDRESS = "data-src";

/** A remote address, as only a signature's picture may have one (ADR-0044 leaves those). */
const REMOTE = /^\s*https?:\/\//i;

/**
 * A picture in the text of a message (ADR-0044, decisions 12, 14 and 15). In the HTML the window
 * keeps it is `<img src="cid:…" alt="…">`, and only so: a picture with any other source is not
 * taken when markup is put in, so a draft never holds a `data:` or a `blob:` address, and a remote
 * one never reaches the text by a paste. The one exception is a remote picture in a signature's
 * block, which ADR-0044 does not decide: its markup stays as a signature put it, so it leaves as
 * before, but the editor never loads it. A draft's body comes from other members and programs
 * too, and the signature's mark is only markup: the editor shows such a picture's text.
 *
 * It sits in a line like a character: the arrow keys select it, Delete and Backspace remove it.
 * What the editor draws is the bytes the window holds for its content id (`picture-ways.ts`);
 * until they are there, and for any picture that is not `cid:`, the browser shows its text.
 */
export const PictureNode = Node.create({
	name: "picture",
	inline: true,
	group: "inline",
	atom: true,
	selectable: true,
	draggable: true,
	addAttributes() {
		return {
			// Read by the rule below, which decides what a picture may be: never as written.
			src: { default: null, parseHTML: () => null },
			alt: {
				default: "",
				parseHTML: (element: HTMLElement) => pictureText(element.getAttribute("alt") ?? "") ?? "",
			},
		};
	},
	parseHTML() {
		return [
			{
				tag: "img",
				getAttrs: (element: HTMLElement) => {
					const source = element.getAttribute("src") ?? element.getAttribute(PICTURE_ADDRESS) ?? "";
					const id = cidOf(source);
					if (id !== null) return { src: `cid:${id}` };
					if (REMOTE.test(source) && element.closest(`[${SIGNATURE_MARK}]`) !== null) {
						return { src: source.trim() };
					}
					return false;
				},
			},
		];
	},
	renderHTML({ node }) {
		return ["img", { [PICTURE_ADDRESS]: node.attrs.src, alt: node.attrs.alt }];
	},
});
