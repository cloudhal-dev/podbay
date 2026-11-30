// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the editor keeps a signature's block (ADR-0022, decision 8). The writing window holds
 * a message as the editor gives it back, so the mark must survive the editor, or the Signature
 * menu would find nothing to replace and add a second signature.
 */
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { SignatureNode } from "../../modules/mail/app/components/editor/signature-node.ts";
import { withSignature } from "../../modules/mail/app/lib/signatures.ts";

let editor: Editor | null = null;
afterEach(() => {
	editor?.destroy();
	editor = null;
});

/** What the editor gives back for `html`, as the writing window holds it. */
function edited(html: string, withNode = true): string {
	editor = new Editor({
		extensions: withNode ? [StarterKit, SignatureNode] : [StarterKit],
		content: html,
	});
	return editor.getHTML();
}

describe("the editor and a signature's block", () => {
	const reply =
		'<p>My answer</p><div data-signature=""><p>Ayşe</p><p>Support</p></div><blockquote><p>Hi</p></blockquote>';

	it("keeps the block and its mark, with what is in it", () => {
		expect(edited(reply)).toBe(reply);
	});

	it("keeps it through a change made by the menu", () => {
		const changed = edited(withSignature(edited(reply), "<p>Other</p>", "Forwarded message:"));
		expect(changed).toBe(
			'<p>My answer</p><div data-signature=""><p>Other</p></div><blockquote><p>Hi</p></blockquote>',
		);
	});

	it("wraps a signature of plain words in a paragraph inside the block", () => {
		expect(edited('<div data-signature="">Regards<br>Ayşe</div>')).toBe(
			'<div data-signature=""><p>Regards<br>Ayşe</p></div>',
		);
	});

	it("would lose the mark without it, which is why it is there", () => {
		expect(edited(reply, false)).not.toContain("data-signature");
	});
});
