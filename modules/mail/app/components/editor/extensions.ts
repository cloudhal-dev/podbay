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
import { tableFont } from "../../../shared/index";
import { PictureNode, type PictureSupport } from "./picture-node";
import { SignatureNode } from "./signature-node";
import { TextStyleNode } from "./text-style-node";

/**
 * The bar's font menu (ADR-0043, decision 13), with the installed text-style package's font
 * extension, held to the table: a font is kept only when it is one of the table's fonts, so a
 * pasted span, a stored draft or a signature cannot bring any other `font-family` value (a
 * variable of the app's theme, say) into a message. What is kept is written as the table writes
 * it. The size and the colour marks are not held so: a pasted size or colour that is not the
 * bar's is kept, as it always was.
 */
export const TableFontFamily = FontFamily.extend({
	addGlobalAttributes() {
		return [
			{
				types: this.options.types,
				attributes: {
					fontFamily: {
						default: null,
						parseHTML: (element: HTMLElement) =>
							tableFont(element.style.getPropertyValue("font-family")),
						renderHTML: (attributes: Record<string, unknown>) => {
							const font = tableFont(
								typeof attributes.fontFamily === "string" ? attributes.fontFamily : null,
							);
							return font === null ? {} : { style: `font-family: ${font}` };
						},
					},
				},
			},
		];
	},
});

/**
 * What the editor of a message is made of, in one list, so a test builds the same editor the
 * writing window has (`test/unit/text-style-editor.test.ts`).
 *
 * With `pictures`, the editor of a message being written takes a picture in its text only as a
 * picture of the draft (`PictureNode`, ADR-0044); the window gives it what draws a picture and
 * takes pastes and drops when it is first needed (`picture-ways.ts`).
 * Without, it keeps pictures as markup gives them: the signature's editor in Settings, whose
 * pictures ADR-0044 does not decide.
 */
export function messageExtensions(pictures?: PictureSupport) {
	return [
		// The block of a text style holds the whole message: no line is added after it, where what
		// is written would leave the style (ADR-0043, decision 7).
		StarterKit.configure({ trailingNode: { notAfter: ["textStyleBlock"] } }),
		Underline,
		TextAlign.configure({ types: ["heading", "paragraph"] }),
		LinkExtension.configure({ openOnClick: false }),
		pictures === undefined ? TiptapImage : PictureNode,
		TextStyle,
		FontSize,
		TableFontFamily,
		Color,
		Highlight.configure({ multicolor: true }),
		SignatureNode,
		// The text style a new message starts in (ADR-0043).
		TextStyleNode,
	];
}
