// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What the search box offers (ADR-0026, decision 8), as far as pure code decides it: which
 * operators are offered for what is typed, that they are the parser's own (every operator
 * offered is one the parser reads, and every one it reads is offered), the values of `in:`,
 * `is:` and `has:` and the labels for `label:`, when known addresses are asked for, the order
 * of the offers, and what choosing one puts in the box.
 */
import { Folders, KNOWN_LIMITS } from "@podbay/mail/shared";
import { afterEach, describe, expect, it } from "vitest";
import { setLanguage } from "../../apps/podbay/app/i18n/index.ts";
import type { PastSearch } from "../../modules/mail/app/lib/past-searches.ts";
import { parseSearchQuery, SEARCH_OPERATORS } from "../../modules/mail/app/lib/search-parser.ts";
import {
	addressAsked,
	addressOffers,
	asksForAddresses,
	chosen,
	type Offer,
	OPERATOR_WORDS,
	offersFor,
	operatorOffers,
	PAST_OFFERED,
	pastOffers,
	wordBeingTyped,
} from "../../modules/mail/app/lib/search-suggestions.ts";

afterEach(() => setLanguage("en"));

const texts = (offers: readonly Offer[]) => offers.map((offer) => offer.text);
const names = SEARCH_OPERATORS.map((one) => one.name);
const past = (...qs: string[]): PastSearch[] => qs.map((q, n) => ({ q, at: 1000 - n }));
const LETTERS = "abcdefghijklmnopqrstuvwxyz".split("");

describe("the operators are the parser's own", () => {
	it("offers by name exactly the operators the parser reads, and each one is read by it", () => {
		const offered = new Set(LETTERS.flatMap((letter) => texts(operatorOffers(letter, []))));
		expect([...offered].sort()).toEqual(names.map((name) => `${name}:`).sort());
		for (const name of names) {
			// The parser takes the operator out of the free text and keeps what it says.
			const parsed = parseSearchQuery(`${name}:2026-01-31 words`);
			expect(parsed.query, name).toBe("words");
		}
	});

	it("offers nothing the parser does not read, and the parser leaves such a word as text", () => {
		for (const word of ["cc", "bcc:", "date:", "size:", "o"]) {
			expect(texts(operatorOffers(word, ["cc"])), word).toEqual([]);
		}
		expect(parseSearchQuery("cc:ada@example.com").query).toBe("cc:ada@example.com");
	});

	it("has a few words for every operator of the list, and none for another", () => {
		expect(Object.keys(OPERATOR_WORDS).sort()).toEqual([...names].sort());
		for (const offer of operatorOffers("f", [])) expect(offer.about).toBe("Who sent it");
	});

	it("offers each value of is: and has: that the parser reads, and each changes the search", () => {
		const isValues = texts(operatorOffers("is:", []));
		expect(isValues).toEqual(["is:unread", "is:read", "is:starred", "is:unstarred", "is:muted"]);
		expect(texts(operatorOffers("has:", []))).toEqual(["has:attachment"]);
		for (const value of [...isValues, "has:attachment"]) {
			expect(parseSearchQuery(value), value).not.toEqual({ query: "" });
		}
		// A value the parser has no meaning for changes nothing, and is not offered.
		expect(parseSearchQuery("is:important")).toEqual({ query: "" });
		expect(texts(operatorOffers("is:imp", []))).toEqual([]);
	});

	it("offers the places for in:, each kept by the parser as the place to look", () => {
		const places = texts(operatorOffers("in:", []));
		expect(places).toEqual(Object.values(Folders).map((place) => `in:${place}`));
		for (const value of places) {
			expect(parseSearchQuery(value).folder).toBe(value.slice(3));
		}
	});
});

describe("which operators are offered for what is typed", () => {
	it("offers the operators whose name begins with the word being typed, whatever its case", () => {
		expect(texts(operatorOffers("i", []))).toEqual(["in:", "is:"]);
		expect(texts(operatorOffers("Fr", []))).toEqual(["from:"]);
		expect(texts(operatorOffers("b", []))).toEqual(["before:"]);
		expect(texts(operatorOffers("", []))).toEqual([]);
	});

	it("offers the values that begin with what follows the colon", () => {
		expect(texts(operatorOffers("is:un", []))).toEqual(["is:unread", "is:unstarred"]);
		expect(texts(operatorOffers("IS:Mu", []))).toEqual(["is:muted"]);
		expect(texts(operatorOffers("in:s", []))).toEqual([
			"in:sent",
			"in:scheduled",
			"in:snoozed",
			"in:spam",
		]);
	});

	it("says what each place and value is", () => {
		const [inbox] = operatorOffers("in:inb", []);
		expect(inbox?.about).toBe("Inbox");
		const [unread] = operatorOffers("is:unr", []);
		expect(unread?.about).toBe("Unread");
		setLanguage("tr");
		expect(operatorOffers("is:unr", [])[0]?.about).toBe("Okunmamış");
		expect(operatorOffers("in:inb", [])[0]?.about).toBe("Gelen Kutusu");
	});

	it("offers the mailbox's labels for label:, quoted when a name has a space", () => {
		const labels = ["Clients", "Clients/Acme Ltd", "Travel"];
		expect(texts(operatorOffers("label:", labels))).toEqual([
			"label:Clients",
			'label:"Clients/Acme Ltd"',
			"label:Travel",
		]);
		expect(texts(operatorOffers("label:cl", labels))).toEqual([
			"label:Clients",
			'label:"Clients/Acme Ltd"',
		]);
		expect(texts(operatorOffers('label:"clients/', labels))).toEqual(['label:"Clients/Acme Ltd"']);
		expect(parseSearchQuery('label:"Clients/Acme Ltd"').label).toBe("Clients/Acme Ltd");
	});

	it("offers no dates, and nothing for the value of from:, to: or subject:", () => {
		for (const word of ["before:", "before:2026", "after:2", "from:", "to:a", "subject:x"]) {
			expect(operatorOffers(word, []), word).toEqual([]);
		}
	});
});

