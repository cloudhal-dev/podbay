/**
 * Tier 0: a person's templates (ADR-0025).
 *
 * - a template is put into a message cleaned: no script, no event handler, no `javascript:`
 *   link, no `data:` or `cid:` picture, and no signature's mark, so it never becomes a second
 *   signature (decision 9);
 * - what is saved is the person's own words: no signature's block, no quoted text of an answer
 *   or a forward, no `data:` or `cid:` picture (decision 8);
 * - a request is held to the strict schema: a name of 1 to 100 characters, a body of at most
 *   20,000, and nothing else (decision 6);
 * - only the store and the route name the table.
 *
 * Who may reach which template, and the limits the Worker holds, are proven in the Workers
 * runtime in test/workerd/templates.test.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
	parseNewTemplate,
	parseTemplateChange,
} from "../../apps/podbay/shared/templates-schema.ts";
import type { SignatureTools } from "../../modules/mail/app/lib/signatures.ts";
import { templateFrom, templateToInsert } from "../../modules/mail/app/lib/templates.ts";
import { isTemplateId, nameKey, TEMPLATE_LIMITS } from "../../modules/mail/shared/templates.ts";

const dom = new JSDOM("");
const purify = createDOMPurify(dom.window as unknown as Window & typeof globalThis);
const tools: SignatureTools = {
	sanitize: (html, config) => purify.sanitize(html, config) as unknown as string,
	parse: (html) => new dom.window.DOMParser().parseFromString(html, "text/html"),
};
const FORWARD = "Forwarded message:";

describe("a template put into a message", () => {
	const hostile = [
		"<p>Dear customer,</p>",
		"<script>alert(1)</script>",
		'<p onclick="alert(2)">Thank you for <b onmouseover="alert(3)">writing</b>.</p>',
		'<p><a href="javascript:alert(4)">Our terms</a></p>',
		'<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="a dot"></p>',
		'<p><img src=" CID:logo@example.test" alt="a logo"></p>',
		'<svg><script>alert(5)</script></svg><iframe src="https://evil.test/"></iframe>',
		'<img src="x" onerror="alert(6)">',
	].join("");

	it("comes without a script, an event handler, a javascript: link and a data: picture", () => {
		const put = templateToInsert(hostile, tools);
		const root = tools.parse(put).body;
		expect(root.querySelectorAll("script, iframe")).toHaveLength(0);
		for (const element of root.querySelectorAll("*")) {
			for (const attribute of element.getAttributeNames()) {
				expect(attribute.startsWith("on"), `${element.tagName} ${attribute}`).toBe(false);
			}
		}
		expect(put.toLowerCase()).not.toContain("javascript:");
		expect(put.toLowerCase()).not.toContain("data:");
		expect(put.toLowerCase()).not.toContain("cid:");
		expect(put).not.toContain("alert");
		// The words stay, with the link's text and its formatting.
		expect(root.textContent).toBe("Dear customer,Thank you for writing.Our terms");
		expect(root.querySelector("b")?.textContent).toBe("writing");
	});

	it("is never a second signature, and keeps what a person wrote", () => {
		const put = templateToInsert(
			'<div data-signature=""><p>Regards</p></div><p style="color: rgb(200, 0, 0)">Red</p><img src="https://pictures.example.test/a.png" alt="remote">',
			tools,
		);
		expect(put).not.toContain("data-signature");
		expect(put).toContain("<p>Regards</p>");
		expect(put).toContain('style="color: rgb(200, 0, 0)"');
		// A remote picture is not a picture of a message: it is shown as the editor shows it.
		expect(put).toContain('src="https://pictures.example.test/a.png"');
	});

	it("takes out media of every kind DOMPurify lets data: through on, without the editor's help", () => {
		const put = templateToInsert(
			[
				"<p>kept</p>",
				'<svg width="10" height="10"><image href="data:image/png;base64,AA==" width="10" height="10"></image></svg>',
				'<svg><image xlink:href="cid:part2@example.test"></image></svg>',
				'<video src="data:video/mp4;base64,AA==" poster="data:image/png;base64,AA=="></video>',
				'<video src="https://media.example.test/a.mp4" poster="data:image/png;base64,AA=="></video>',
				'<audio src="data:audio/wav;base64,AA=="></audio>',
				'<video><source src="cid:clip@example.test"><track src="data:text/vtt;base64,AA=="></video>',
			].join(""),
			tools,
		);
		const root = tools.parse(put).body;
		expect(root.querySelectorAll("image, audio, track")).toHaveLength(0);
		expect(put.toLowerCase()).not.toContain("data:");
		expect(put.toLowerCase()).not.toContain("cid:");
		expect(root.querySelector("p")?.textContent).toBe("kept");
	});

	it("takes out a picture whose list of sources names data:", () => {
		const put = templateToInsert(
			'<p>x</p><img srcset="https://pictures.example.test/a.png 1x, data:image/png;base64,AA== 2x">',
			tools,
		);
		expect(put).toBe("<p>x</p>");
	});
});

describe("what is saved as a template", () => {
	it("keeps the person's words and takes out the signature, the quoted text and embedded pictures", () => {
		const body = [
			"<p></p>",
			"<p>Thanks for the order.</p>",
			'<p><img src="data:image/png;base64,iVBORw0KGgo="> <img src="cid:part1@example.test"></p>',
			'<p><img src="https://pictures.example.test/logo.png"></p>',
			'<div data-signature=""><p>Ada, Support</p></div>',
			"<br>",
			"<blockquote><p>On a day, someone wrote:</p><p>Their own mail</p></blockquote>",
			"<p>after the quote</p>",
		].join("");
		expect(templateFrom(body, FORWARD, tools)).toBe(
			'<p>Thanks for the order.</p><p><img src="https://pictures.example.test/logo.png"></p>',
		);
	});

	it("leaves out an svg picture and a video whose address is data:", () => {
		const body =
			'<p>Words</p><svg><image href="data:image/png;base64,AA=="></image></svg><video src="data:video/mp4;base64,AA==" poster="data:image/png;base64,AA=="></video>';
		const saved = templateFrom(body, FORWARD, tools);
		expect(saved.toLowerCase()).not.toContain("data:");
		expect(saved).toContain("<p>Words</p>");
	});

	it("leaves out a forwarded message", () => {
		const body = `<p>See below.</p><p>${FORWARD}</p><p>From: someone@sender.test</p><p>Their words</p>`;
		expect(templateFrom(body, FORWARD, tools)).toBe("<p>See below.</p>");
	});

	it("is nothing when only the signature and the quote were there", () => {
		const body =
			'<p></p><div data-signature=""><p>Ada</p></div><br><blockquote>Theirs</blockquote>';
		expect(templateFrom(body, FORWARD, tools)).toBe("");
	});
});

describe("a request about a template", () => {
	it("takes a name of 1 to 100 characters, without the spaces around it, and a body of at most 20,000", () => {
		expect(parseNewTemplate({ name: "  Thanks  ", html: "<p>x</p>" })).toEqual({
			name: "Thanks",
			html: "<p>x</p>",
		});
		const name = "𝒜".repeat(TEMPLATE_LIMITS.name);
		const html = "h".repeat(TEMPLATE_LIMITS.html);
		expect(parseNewTemplate({ name, html })).toEqual({ name, html });
		expect(parseNewTemplate({ name: "", html: "" })).toBeNull();
		expect(parseNewTemplate({ name: " ", html: "" })).toBeNull();
		expect(parseNewTemplate({ name: `${name}a`, html })).toBeNull();
		expect(parseNewTemplate({ name, html: `${html}h` })).toBeNull();
		// An empty body is a template that puts in nothing; the app does not save one.
		expect(parseNewTemplate({ name: "Empty", html: "" })).toEqual({ name: "Empty", html: "" });
	});

	it("refuses a key it does not know, and a change that names nothing", () => {
		for (const body of [
			{ name: "A", html: "", userId: "u" },
			{ name: "A", html: "", subject: "s" },
			{ name: "A", html: "", files: [] },
			{ name: "A" },
			{ html: "" },
			[],
			null,
			"text",
		]) {
			expect(parseNewTemplate(body), JSON.stringify(body)).toBeNull();
		}
		expect(parseTemplateChange({})).toBeNull();
		expect(parseTemplateChange({ name: "A", id: "x" })).toBeNull();
		expect(parseTemplateChange({ name: "  B " })).toEqual({ name: "B" });
		expect(parseTemplateChange({ html: "<p>x</p>" })).toEqual({ html: "<p>x</p>" });
	});

	it("compares names without regard to case in every alphabet, and knows an id by its shape", () => {
		expect(nameKey("ÄRGER")).toBe(nameKey("ärger"));
		expect(nameKey("Iced")).toBe(nameKey("ICED"));
		expect(isTemplateId("0123456789abcdef0123456789abcdef")).toBe(true);
		for (const id of ["0123456789ABCDEF0123456789ABCDEF", "x-1", "", 7]) {
			expect(isTemplateId(id), String(id)).toBe(false);
		}
	});
});

describe("the table", () => {
	it("is named in code by the store alone", () => {
		const named: string[] = [];
		const walk = (dir: string) => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				if (entry.name === "node_modules") continue;
				const path = join(dir, entry.name);
				if (entry.isDirectory()) walk(path);
				else if (
					entry.isFile() &&
					/\.(ts|tsx)$/.test(entry.name) &&
					readFileSync(path, "utf8").includes("user_templates")
				) {
					named.push(path);
				}
			}
		};
		for (const dir of ["apps", "packages", "modules"]) walk(dir);
		expect(named).toEqual([join("apps", "podbay", "workers", "lib", "templates.ts")]);
	});
});
