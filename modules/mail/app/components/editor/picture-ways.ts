// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What the editor of a message does with pictures in its text (ADR-0044, decisions 12 to 14),
 * given to the editor when the writing window first needs it (`picture-work.ts`), so that it is
 * not part of the app's first load (rule D13): what it draws for a picture, and what it does with
 * a paste or a drop.
 */
import { type Node as ProseMirrorNode, DOMParser as SchemaParser } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import { cidOf } from "../../lib/cid";
import { cleanPaste, type PasteDesk } from "../../lib/pasted-pictures";
import type { PictureShelf } from "../../lib/picture-shelf";

/** The name the editor knows the plugin by, to take it off before it is given again. */
export const PICTURE_WAYS = "pictureWays";

/**
 * What the editor draws for a picture: an `<img>` whose address is only ever an object address of
 * bytes the window holds for its content id (decision 14). A picture that is not `cid:` gets no
 * address, and the browser shows its text.
 */
function pictureView(node: ProseMirrorNode, shelf: PictureShelf): NodeView {
	const picture = document.createElement("img");
	picture.className = "inline-block max-w-full align-bottom";
	picture.alt = String(node.attrs.alt ?? "");
	picture.draggable = false;
	const id = cidOf(String(node.attrs.src ?? ""));
	const stop =
		id === null
			? null
			: shelf.watch(id, (url) => {
					if (url === null) picture.removeAttribute("src");
					else picture.src = url;
				});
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
}

const files = (list: FileList | null | undefined) => [...(list ?? [])];

/**
 * Puts the nodes of a cleaned paste in at the cursor, read by the editor's own rules for markup,
 * as a paste: nothing of them is written into the page as markup.
 */
function pasteNodes(view: EditorView, root: HTMLElement): void {
	const slice = SchemaParser.fromSchema(view.state.schema).parseSlice(root);
	view.dispatch(
		view.state.tr
			.replaceSelection(slice)
			.scrollIntoView()
			.setMeta("paste", true)
			.setMeta("uiEvent", "paste"),
	);
}

/**
 * The plugin. Its node view is given by the plugin and not by the editor's own list of node
 * views, which the editor's React component empties when it leaves the page.
 */
export function pictureWays(support: PasteDesk, shelf: PictureShelf): Plugin {
	return new Plugin({
		key: new PluginKey(PICTURE_WAYS),
		props: {
			nodeViews: { picture: (node) => pictureView(node, shelf) },
			handleDOMEvents: {
				// Files pasted (a picture copied, a screenshot) are pictures; the markup that may come
				// with them is not read. Pasted markup is cleaned before the editor parses it (decision
				// 12): a remote picture is left out and said, one written as `data:` is uploaded.
				paste: (view: EditorView, event: ClipboardEvent) => {
					const pasted = files(event.clipboardData?.files);
					if (pasted.length > 0) {
						event.preventDefault();
						support.addPictures(pasted, "paste");
						return true;
					}
					const html = event.clipboardData?.getData("text/html") ?? "";
					if (html === "") return false;
					event.preventDefault();
					pasteNodes(view, cleanPaste(html, support));
					return true;
				},
				// Files dropped on the text are pictures placed where they were dropped; a file dropped
				// elsewhere on the window is attached, as before. Markup dropped from elsewhere is
				// cleaned as a paste is; what is moved inside the text is the editor's own.
				drop: (view: EditorView, event: DragEvent) => {
					if (view.dragging) return false;
					const dropped = files(event.dataTransfer?.files);
					const html = event.dataTransfer?.getData("text/html") ?? "";
					if (dropped.length === 0 && html === "") return false;
					event.preventDefault();
					const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
					if (at !== null) {
						const { doc } = view.state;
						view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(at.pos))));
					}
					if (dropped.length > 0) support.addPictures(dropped, "drop");
					else pasteNodes(view, cleanPaste(html, support));
					return true;
				},
			},
		},
	});
}
