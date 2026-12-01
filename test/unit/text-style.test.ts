// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the text style a new message starts in (ADR-0043). Names cross the API, never CSS
 * values (decision 4); the app writes only the table's literal values (decision 5), in one block
 * that holds no property but the three (decision 7); and a block's style is read back only when
 * it is exactly what the app writes, so nothing else reaches a message through it (B2, B6).
 *
 * That the Worker refuses anything but the names is `test/unit/choices.test.ts` and
 * `test/workerd/choices.test.ts`; the editor, the signature and the templates inside the block
 * are `test/unit/text-style-editor.test.ts`.
 */
import { readFileSync } from "node:fs";
import {
	hasTextStyle,
	NO_TEXT_STYLE,
	TEXT_COLOUR_CHOICES,
	TEXT_COLOURS,
	TEXT_FONT_CHOICES,
	TEXT_FONTS,
	TEXT_SIZE_CHOICES,
	TEXT_SIZES,
	TEXT_STYLE_MARK,
	type TextStyleNames,
	tableFont,
	textStyleCss,
	textStyleOf,
	textStyleValues,
} from "@podbay/mail/shared";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
	inTextStyle as inTextStyleOf,
	restyled as restyledOf,
} from "../../modules/mail/app/lib/text-style-block.ts";

/** The block as the app builds it, with a parser of the tests' own in place of the browser's. */
const dom = new JSDOM("");
const inTextStyle = (html: string, style: TextStyleNames) =>
	inTextStyleOf(html, style, (text) =>
		new dom.window.DOMParser().parseFromString(text, "text/html"),
	);

const restyled = (html: string, style: TextStyleNames) =>
	restyledOf(html, style, (text) => new dom.window.DOMParser().parseFromString(text, "text/html"));

const WRITTEN = [
	...Object.values(TEXT_FONTS),
	...Object.values(TEXT_SIZES),
	...Object.values(TEXT_COLOURS),
];

/** Every text style there is: every name of each list with every name of the others. */
const EVERY: TextStyleNames[] = TEXT_FONT_CHOICES.flatMap((font) =>
	TEXT_SIZE_CHOICES.flatMap((size) =>
		TEXT_COLOUR_CHOICES.map((colour) => ({ font, size, colour })),
	),
);