describe("when known addresses are asked for", () => {
	it("asks only for a member who may write from the mailbox: never for a reader", () => {
		expect(asksForAddresses("owner")).toBe(true);
		expect(asksForAddresses("sender")).toBe(true);
		expect(asksForAddresses("reader")).toBe(false);
		// Before the mailbox says who one is, nothing is asked either.
		expect(asksForAddresses(undefined)).toBe(false);
	});

	it("asks while the word is from: or to: with 1 to 64 characters after it", () => {
		expect(addressAsked("from:a")).toEqual({ operator: "from", typed: "a" });
		expect(addressAsked("To:Ada@")).toEqual({ operator: "to", typed: "Ada@" });
		expect(addressAsked(`from:${"a".repeat(KNOWN_LIMITS.typed)}`)?.typed).toHaveLength(64);
	});

	it("does not ask for nothing, for too much, or for another operator", () => {
		for (const word of [
			"from:",
			"to:",
			`from:${"a".repeat(KNOWN_LIMITS.typed + 1)}`,
			"subject:ada",
			"label:ada",
			"ada",
			"xfrom:ada",
		]) {
			expect(addressAsked(word), word).toBeNull();
		}
	});

	it("offers at most eight addresses, as the operator that asked", () => {
		const many = Array.from({ length: 12 }, (_, n) => `person${n}@example.com`);
		const offers = addressOffers("to", many);
		expect(offers).toHaveLength(8);
		expect(offers[0]).toEqual({ kind: "address", text: "to:person0@example.com", about: null });
	});
});

describe("the order of the offers", () => {
	it("offers up to five past searches, and nothing else, while the box is empty", () => {
		const many = past("a", "b", "c", "d", "e", "f", "g");
		expect(PAST_OFFERED).toBe(5);
		expect(texts(offersFor("", many, ["Clients"], ["ada@example.com"]))).toEqual([
			"a",
			"b",
			"c",
			"d",
			"e",
		]);
		expect(offersFor("  ", [], [], [])).toEqual([]);
	});

	it("offers past searches that contain what is typed, then operators, then addresses", () => {
		const kept = past("from:ada@example.com plan", "FROM:grace@example.com", "subject:from");
		const offers = offersFor("from:a", kept, [], ["ada@example.com", "alan@example.com"]);
		expect(offers.map((offer) => [offer.kind, offer.text])).toEqual([
			["past", "from:ada@example.com plan"],
			["address", "from:ada@example.com"],
			["address", "from:alan@example.com"],
		]);
		expect(texts(offersFor("fr", kept, [], []))).toEqual([
			"from:ada@example.com plan",
			"FROM:grace@example.com",
			"subject:from",
			"from:",
		]);
	});

	it("offers at most five past searches while one types", () => {
		const many = past("plan 1", "plan 2", "plan 3", "plan 4", "plan 5", "plan 6");
		expect(pastOffers(many, "PLAN")).toHaveLength(5);
		expect(pastOffers(many, "nothing like it")).toEqual([]);
	});

	it("offers only what is about the last word: the words before it are left alone", () => {
		expect(texts(offersFor("invoice i", [], [], []))).toEqual(["in:", "is:"]);
		expect(offersFor("invoice ", [], [], [])).toEqual([]);
	});
});

describe("what choosing an offer puts in the box", () => {
	const offer = (kind: Offer["kind"], text: string): Offer => ({ kind, text, about: null });

	it("finds the word being typed after the last space", () => {
		expect(wordBeingTyped("plan fr")).toEqual({ before: "plan ", word: "fr" });
		expect(wordBeingTyped("fr")).toEqual({ before: "", word: "fr" });
		expect(wordBeingTyped("plan ")).toEqual({ before: "plan ", word: "" });
	});

	it("puts a past search in place of the whole text", () => {
		expect(chosen("pla", offer("past", "plan has:attachment"))).toBe("plan has:attachment");
	});

	it("puts an operator in place of the word being typed, and waits for its value", () => {
		expect(chosen("plan fr", offer("operator", "from:"))).toBe("plan from:");
	});

	it("puts a whole operator and value in place of the word, with a space for the next one", () => {
		expect(chosen("plan is:un", offer("operator", "is:unread"))).toBe("plan is:unread ");
		expect(chosen("from:ad", offer("address", "from:ada@example.com"))).toBe(
			"from:ada@example.com ",
		);
	});
});
