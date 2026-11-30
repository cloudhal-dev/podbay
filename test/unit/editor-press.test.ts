// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a press on the empty part of the editor's panel takes the cursor to the text. The text
 * of a short message is shorter than its panel; a press below it used to put the focus nowhere,
 * so what was typed next went nowhere. A press on the text itself is the editor's own.
 */
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { messageExtensions } from "../../app/components/editor/extensions.ts";
import { pressBelowText } from "../../app/components/editor/press.ts";

let editor: Editor | null = null;
afterEach(() => {
	editor?.destroy();
	editor = null;
	document.body.innerHTML = "";
});

describe("a press on the editor's panel", () => {
	it("is taken to the text when it lands outside it, and left to the editor on it", () => {
		const panel = document.createElement("div");
		const wrapper = document.createElement("div");
		panel.appendChild(wrapper);
		document.body.appendChild(panel);
		editor = new Editor({
			element: wrapper,
			extensions: messageExtensions(),
			content: "<p>Hi</p>",
		});
		const text = panel.querySelector(".ProseMirror");
		const paragraph = panel.querySelector(".ProseMirror p");
		expect(text).not.toBeNull();
		expect(pressBelowText(panel)).toBe(true);
		expect(pressBelowText(wrapper)).toBe(true);
		expect(pressBelowText(text)).toBe(false);
		expect(pressBelowText(paragraph)).toBe(false);
		expect(pressBelowText(null)).toBe(false);
	});
});
