// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the editor keeps a text style's block (ADR-0043, decisions 7 to 9). The writing window
 * holds a message as the editor gives it back, so the block must survive the editor, a draft
 * opened again, "Remove formatting" and the signature menu; and what the editor writes in it is
 * only ever the table's values, whatever a stored draft held.
 */
import { NO_TEXT_STYLE, type TextStyleNames } from "@podbay/mail/shared";
import { GapCursor } from "@tiptap/pm/gapcursor";
import { TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import createDOMPurify from "dompurify";
import { afterEach, describe, expect, it } from "vitest";
import { messageExtensions } from "../../modules/mail/app/components/editor/extensions.ts";
import { type SignatureTools, withSignature } from "../../modules/mail/app/lib/signatures.ts";
import { templateFrom, templateToInsert } from "../../modules/mail/app/lib/templates.ts";
import { inTextStyle } from "../../modules/mail/app/lib/text-style-block.ts";

let editor: Editor | null = null;
afterEach(() => {
	editor?.destroy();
	editor = null;
});

/** The editor of the writing window, holding `html`. */
function open(html: string): Editor {
	editor = new Editor({ extensions: messageExtensions(), content: html });
	return editor;
}
/** What the editor gives back for `html`, as the writing window holds it. */
const edited = (html: string) => open(html).getHTML();

const purify = createDOMPurify(window);
const tools: SignatureTools = {
	sanitize: (html, config) => purify.sanitize(html, config) as unknown as string,
	parse: (html) => new DOMParser().parseFromString(html, "text/html"),
};

const STYLE: TextStyleNames = { font: "serif", size: "large", colour: "blue" };
const CSS = 'font-family: Georgia, "Times New Roman", serif; font-size: 18px; color: #1565c0';
const BLOCK = `<div data-text-style="" style="font-family: Georgia, &quot;Times New Roman&quot;, serif; font-size: 18px; color: #1565c0">`;

describe("the editor and a text style's block", () => {
	it("keeps a new message's block, its mark and its style, as one block with nothing after it", () => {
		const start = inTextStyle("<p></p>", STYLE);
		const html = edited(start);
		expect(html).toBe(`${BLOCK}<p></p></div>`);
		// Written in, it is still one block: no line is added after it.
		const one = open(start);
		one.commands.focus("start");
		one.commands.insertContent("Hello");
		expect(one.getHTML()).toBe(`${BLOCK}<p>Hello</p></div>`);
		const element = new DOMParser().parseFromString(one.getHTML(), "text/html").body;
		expect(element.children).toHaveLength(1);
		expect(element.firstElementChild?.getAttribute("style")).toBe(CSS);
	});

	it("keeps an answer whole inside it: the line to write on, the signature and the quoted text", () => {
		const answer = inTextStyle(
			'<p></p><div data-signature=""><p>Ayşe</p></div><blockquote><p>On Monday, a@b.test wrote:</p><p>Hi</p></blockquote>',
			STYLE,
		);
		expect(edited(answer)).toBe(answer.replace(/^<div[^>]*>/, BLOCK));
	});

	it("keeps the block of a draft opened again, with the style it began in", () => {
		const draft = `${BLOCK}<p>Written last week.</p></div>`;
		expect(edited(edited(draft))).toBe(draft);
	});

	it("writes no style it did not write itself, whatever a stored draft held", () => {
		for (const [stored, kept] of [
			['<div data-text-style="" style="background-image: url(https://x.test/p.png)">', ""],
			['<div data-text-style="" style="font-family: Comic Sans MS; color: red">', ""],
			[
				'<div data-text-style="" style="color: #c62828; position: fixed">',
				' style="color: #c62828"',
			],
			[
				'<div data-text-style="" style="font-size: 13px; font-size: 99px">',
				' style="font-size: 13px"',
			],
		] as const) {
			expect(edited(`${stored}<p>Words</p></div>`), stored).toBe(
				`<div data-text-style=""${kept}><p>Words</p></div>`,
			);
		}
	});

	it("keeps the block through Remove formatting, which takes off the bar's marks inside it", () => {
		const one = open(`${BLOCK}<p><span style="color: #c62828">Red words</span></p></div>`);
		one.chain().selectAll().unsetAllMarks().clearNodes().unsetTextAlign().run();
		expect(one.getHTML()).toBe(`${BLOCK}<p>Red words</p></div>`);
	});

	it("lets the bar's font win inside the block for what it covers, and take it off again", () => {
		const one = open(`${BLOCK}<p>Words</p></div>`);
		one.chain().selectAll().setFontFamily("Verdana, Geneva, sans-serif").run();
		expect(one.getHTML()).toBe(
			// A mark's style is written by the browser's CSS object, which ends it with a semicolon.
			`${BLOCK}<p><span style="font-family: Verdana, Geneva, sans-serif;">Words</span></p></div>`,
		);
		one.chain().selectAll().unsetFontFamily().run();
		expect(one.getHTML()).toBe(`${BLOCK}<p>Words</p></div>`);
	});

	it("keeps the block when everything is selected and written over, or deleted", () => {
		const typed = open(`${BLOCK}<p>Old words</p><blockquote><p>Hi</p></blockquote></div>`);
		typed.commands.selectAll();
		// As a key does: the text replaces the selection.
		typed.view.dispatch(typed.state.tr.insertText("New words"));
		expect(typed.getHTML()).toBe(`${BLOCK}<p>New words</p></div>`);

		const pasted = open(`${BLOCK}<p>Old words</p></div>`);
		pasted.chain().selectAll().insertContent("<p>Pasted</p>").run();
		expect(pasted.getHTML()).toBe(`${BLOCK}<p>Pasted</p></div>`);

		const emptied = open(`${BLOCK}<p>Old words</p></div>`);
		emptied.chain().selectAll().deleteSelection().run();
		expect(emptied.getHTML()).toBe(`${BLOCK}<p></p></div>`);
	});

	it("leaves a message put in whole as it is: a new one without a style has no block", () => {
		const one = open(`${BLOCK}<p>Old words</p></div>`);
		one.commands.setContent("<p>A message without a style</p>");
		expect(one.getHTML()).toBe("<p>A message without a style</p>");
	});

	it("would lose the block without its node, which is why it is there", () => {
		editor = new Editor({ extensions: [StarterKit], content: `${BLOCK}<p>Words</p></div>` });
		expect(editor.getHTML()).not.toContain("data-text-style");
	});

	it("has no block at all when nothing is chosen", () => {
		expect(edited(inTextStyle("<p>Hi</p>", NO_TEXT_STYLE))).toBe("<p>Hi</p>");
	});
});

describe("the signature menu and the templates inside the block", () => {
	it("puts a signature chosen later inside the block, under what is written", () => {
		const changed = withSignature(
			edited(inTextStyle("<p>Words</p>", STYLE)),
			"<p>Ayşe</p>",
			"Forwarded message:",
			tools,
		);
		expect(edited(changed)).toBe(
			`${BLOCK}<p>Words</p><div data-signature=""><p>Ayşe</p></div></div>`,
		);
	});

	it("replaces or takes out the signature inside the block and leaves the quoted text", () => {
		const answer = edited(
			inTextStyle(
				'<p></p><div data-signature=""><p>Ayşe</p></div><blockquote><p>Hi</p></blockquote>',
				STYLE,
			),
		);
		expect(edited(withSignature(answer, "<p>Other</p>", "Forwarded message:", tools))).toBe(
			`${BLOCK}<p></p><div data-signature=""><p>Other</p></div><blockquote><p>Hi</p></blockquote></div>`,
		);
		expect(edited(withSignature(answer, null, "Forwarded message:", tools))).toBe(
			`${BLOCK}<p></p><blockquote><p>Hi</p></blockquote></div>`,
		);
	});

	it("puts a signature above the quoted text inside the block when there was none", () => {
		const answer = edited(inTextStyle("<p></p><blockquote><p>Hi</p></blockquote>", STYLE));
		expect(edited(withSignature(answer, "<p>Ayşe</p>", "Forwarded message:", tools))).toBe(
			`${BLOCK}<p></p><div data-signature=""><p>Ayşe</p></div><blockquote><p>Hi</p></blockquote></div>`,
		);
	});

	it("saves a template without the block, and puts one in without a block of its own", () => {
		const body = edited(
			inTextStyle(
				'<p>Thanks for asking.</p><div data-signature=""><p>Ayşe</p></div><blockquote><p>Hi</p></blockquote>',
				STYLE,
			),
		);
		expect(templateFrom(body, "Forwarded message:", tools)).toBe("<p>Thanks for asking.</p>");
		const inserted = templateToInsert(`${BLOCK}<p>A template</p></div>`, tools);
		expect(inserted).not.toContain("data-text-style");
		expect(inserted).toContain("A template");
	});

	it("does not let a signature bring a block of its own", () => {
		const changed = withSignature(
			"<p>Words</p>",
			`${BLOCK}<p>Ayşe</p></div>`,
			"Forwarded message:",
			tools,
		);
		expect(changed).not.toContain("data-text-style");
	});
});

describe("nothing written lands outside the block", () => {
	/** The position at the end of the block's text, where a key past its end leaves the cursor. */
	const endOfText = (one: Editor) => {
		const block = one.state.doc.firstChild;
		if (block === null) throw new Error("no block");
		return TextSelection.near(one.state.doc.resolve(block.nodeSize - 1), -1);
	};

	it("takes the cursor into the block from a click below it, and what is typed then is inside", () => {
		const one = open(`${BLOCK}<p></p></div>`);
		const block = one.state.doc.firstChild;
		if (block === null) throw new Error("no block");
		// A click below the block puts the cursor between the document's blocks, after it.
		one.view.dispatch(
			one.state.tr.setSelection(new GapCursor(one.state.doc.resolve(block.nodeSize))),
		);
		expect(one.state.selection.$head.depth).toBeGreaterThan(0);
		one.view.dispatch(one.state.tr.insertText("Hello Ada, the notes for Friday are below."));
		expect(one.getHTML()).toBe(`${BLOCK}<p>Hello Ada, the notes for Friday are below.</p></div>`);
	});

	it("moves a line put after the block into it, at its end, with the cursor", () => {
		const one = open(`${BLOCK}<p>Words</p></div>`);
		const { schema } = one.state;
		const after = one.state.doc.content.size;
		const tr = one.state.tr.insert(after, schema.nodes.paragraph.create(null, schema.text("Late")));
		tr.setSelection(TextSelection.create(tr.doc, after + 5));
		one.view.dispatch(tr);
		expect(one.getHTML()).toBe(`${BLOCK}<p>Words</p><p>Late</p></div>`);
		one.view.dispatch(one.state.tr.insertText("r"));
		expect(one.getHTML()).toBe(`${BLOCK}<p>Words</p><p>Later</p></div>`);
	});

	it("keeps a new line made by Enter at its end inside it", () => {
		const one = open(`${BLOCK}<p>Words</p></div>`);
		one.view.dispatch(one.state.tr.setSelection(endOfText(one)));
		one.commands.keyboardShortcut("Enter");
		one.view.dispatch(one.state.tr.insertText("Next line"));
		expect(one.getHTML()).toBe(`${BLOCK}<p>Words</p><p>Next line</p></div>`);
	});

	it("keeps what is pasted at its end inside it", () => {
		const one = open(`${BLOCK}<p>Words</p></div>`);
		one.view.dispatch(one.state.tr.setSelection(endOfText(one)));
		// jsdom has no clipboard event; the editor makes one to say where the paste came from.
		const scope = globalThis as { ClipboardEvent?: unknown };
		scope.ClipboardEvent ??= class extends Event {
			clipboardData = null;
		};
		one.view.pasteHTML("<p>Pasted one</p><p>Pasted two</p>");
		const html = one.getHTML();
		expect(html.startsWith(BLOCK), html).toBe(true);
		expect(html.match(/data-text-style/g)).toHaveLength(1);
		expect(html.endsWith("Pasted two</p></div>"), html).toBe(true);
	});

	it("makes no block in a message without one", () => {
		const one = open("<p>Words</p><blockquote><p>Hi</p></blockquote>");
		one.view.dispatch(one.state.tr.setSelection(endOfText(one)));
		one.view.dispatch(one.state.tr.insertText("!"));
		// The editor's own empty line after a quote is added as before; nothing else changes.
		expect(one.getHTML()).toBe("<p>Words!</p><blockquote><p>Hi</p></blockquote><p></p>");
	});
});

describe("the bar's font is one of the table's", () => {
	it("keeps a font of the table, however the quotes were written, and drops any other", () => {
		expect(
			edited('<p><span style="font-family: Verdana, Geneva, sans-serif">Kept</span></p>'),
		).toBe('<p><span style="font-family: Verdana, Geneva, sans-serif;">Kept</span></p>');
		expect(
			edited(`<p><span style="font-family: 'Courier New', Courier, monospace">Kept</span></p>`),
		).toContain("Courier New");
		for (const font of [
			"var(--x)",
			"var(--kumo-font)",
			"Comic Sans MS",
			"Verdana",
			"url(https://fonts.example.test/x.woff2)",
		]) {
			const html = edited(`<p><span style="font-family: ${font}">Dropped</span></p>`);
			expect(html, font).not.toContain("font-family");
			expect(html, font).toContain("Dropped");
		}
	});

	it("drops a font that is not the table's from a stored draft's block as well", () => {
		const html = edited(`${BLOCK}<p><span style="font-family: var(--x)">Inside</span></p></div>`);
		// The span stays, empty of style, as the text-style mark keeps one it parsed.
		expect(html).toBe(`${BLOCK}<p><span>Inside</span></p></div>`);
	});
});
