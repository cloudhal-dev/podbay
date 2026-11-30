// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * ADR-0031, decisions 2 and 4: what the search index holds of a message, and one folding of
 * letters on both sides of a search (`modules/mail/shared/search-text.ts`).
 */
import { describe, expect, it, vi } from "vitest";
import {
	fold,
	indexedSender,
	MAX_INDEXED_FIELD,
	MAX_INDEXED_TEXT,
	type SearchableRow,
	searchTextOf,
} from "../../modules/mail/shared/search-text.ts";

const row = (over: Partial<SearchableRow> = {}): SearchableRow => ({
	subject: "",
	sender: "ada@sender.test",
	recipient: "box@example.com",
	cc: null,
	bcc: null,
	body: "",
	unparsed: null,
	...over,
});

describe("folding (decision 4)", () => {
	it("makes the Turkish İ, I, ı and i one letter, without regard to a locale", () => {
		expect(fold("İ I ı i")).toBe("i i i i");
		expect(fold("İSTANBUL")).toBe("istanbul");
		expect(fold("ılık ILIK Ilık")).toBe("ilik ilik ilik");
		// No dot is left over from the capital İ: its lower case is not "i̇".
		expect(fold("İ")).toHaveLength(1);
	});

	it("drops the marks of letters, so ş and s, ç and c, ğ and g, ö and o, ü and u are one", () => {
		expect(fold("ŞşÇçĞğÖöÜü")).toBe("ssccggoouu");
		expect(fold("Ödeme şubesi")).toBe("odeme subesi");
		expect(fold("café naïve Ångström")).toBe("cafe naive angstrom");
	});

	it("takes compatibility forms apart, so a ligature or a wide letter is the letters it stands for", () => {
		expect(fold("ﬁle")).toBe("file");
		expect(fold("ＡＢＣ")).toBe("abc");
	});

	it("leaves what is not a letter as it is", () => {
		expect(fold('a"b *^ {x}:y')).toBe('a"b *^ {x}:y');
	});
});

describe("what the index holds of a message (decision 2)", () => {
	it("is the subject, the stored addresses and the text, each folded", () => {
		const text = searchTextOf(
			row({
				subject: "Faturanız hazır",
				sender: "Billing@Shop.test",
				recipient: "box@example.com",
				cc: "Çağrı@example.com",
				bcc: "hidden@example.com",
				body: "<p>İSTANBUL &amp; Ödeme</p><script>secret()</script>",
			}),
		);
		expect(text).toEqual({
			subject: "faturaniz hazir",
			sender: "billing@shop.test",
			recipients: "box@example.com cagri@example.com hidden@example.com",
			text: "istanbul & odeme",
		});
	});

	it("reads a body without markup as the text it is", () => {
		expect(searchTextOf(row({ body: "a < b, and 3 > 2" })).text).toBe("a < b, and 3 > 2");
	});

	it("counts the first 200,000 characters of the text and nothing after them", () => {
		const head = "a ".repeat(MAX_INDEXED_TEXT / 2);
		const text = searchTextOf(row({ body: `${head}afterwards` })).text;
		expect(MAX_INDEXED_TEXT).toBe(200_000);
		expect(text).toHaveLength(MAX_INDEXED_TEXT);
		expect(text).not.toContain("afterwards");
	});

	it("never leaves half a character where the text is cut", () => {
		const body = `${"a".repeat(MAX_INDEXED_TEXT - 1)}😀`;
		const text = searchTextOf(row({ body })).text;
		expect(text).toBe("a".repeat(MAX_INDEXED_TEXT - 1));
	});

	it("cuts the subject, the sender and the recipients before and after folding", () => {
		// One character that folding makes eighteen letters.
		const expanding = "\uFDFA".repeat(MAX_INDEXED_FIELD * 2);
		expect(fold("\uFDFA").length).toBeGreaterThan(10);
		const text = searchTextOf(
			row({ subject: expanding, recipient: expanding, cc: expanding, sender: expanding }),
		);
		expect(MAX_INDEXED_FIELD).toBe(10_000);
		expect(text.subject.length).toBeLessThanOrEqual(MAX_INDEXED_FIELD);
		expect(text.recipients.length).toBeLessThanOrEqual(MAX_INDEXED_FIELD);
		expect(text.sender.length).toBeLessThanOrEqual(MAX_INDEXED_FIELD);
		expect(text.subject.length).toBeGreaterThan(0);
		// The body's text is held to its own bound after folding too.
		expect(searchTextOf(row({ body: "\uFDFA".repeat(MAX_INDEXED_TEXT) })).text.length).toBe(
			MAX_INDEXED_TEXT,
		);
		expect(indexedSender("Ada@Sender.Test")).toBe("ada@sender.test");
		expect(indexedSender(null)).toBe("");
	});

	it("folds no more of a column than its bound, however much it is given", () => {
		const folding: number[] = [];
		const normalize = String.prototype.normalize;
		const spy = vi.spyOn(String.prototype, "normalize").mockImplementation(function (
			this: string,
			form?: string,
		) {
			folding.push(this.length);
			return normalize.call(this, form);
		});
		try {
			searchTextOf(
				row({
					subject: "ﷺ".repeat(1_000_000),
					sender: "s".repeat(1_000_000),
					recipient: "r".repeat(1_000_000),
					body: "b ".repeat(1_000_000),
				}),
			);
		} finally {
			spy.mockRestore();
		}
		// The subject, the sender and the recipients a field's bound each, the text its own.
		expect(folding.filter((length) => length > MAX_INDEXED_FIELD)).toEqual([MAX_INDEXED_TEXT]);
	});

	it("finds a message that could not be read by its envelope sender only", () => {
		expect(
			searchTextOf(
				row({ unparsed: "parser", subject: "x", body: "words", sender: "Bounce@Sender.test" }),
			),
		).toEqual({ subject: "", sender: "bounce@sender.test", recipients: "", text: "" });
	});
});
