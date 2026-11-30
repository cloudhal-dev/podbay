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
import { messageExtensions } from "../../modules/mail/app/components/editor/extensions.ts";
import { pressBelowText, takePressToText } from "../../modules/mail/app/components/editor/press.ts";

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

	it("has the focus and the cursor at the end of the text by its own end, without waiting a frame", () => {
		// No frame comes in this test: what waits for one never happens, as it has not happened yet
		// when a fast typist's first key arrives.
		const frames = window.requestAnimationFrame;
		window.requestAnimationFrame = () => 0;
		try {
			const wrapper = document.createElement("div");
			document.body.appendChild(wrapper);
			editor = new Editor({
				element: wrapper,
				extensions: messageExtensions(),
				content: '<div data-text-style="" style="color: #1565c0"><p>Hi</p></div>',
			});
			(document.activeElement as HTMLElement | null)?.blur();
			expect(editor.view.hasFocus()).toBe(false);
			takePressToText(editor);
			expect(editor.view.hasFocus()).toBe(true);
			expect(document.activeElement).toBe(editor.view.dom);
			// At the end of the text, inside the block of the style.
			const { $head } = editor.state.selection;
			expect($head.parent.textContent).toBe("Hi");
			expect($head.parentOffset).toBe(2);
			expect($head.depth).toBeGreaterThan(1);
		} finally {
			window.requestAnimationFrame = frames;
		}
	});
});