describe("the table of names and values", () => {
	it("is the record's lists, with the values it writes", () => {
		expect(TEXT_FONT_CHOICES).toEqual(["default", "sans", "serif", "fixed", "wide", "narrow"]);
		expect(TEXT_SIZE_CHOICES).toEqual(["default", "small", "large", "huge"]);
		expect(TEXT_COLOUR_CHOICES).toEqual([
			"default",
			"grey",
			"red",
			"orange",
			"green",
			"teal",
			"blue",
			"purple",
		]);
		expect(TEXT_FONTS).toEqual({
			sans: "Arial, Helvetica, sans-serif",
			serif: 'Georgia, "Times New Roman", serif',
			fixed: '"Courier New", Courier, monospace',
			wide: "Verdana, Geneva, sans-serif",
			narrow: '"Arial Narrow", Arial, sans-serif',
		});
		// The formatting bar's sizes and colours, whose "Normal" and "Usual colour" are the default.
		expect(TEXT_SIZES).toEqual({ small: "13px", large: "18px", huge: "26px" });
		expect(TEXT_COLOURS).toEqual({
			grey: "#616161",
			red: "#c62828",
			orange: "#ef6c00",
			green: "#2e7d32",
			teal: "#00838f",
			blue: "#1565c0",
			purple: "#6a1b9a",
		});
	});

	it("writes literal values only: no address, no import, no variable, no declaration of its own", () => {
		for (const value of WRITTEN) {
			expect(value, value).not.toMatch(/url\(|@import|var\(|expression\(|[;{}<>\\]/i);
		}
		// A font fetches nothing: every list ends in a family the device has.
		for (const font of Object.values(TEXT_FONTS)) {
			expect(font).toMatch(/, (sans-serif|serif|monospace)$/);
		}
		for (const size of Object.values(TEXT_SIZES)) expect(size).toMatch(/^\d+px$/);
		for (const colour of Object.values(TEXT_COLOURS)) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
	});

	it("is what the formatting bar reads, so the bar and the settings cannot drift", () => {
		const bar = readFileSync("modules/mail/app/components/editor/Toolbar.tsx", "utf8");
		expect(bar).toMatch(/import \{[^}]*TEXT_COLOURS[^}]*\} from "(\.\.\/)+shared\/index"/);
		expect(bar).toMatch(/TEXT_FONTS/);
		expect(bar).toMatch(/TEXT_SIZES/);
		// No size, colour or font of its own.
		for (const value of WRITTEN) expect(bar, value).not.toContain(value);
	});
});

describe("the block", () => {
	it("holds no property but the three, each with the table's value, and nothing when nothing is chosen", () => {
		expect(textStyleCss(NO_TEXT_STYLE)).toBe("");
		expect(hasTextStyle(NO_TEXT_STYLE)).toBe(false);
		expect(inTextStyle("<p>Hi</p>", NO_TEXT_STYLE)).toBe("<p>Hi</p>");
		for (const style of EVERY) {
			const css = textStyleCss(style);
			const declarations = css === "" ? [] : css.split("; ");
			for (const declaration of declarations) {
				const [property, ...rest] = declaration.split(": ");
				expect(["font-family", "font-size", "color"], declaration).toContain(property);
				expect(WRITTEN, declaration).toContain(rest.join(": "));
			}
			expect(declarations.length).toBe(
				[style.font, style.size, style.colour].filter((name) => name !== "default").length,
			);
			expect(hasTextStyle(style)).toBe(declarations.length > 0);
		}
	});

	it("is one marked element around what a message begins with, and gives an empty one a line", () => {
		const style: TextStyleNames = { font: "serif", size: "large", colour: "blue" };
		expect(inTextStyle("<p>Hi</p>", style)).toBe(
			`<div ${TEXT_STYLE_MARK}="" style="font-family: Georgia, &quot;Times New Roman&quot;, serif; font-size: 18px; color: #1565c0"><p>Hi</p></div>`,
		);
		expect(inTextStyle("", { ...NO_TEXT_STYLE, size: "small" })).toBe(
			`<div ${TEXT_STYLE_MARK}="" style="font-size: 13px"><p></p></div>`,
		);
	});

	it("is put in place of the one a message began in, with all it held and nothing else touched", () => {
		const began = `<div ${TEXT_STYLE_MARK}="" style="font-size: 13px"><p></p><div data-signature=""><p>Desk</p></div><blockquote><p>Quoted</p></blockquote></div>`;
		expect(restyled(began, { font: "default", size: "large", colour: "red" })).toBe(
			`<div ${TEXT_STYLE_MARK}="" style="font-size: 18px; color: #c62828"><p></p><div data-signature=""><p>Desk</p></div><blockquote><p>Quoted</p></blockquote></div>`,
		);
		// A message that began with no block gets one; one whose style is the default loses it.
		expect(restyled("<p></p><p>Hi</p>", { ...NO_TEXT_STYLE, size: "small" })).toBe(
			`<div ${TEXT_STYLE_MARK}="" style="font-size: 13px"><p></p><p>Hi</p></div>`,
		);
		expect(restyled(began, NO_TEXT_STYLE)).toBe(
			'<p></p><div data-signature=""><p>Desk</p></div><blockquote><p>Quoted</p></blockquote>',
		);
		// Only the message's own block is replaced: one inside what it quotes is the other person's.
		const quoted = `<p></p><blockquote><div ${TEXT_STYLE_MARK}="" style="color: #c62828"><p>Theirs</p></div></blockquote>`;
		expect(restyled(quoted, { ...NO_TEXT_STYLE, colour: "blue" })).toBe(
			`<div ${TEXT_STYLE_MARK}="" style="color: #1565c0">${quoted}</div>`,
		);
	});

	it("draws a sample with the same values, and none for the default", () => {
		expect(textStyleValues(NO_TEXT_STYLE)).toEqual({});
		expect(textStyleValues({ font: "fixed", size: "huge", colour: "teal" })).toEqual({
			fontFamily: '"Courier New", Courier, monospace',
			fontSize: "26px",
			color: "#00838f",
		});
	});

	it("never writes a name it does not know, whatever reached it", () => {
		const strange = {
			font: "Comic Sans MS",
			size: "toString",
			colour: "constructor",
		} as unknown as TextStyleNames;
		expect(textStyleCss(strange)).toBe("");
		expect(textStyleValues(strange)).toEqual({});
	});
});

describe("reading a block's style back", () => {
	it("gives the names of every style the app writes", () => {
		for (const style of EVERY) expect(textStyleOf(textStyleCss(style))).toEqual(style);
	});

	it("reads nothing it did not write: another property, another value, another spelling", () => {
		for (const css of [
			"",
			"background-image: url(https://tracker.example.test/p.png)",
			"font-family: url(x)",
			"font-family: Comic Sans MS, cursive",
			"font-family: Georgia, 'Times New Roman', serif",
			"font-size: 14px",
			"font-size: 18PX",
			"color: red",
			"color: rgb(21, 101, 192)",
			"color: #1565C0",
			"color: var(--kumo-brand)",
			"color: #1565c0 !important",
			"font-size: 13px x",
			"@import url(x); color: #1565c0x",
		]) {
			expect(textStyleOf(css), css).toEqual(NO_TEXT_STYLE);
		}
		// What it knows it reads, beside what it does not, which is left out.
		expect(textStyleOf("position: fixed; color: #c62828; background: url(x)")).toEqual({
			...NO_TEXT_STYLE,
			colour: "red",
		});
		// A property's name is read in any case, as CSS does; its value only as written.
		expect(textStyleOf("FONT-SIZE: 26px")).toEqual({ ...NO_TEXT_STYLE, size: "huge" });
	});
});

describe("the font a mark of the bar keeps", () => {
	it("is a font of the table, written as the table writes it, however a browser quoted it", () => {
		for (const font of Object.values(TEXT_FONTS)) expect(tableFont(font)).toBe(font);
		expect(tableFont("Georgia, Times New Roman, serif")).toBe(TEXT_FONTS.serif);
		expect(tableFont("'Courier New',Courier,  monospace")).toBe(TEXT_FONTS.fixed);
		expect(tableFont("ARIAL, Helvetica, Sans-Serif")).toBe(TEXT_FONTS.sans);
	});

	it("is nothing for any other value", () => {
		for (const value of [
			null,
			undefined,
			"",
			"var(--x)",
			"Verdana",
			"Verdana, Geneva",
			"Comic Sans MS, cursive",
			"url(https://fonts.example.test/x.woff2)",
			"Arial, Helvetica, sans-serif; color: red",
		]) {
			expect(tableFont(value), String(value)).toBeNull();
		}
	});
});
