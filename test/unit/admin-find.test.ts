/**
 * Finding and ordering rows in the administration area's lists and its quick search (#127).
 */

import { describe, expect, it } from "vitest";
import { finds, fold, ordered } from "~/admin/find";

describe("finding a row", () => {
	it("takes every word, in any order, in any case", () => {
		expect(finds("hopper GRACE", "Grace Hopper grace@example.com")).toBe(true);
		expect(finds("grace lovelace", "Grace Hopper grace@example.com")).toBe(false);
	});

	it("finds everything when nothing, or only a space, is typed", () => {
		expect(finds("", "anything")).toBe(true);
		expect(finds("  ", "anything")).toBe(true);
	});

	it("does not mind the marks of letters, the Turkish ones among them", () => {
		expect(fold("Şube İSTANBUL Işık")).toBe("sube istanbul isik");
		expect(finds("sube", "Şubesi")).toBe(true);
		expect(finds("ışık", "ISIK")).toBe(true);
	});

	it("reads what is typed as text, never as a pattern", () => {
		expect(finds(".*", "Grace")).toBe(false);
		expect(finds("a.b", "a.b@example.com")).toBe(true);
	});
});

describe("ordering rows", () => {
	const rows = [
		{ name: "çelik", n: 10 },
		{ name: "Ada", n: 9 },
		{ name: "deniz", n: 10 },
	];

	it("orders words as their language does, and numbers as numbers", () => {
		expect(ordered(rows, (row) => row.name, false, "tr").map((row) => row.name)).toEqual([
			"Ada",
			"çelik",
			"deniz",
		]);
		expect(ordered(rows, (row) => row.n, false).map((row) => row.n)).toEqual([9, 10, 10]);
	});

	it("turns the order round, keeps equal rows as they were, and leaves the list alone", () => {
		expect(ordered(rows, (row) => row.n, true).map((row) => row.name)).toEqual([
			"çelik",
			"deniz",
			"Ada",
		]);
		expect(rows[0]?.name).toBe("çelik");
	});
});
