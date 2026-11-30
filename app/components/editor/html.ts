// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { DOMSerializer, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";

/**
 * The editor's text as HTML, as the window keeps and sends it. Every element is made in a
 * document that loads nothing: the editor's own `getHTML` makes them in the page's document
 * first. A picture in the text (ADR-0044) is written `<img src="cid:…" alt="…">` here, though the
 * editor keeps its address out of `src` wherever it draws it (`PICTURE_ADDRESS`).
 */
export function htmlOf(editor: Editor): string {
	const base = DOMSerializer.fromSchema(editor.schema);
	const nodes =
		editor.schema.nodes.picture === undefined
			? base.nodes
			: {
					...base.nodes,
					picture: (node: ProseMirrorNode) =>
						["img", { src: node.attrs.src, alt: node.attrs.alt }] as const,
				};
	const inert = document.implementation.createHTMLDocument("");
	const container = inert.createElement("div");
	container.appendChild(
		new DOMSerializer(nodes, base.marks).serializeFragment(editor.state.doc.content, {
			document: inert,
		}),
	);
	return container.innerHTML;
}
