/**
 * What a person's name may be (`packages/contract/person-name.ts`): the rule the Worker decides by
 * and the app says beforehand, and that every route that writes a name holds it to the rule.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PersonNameSchema } from "../../packages/auth/person.ts";
import { MAX_PERSON_NAME, personName } from "../../packages/contract/person-name.ts";

describe("a person's name", () => {
	it("is kept as it is written, without the spaces around it", () => {
		expect(personName("  Ada Lovelace ")).toBe("Ada Lovelace");
		for (const name of [
			"Ö",
			"Şükrü İğdır",
			"Jean-Luc d'Arc, Jr.",
			"山田 太郎",
			"محمد",
			// Written with a joiner, which is not drawn and belongs to the word.
			"علی\u200cرضا",
			"Ada 🌸",
			"葛\u{e0100}城",
			"4th desk",
		]) {
			expect(personName(name), name).toBe(name);
		}
	});

	it("has at most 120 characters, counted as a person counts them", () => {
		expect(MAX_PERSON_NAME).toBe(120);
		expect(personName("a".repeat(120))).toBe("a".repeat(120));
		expect(personName("a".repeat(121))).toBeNull();
		expect(personName("𝒜".repeat(120))).toBe("𝒜".repeat(120));
		expect(personName("𝒜".repeat(121))).toBeNull();
		expect(PersonNameSchema.safeParse("a".repeat(100_000)).success).toBe(false);
	});

	it("is not empty, and does not look empty", () => {
		for (const name of ["", "   ", "\u00a0", "\u200d", "\u3164", "\u2800", "...", "\ufe0f"]) {
			expect(personName(name), JSON.stringify(name)).toBeNull();
		}
	});

	it("holds nothing that bends or breaks the line it stands in", () => {
		const refused: [string, string][] = [
			["a line feed", "\n"],
			["a carriage return", "\r"],
			["a tab", "\t"],
			["a null", "\0"],
			["DEL", "\u007f"],
			["a C1 control", "\u0085"],
			["a line separator", "\u2028"],
			["a paragraph separator", "\u2029"],
			["a right-to-left override", "\u202e"],
			["a left-to-right embedding", "\u202a"],
			["an isolate", "\u2066"],
			["a direction mark", "\u200f"],
			["the Arabic letter mark", "\u061c"],
			["a zero-width space", "\u200b"],
			["a soft hyphen", "\u00ad"],
			["a tag character", "\u{e0041}"],
			["a lone surrogate", "\ud800"],
			["a private character", "\ue000"],
			["a Hangul filler", "\u3164"],
			["a halfwidth Hangul filler", "\uffa0"],
			["a filler of an initial", "\u115f"],
			["a filler of a vowel", "\u1160"],
			["a grapheme joiner", "\u034f"],
		];
		for (const [what, character] of refused) {
			expect(personName(`Ada${character}Lovelace`), what).toBeNull();
		}
	});
});

describe("the routes that write a name", () => {
	it("hold it to the one rule", () => {
		for (const file of ["account", "people"]) {
			const source = readFileSync(`apps/podbay/workers/routes/${file}.ts`, "utf8");
			// Every schema's `name` of a person; a mailbox's name is mail's and is not written here.
			const names = [...source.matchAll(/\bname: (z\.|PersonNameSchema)/g)].map((m) => m[1]);
			expect(names.length, file).toBeGreaterThan(0);
			expect(new Set(names), file).toEqual(new Set(["PersonNameSchema"]));
		}
	});
});
