// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { pictureText } from "@podbay/mail/shared";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { type Editor, mergeAttributes, Node } from "@tiptap/react";
import { cleanPastedHtml, type PasteLeft } from "~/lib/pasted-pictures";
import { cidOf, type PictureShelf } from "~/lib/picture-shelf";
import { SIGNATURE_MARK } from "~/lib/signatures";

/** How files reached the text: their name is the picture's text, but for a paste. */
export type PictureWay = "paste" | "drop" | "chosen";

/**
 * What the writing window gives the editor for pictures in the text (ADR-0044). Its methods read
 * the window's state when they are called, so the editor is made once.
 */
export interface PictureSupport {
	/** The bytes the editor draws a picture from (decision 14). */
	readonly shelf: PictureShelf;
	/** Whether a content id is one of the draft's own pictures. */
	isOwn(contentId: string): boolean;
	/** Files pasted, dropped on the text or chosen: each is uploaded and placed at the cursor. */
	addPictures(files: readonly File[], way: PictureWay): void;
	/** Pictures of pasted markup that were left out, to be said under the text (decision 13). */
	leftOut(left: readonly PasteLeft[]): void;
	/** The editor of the text, while there is one; `null` when it goes. */
	attach(editor: Editor | null): void;
}

/** A remote address, as only a signature's picture may have one (ADR-0044 leaves those). */
const REMOTE = /^\s*https?:\/\//i;

/**
 * A picture in the text of a message (ADR-0044, decisions 12, 14 and 15). In the editor's markup
 * it is `<img src="cid:…" alt="…">`, and only so: a picture with any other source is not taken
 * when markup is put in, so a draft never holds a `data:` or a `blob:` address, and a remote one
 * never reaches the text by a paste. The one exception is a remote picture in a signature's
 * block, which ADR-0044 does not decide: its markup stays as a signature put it, so it leaves as
 * before, but the editor never loads it. A draft's body comes from other members and programs
 * too, and the signature's mark is only markup: the editor shows such a picture's text.
 *
 * It sits in a line like a character: the arrow keys select it, Delete and Backspace remove it.
 * What the editor draws is the bytes the window holds for its content id (`PictureShelf`); until
 * they are there, and for any picture that is not `cid:`, the browser shows its text.
 */
export const PictureNode = Node.create<{ support: PictureSupport | null }>({
	name: "picture",
	inline: true,
	group: "inline",
	atom: true,
	selectable: true,
	draggable: true,
	addOptions() {
		return { support: null };
	},
	addAttributes() {
		return {
			src: { default: null },
			alt: {
				default: "",
				parseHTML: (element: HTMLElement) => pictureText(element.getAttribute("alt") ?? "") ?? "",
			},
		};
	},
	parseHTML() {
		return [
			{
				tag: "img[src]",
				getAttrs: (element: HTMLElement) => {
					const source = element.getAttribute("src") ?? "";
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
	renderHTML({ HTMLAttributes }) {
		return ["img", mergeAttributes(HTMLAttributes)];
	},
	addNodeView() {
		const shelf = this.options.support?.shelf ?? null;
		return ({ node }) => {
			const picture = document.createElement("img");
			picture.className = "inline-block max-w-full align-bottom";
			picture.alt = String(node.attrs.alt ?? "");
			picture.draggable = false;
			const source = String(node.attrs.src ?? "");
			const id = cidOf(source);
			let stop: (() => void) | null = null;
			// Only bytes the window holds are drawn: a picture that is not cid: gets no address here.
			if (id !== null && shelf !== null) {
				stop = shelf.watch(id, (url) => {
					if (url === null) picture.removeAttribute("src");
					else picture.src = url;
				});
			}
			let shown = node;
			return {
				dom: picture,
				update: (next) => {
					if (next.type !== shown.type || next.attrs.src !== shown.attrs.src) return false;
					picture.alt = String(next.attrs.alt ?? "");
					shown = next;
					return true;
				},
				destroy: () => stop?.(),
			};
		};
	},
	addProseMirrorPlugins() {
		const support = this.options.support;
		if (support === null) return [];
		const files = (list: FileList | null | undefined) => [...(list ?? [])];
		return [
			new Plugin({
				key: new PluginKey("pictureWays"),
				props: {
					// Markup is cleaned before the editor parses it (decision 12): a remote picture is
					// left out and said, and one written as `data:` is uploaded as a picture.
					transformPastedHTML: (html) => {
						const cleaned = cleanPastedHtml(html, (id) => support.isOwn(id));
						if (cleaned.files.length > 0) support.addPictures(cleaned.files, "paste");
						if (cleaned.left.length > 0) support.leftOut(cleaned.left);
						return cleaned.html;
					},
					handleDOMEvents: {
						// Files pasted (a picture copied, a screenshot) are pictures; the markup that may
						// come with them is not read.
						paste: (_view: EditorView, event: ClipboardEvent) => {
							const pasted = files(event.clipboardData?.files);
							if (pasted.length === 0) return false;
							event.preventDefault();
							support.addPictures(pasted, "paste");
							return true;
						},
						// Files dropped on the text are pictures placed where they were dropped; a file
						// dropped elsewhere on the window is attached, as before.
						drop: (view: EditorView, event: DragEvent) => {
							const dropped = files(event.dataTransfer?.files);
							if (dropped.length === 0) return false;
							event.preventDefault();
							const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
							if (at !== null) {
								const { doc } = view.state;
								view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(at.pos))));
							}
							support.addPictures(dropped, "drop");
							return true;
						},
					},
				},
			}),
		];
	},
});
