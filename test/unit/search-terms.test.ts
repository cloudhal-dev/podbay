// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * ADR-0031, decisions 6 to 8: the free text of a search read into terms, and every term written
 * into the full-text module's query as a quoted string, so what a person types is never its
 * syntax (`modules/mail/worker/lib/search-terms.ts`).
 *
 * The queries are also run against the module itself, in Node's SQLite, on the table the
 * mailbox's migration makes: none of them is refused, whatever was typed. The Workers runtime
 * tests run the same through the search route (`test/workerd/search-index.test.ts`).
 */
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { searchTextOf } from "../../modules/mail/shared/search-text.ts";
import { mailboxMigrations } from "../../modules/mail/worker/durableObject/migrations.ts";
import {
	MAX_TERM,
	MAX_TERMS,
	matchOf,
	operatorMatch,
	quoted,
	termsOf,
} from "../../modules/mail/worker/lib/search-terms.ts";

/** The words a person could type that the module would read as its own syntax. */
const HOSTILE = [
	'"',
	'""',
	'a"b',
	"*",
	"^x",
	"NEAR(a b)",
	"subject:x",
	"{subject}:x",
	"AND",
	"OR",
	"NOT x",
	"-",
	"x AND",
	"(a OR b)",
	"a + b",
	"col : x",
	`${"x".repeat(10_000)}`,
	"a\u0000b",
	"\u0000",
	Array.from({ length: 17 }, (_v, n) => `w${n}`).join(" "),
];

describe("the free text, read into terms (decision 6)", () => {
	it("reads words, phrases in double quotes, and either after a minus as excluded", () => {
		expect(termsOf('fatura "son ödeme" -reklam -"bülten haftası"')).toEqual([
			{ text: "fatura", plain: "fatura", phrase: false, excluded: false },
			{ text: "son odeme", plain: "son ödeme", phrase: true, excluded: false },
			{ text: "reklam", plain: "reklam", phrase: false, excluded: true },
			{ text: "bulten haftasi", plain: "bülten haftası", phrase: true, excluded: true },
		]);
	});

	it("folds each term as the index is folded", () => {
		expect(termsOf("İSTANBUL Ilık").map((term) => term.text)).toEqual(["istanbul", "ilik"]);
	});

	it("takes control characters out of what is typed, a NUL among them", () => {
		expect(termsOf("fat\u0000ura \u0007 a\u0000b").map((term) => [term.text, term.plain])).toEqual([
			["fatura", "fatura"],
			["ab", "ab"],
		]);
		expect(operatorMatch("from", "billing\u0000@shop\u001b")).toBe('sender : "billing@shop"*');
		expect(operatorMatch("subject", "\u0000\u0001")).toBeNull();
	});

	it("drops a term with no letter and no number, and a phrase never closed runs to the end", () => {
		expect(termsOf('- * "" " ^ ...')).toEqual([]);
		expect(termsOf('"open phrase').map((term) => [term.text, term.phrase])).toEqual([
			["open phrase", true],
		]);
	});

	it(`keeps at most ${MAX_TERMS} terms, each cut to ${MAX_TERM} characters`, () => {
		const many = termsOf(Array.from({ length: 17 }, (_v, n) => `w${n}`).join(" "));
		expect(many).toHaveLength(MAX_TERMS);
		expect(many.at(-1)?.text).toBe("w15");
		expect(termsOf("x".repeat(10_000))[0]?.text).toHaveLength(MAX_TERM);
	});
});

describe("what a person types never becomes the module's syntax (decision 7)", () => {
	it("writes a word as a quoted prefix and a phrase as a quoted string, a quote inside doubled", () => {
		expect(matchOf({ text: "fatura", phrase: false })).toBe('"fatura"*');
		expect(matchOf({ text: "son odeme", phrase: true })).toBe('"son odeme"');
		expect(matchOf({ text: 'a"b', phrase: false })).toBe('"a""b"*');
		expect(quoted('"')).toBe('""""');
	});

	it("makes the module's keywords and signs words like any other", () => {
		expect(termsOf("AND OR NOT NEAR(a b) {subject}:x ^x").map(matchOf)).toEqual([
			'"and"*',
			'"or"*',
			'"not"*',
			'"near(a"*',
			'"b)"*',
			'"{subject}:x"*',
			'"^x"*',
		]);
	});

	it("holds from:, to: and subject: to their own column, the value a phrase whose last word is a prefix", () => {
		expect(operatorMatch("from", "Ada@Sender")).toBe('sender : "ada@sender"*');
		expect(operatorMatch("to", "çağrı")).toBe('recipients : "cagri"*');
		expect(operatorMatch("subject", 'say "hi"')).toBe('subject : "say ""hi"""*');
		expect(operatorMatch("from", "@")).toBeNull();
	});
});

describe("the queries, run against the full-text module (Node's SQLite)", () => {
	const db = new DatabaseSync(":memory:");
	// The migration's trigger is on the messages' table: a table of that name is enough here.
	db.exec("CREATE TABLE emails (id TEXT PRIMARY KEY)");
	db.exec(mailboxMigrations.find((one) => one.name === "24_search")?.sql ?? "");
	const index = (n: number, row: Parameters<typeof searchTextOf>[0]) => {
		const text = searchTextOf(row);
		db.prepare(
			"INSERT INTO search (rowid, subject, sender, recipients, text) VALUES (?, ?, ?, ?, ?)",
		).run(n, text.subject, text.sender, text.recipients, text.text);
	};
	const base = { recipient: "box@example.com", cc: null, bcc: null, unparsed: null };
	index(1, {
		...base,
		subject: "Faturanız hazır",
		sender: "billing@shop.test",
		body: "İSTANBUL şubesi",
	});
	index(2, {
		...base,
		subject: "Invoice",
		sender: "ada@sender.test",
		body: 'say "hi" AND NEAR(a b) {subject}:x',
	});
	const find = (free: string) => {
		const terms = termsOf(free).filter((term) => !term.excluded);
		if (terms.length === 0) return [];
		return db
			.prepare("SELECT rowid FROM search WHERE search MATCH ? ORDER BY rowid")
			.all(terms.map(matchOf).join(" AND "))
			.map((row) => Number(row.rowid));
	};

	it("refuses none of the queries a person could type", () => {
		for (const typed of HOSTILE) expect(() => find(typed), typed).not.toThrow();
	});

	it("finds words by their start, in any case and with or without Turkish letters", () => {
		expect(find("fatura")).toEqual([1]);
		expect(find("istanbul")).toEqual([1]);
		expect(find("İstanbul")).toEqual([1]);
		expect(find("sube")).toEqual([1]);
		// A piece inside a word is not found any more (Q1).
		expect(find("voice")).toEqual([]);
		expect(find("invoice")).toEqual([2]);
	});

	it("finds a message by a term with a quote in it", () => {
		expect(find('"hi"')).toEqual([2]);
		expect(find('say "hi"')).toEqual([2]);
	});
});
