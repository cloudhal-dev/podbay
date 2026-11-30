// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a key belongs to the shortcuts or to the control that has the focus (#159). The list's
 * shortcuts listen on the whole window, and Enter there opens the conversation under the cursor;
 * Enter on a link or a button of the rail is that link's or that button's.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { shortcutTakes } from "../../modules/mail/app/lib/shortcut-keys";

const LINE = "[data-line]";

/** A page as the mailbox draws it: a rail of links and buttons, a toolbar, a list of lines. */
function drawPage() {
	document.body.innerHTML = `
		<nav aria-label="Folders">
			<a id="sent" href="/mailbox/a/emails/sent">Sent</a>
			<button id="fold" type="button" aria-label="Fold Work">v</button>
		</nav>
		<button id="archive" type="button">Archive</button>
		<input id="search" type="search" />
		<textarea id="text"></textarea>
		<select id="size"><option>25</option></select>
		<div id="list">
			<div>
				<button id="star" type="button" aria-label="Star">*</button>
				<button id="line" type="button" data-line="">A conversation</button>
			</div>
		</div>`;
}
const at = (id: string) => document.getElementById(id);

describe("which key a shortcut takes", () => {
	beforeEach(drawPage);
	afterEach(() => {
		document.body.innerHTML = "";
	});

	it("Enter on a place of the rail follows the link, not the list", () => {
		expect(shortcutTakes("Enter", at("sent"), LINE)).toBe(false);
	});

	it("Enter on a button outside the list presses the button", () => {
		expect(shortcutTakes("Enter", at("fold"), LINE)).toBe(false);
		expect(shortcutTakes("Enter", at("archive"), LINE)).toBe(false);
	});

	it("Enter on a control inside a line, the line's star, presses that control", () => {
		expect(shortcutTakes("Enter", at("star"), LINE)).toBe(false);
	});

	it("Enter on a line of the list opens the conversation under the cursor", () => {
		expect(shortcutTakes("Enter", at("line"), LINE)).toBe(true);
	});

	it("Enter with the focus on nothing opens the conversation under the cursor", () => {
		expect(shortcutTakes("Enter", document.body, LINE)).toBe(true);
		expect(shortcutTakes("Enter", document.documentElement, LINE)).toBe(true);
		expect(shortcutTakes("Enter", null, LINE)).toBe(true);
		expect(shortcutTakes("Enter", window, LINE)).toBe(true);
	});

	it("shortcuts that name no control of their own take Enter only on nothing", () => {
		expect(shortcutTakes("Enter", at("line"))).toBe(false);
		expect(shortcutTakes("Enter", document.body)).toBe(true);
	});

	it("a key no control acts on stays a shortcut while a link or a button has the focus", () => {
		for (const key of ["j", "e", "#", "Shift+I", "/", "?"]) {
			expect(shortcutTakes(key, at("sent"), LINE)).toBe(true);
			expect(shortcutTakes(key, at("archive"), LINE)).toBe(true);
			expect(shortcutTakes(key, at("line"), LINE)).toBe(true);
		}
	});

	it("no key is a shortcut while the reader types in a field", () => {
		for (const field of ["search", "text", "size"]) {
			for (const key of ["Enter", "j", "c", "/"]) {
				expect(shortcutTakes(key, at(field), LINE)).toBe(false);
			}
		}
	});
});
