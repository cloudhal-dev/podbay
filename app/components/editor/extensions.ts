// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Color } from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import TiptapImage from "@tiptap/extension-image";
import LinkExtension from "@tiptap/extension-link";
import TextAlign from "@tiptap/extension-text-align";
import { FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import Underline from "@tiptap/extension-underline";
import StarterKit from "@tiptap/starter-kit";
import { SignatureNode } from "./signature-node";
import { TextStyleNode } from "./text-style-node";

/**
 * What the editor of a message is made of, in one list, so a test builds the same editor the
 * writing window has (`test/unit/text-style-editor.test.ts`).
 */
export function messageExtensions() {
	return [
		// The block of a text style holds the whole message: no line is added after it, where what
		// is written would leave the style (ADR-0043, decision 7).
		StarterKit.configure({ trailingNode: { notAfter: ["textStyleBlock"] } }),
		Underline,
		TextAlign.configure({ types: ["heading", "paragraph"] }),
		LinkExtension.configure({ openOnClick: false }),
		TiptapImage,
		TextStyle,
		FontSize,
		// The bar's font menu (ADR-0043, decision 13), with the installed text-style package.
		FontFamily,
		Color,
		Highlight.configure({ multicolor: true }),
		SignatureNode,
		// The text style a new message starts in (ADR-0043).
		TextStyleNode,
	];
}
