// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a recipient's name travels beside the address and never decides where a message goes
 * (ADR-0024; boundaries B6 and B5).
 *
 * - which names are taken (decision 5): no control character, no mark that changes how a line
 *   reads, none of `@ < > " \ , ;`, 1 to 120 characters once trimmed;
 * - a map names recipients only, at most 50 of them, or is refused whole (decision 4);
 * - what leaves: each name beside its own address, an address without one as the plain string,
 *   and the recipients exactly the addresses of To, Cc and Bcc (decisions 3 and 6);
 * - the app reads "Name <address>" as a chip and never makes the name part of the address;
 * - the assistant's draft tools take no name (decision 11).
 */
import { log } from "@podbay/platform/log";
import { generateText, stepCountIs } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { chipOf, typeNamed } from "../../modules/mail/app/lib/address-suggestions.ts";
import { markOriginal } from "../../modules/mail/app/lib/original-text.ts";
import { Folders } from "../../modules/mail/shared/folders.ts";
import {
	changesHowTextReads,
	checkedNames,
	nameOf,
	namesFor,
	RECIPIENT_NAME_LIMITS,
	recipientName,
	storedNames,
} from "../../modules/mail/shared/recipient-names.ts";
import { MAX_RECIPIENTS } from "../../modules/mail/shared/sending-limits.ts";
import { createAgentTools } from "../../modules/mail/worker/agent/tools.ts";
import { fits, fromStored } from "../../modules/mail/worker/lib/outgoing-message.ts";
import { asks, MAILBOX, says, world } from "../helpers/fake-ai.ts";

/** Names that could hold, or look like, another address or a header, or read otherwise. */
const HOSTILE = [
	"Jane <other@example.test>",
	"<other@example.test>",
	"Jane\r\nBcc: other@example.test",
	"Jane\nBcc: other@example.test",
	"Jane\rBcc: other@example.test",
	"other@example.test",
	"Jane‮etxt.exe",
	"Jane​Doe",
	"Jane⁦Doe⁩",
	"Jane Doe",
	"Jane­Doe",
	"﻿Jane",
	"Doe, Jane",
	"Doe; Jane",
	'Jane "J" Doe',
	"Jane \\ Doe",
	"Jane\tDoe",
	"Jane\u0000Doe",
	"Jane\u0085Doe",
	"Jane\n",
];

describe("which names are taken", () => {
	it("is a name of 1 to 120 characters, with its spaces trimmed", () => {
		expect(recipientName("Jane Doe")).toBe("Jane Doe");
		expect(recipientName("  Zoë Ünal-Öztürk  ")).toBe("Zoë Ünal-Öztürk");
		expect(recipientName("O'Brien (sales)")).toBe("O'Brien (sales)");
		expect(recipientName("😀".repeat(RECIPIENT_NAME_LIMITS.name))).toBe(
			"😀".repeat(RECIPIENT_NAME_LIMITS.name),
		);
		expect(recipientName("a".repeat(RECIPIENT_NAME_LIMITS.name + 1))).toBeNull();
		expect(recipientName("")).toBeNull();
		expect(recipientName("   ")).toBeNull();
	});

	it("refuses one that holds or looks like an address, breaks a line, or reads otherwise", () => {
		for (const name of HOSTILE) expect(recipientName(name), JSON.stringify(name)).toBeNull();
	});

	it("refuses what only looks like a refused character, in its NFKC form", () => {
		for (const name of [
			"ceo＠example.com",
			"ceo﹫example.com",
			"Jane ＜other＞",
			"Jane ﹤other﹥",
			"‹Jane›",
			"Jane＂Doe",
			"Jane＼Doe",
			"Doe，Jane",
			"Doe；Jane",
			"Jane：Doe",
		]) {
			expect(recipientName(name), name).toBeNull();
		}
	});

	it("refuses a character that is not shown: format characters and default ignorables", () => {
		for (const code of [
			0x00ad, 0x034f, 0x061c, 0x115f, 0x1160, 0x17b4, 0x180e, 0x200b, 0x2060, 0x2064, 0x3164,
			0xfe00, 0xfe0f, 0xfeff, 0xffa0, 0xfff9, 0xfffa, 0xfffb, 0x1d173, 0xe0001, 0xe0041, 0xe0100,
		]) {
			const name = `Jane${String.fromCodePoint(code)}Doe`;
			expect(recipientName(name), `U+${code.toString(16)}`).toBeNull();
			expect(recipientName(String.fromCodePoint(code)), `U+${code.toString(16)} alone`).toBeNull();
		}
	});

	it("refuses every space but U+0020, a name of nothing else among them", () => {
		for (const space of [" ", " ", " ", " ", " ", " ", "　"]) {
			expect(recipientName(`Jane${space}Doe`), JSON.stringify(space)).toBeNull();
			expect(recipientName(space.repeat(3)), JSON.stringify(space)).toBeNull();
		}
		expect(recipientName("Jane Doe")).toBe("Jane Doe");
	});

	it("refuses an encoded word and a colon, which wait with the comma for the ledger", () => {
		for (const name of ["=?utf-8?q?a=40b.test?=", "Jane =? Doe", "Jane ＝？ Doe", "Jane: Doe"]) {
			expect(recipientName(name), name).toBeNull();
		}
		expect(recipientName("Jane = Doe?")).toBe("Jane = Doe?");
	});

	it("takes names of every script, with the marks that belong to them", () => {
		for (const name of [
			"Zoë Ünal",
			"李小龙",
			"김민지",
			"محمد علي",
			"Ελένη",
			"Nguyễn Văn An",
			"😀 Team",
		]) {
			expect(recipientName(name), name).toBe(name);
		}
	});

	it("reads no more of a name than a name can be, before refusing it", () => {
		expect(recipientName(`${" ".repeat(RECIPIENT_NAME_LIMITS.given - 4)}Jane`)).toBe("Jane");
		expect(recipientName(`${" ".repeat(RECIPIENT_NAME_LIMITS.given)}Jane`)).toBeNull();
	});

	it("refuses every character the original's view marks, so the two sets cannot drift", () => {
		for (let code = 0; code <= 0x2fff; code += 1) {
			const character = String.fromCodePoint(code);
			const marked = markOriginal(`a${character}b`).some((piece) => "mark" in piece);
			if (marked) expect(recipientName(`a${character}b`), `U+${code.toString(16)}`).toBeNull();
			if (changesHowTextReads(code)) expect(marked, `U+${code.toString(16)}`).toBe(true);
		}
	});
});

describe("a map of names", () => {
	const recipients = ["jane@example.test", ["copy@example.test"], "hidden@example.test"];

	it("is kept, trimmed, when every address in it is a recipient", () => {
		expect(
			checkedNames({ "jane@example.test": " Jane ", "hidden@example.test": "H" }, recipients),
		).toEqual({ names: { "jane@example.test": "Jane", "hidden@example.test": "H" } });
		expect(checkedNames(undefined, recipients)).toEqual({ names: null });
		expect(checkedNames({}, recipients)).toEqual({ names: null });
	});

	it("is refused whole when it names someone who is not a recipient", () => {
		expect(
			checkedNames({ "jane@example.test": "Jane", "other@example.test": "Other" }, recipients),
		).toEqual({ refused: "map" });
		// An address as a key is compared in lower case: the map names addresses in lower case.
		expect(checkedNames({ "Jane@Example.test": "Jane" }, recipients)).toEqual({ refused: "map" });
		expect(checkedNames(JSON.parse('{"__proto__": "x"}'), recipients)).toEqual({
			refused: "map",
		});
		expect(checkedNames(["jane@example.test"], recipients)).toEqual({ refused: "map" });
		expect(checkedNames({ "jane@example.test": 1 }, recipients)).toEqual({ refused: "map" });
	});

	it("is refused whole with more than 50 entries, recipients or not", () => {
		const many = Array.from({ length: MAX_RECIPIENTS + 1 }, (_, i) => `r${i}@example.test`);
		const names = Object.fromEntries(many.map((address) => [address, "R"]));
		expect(checkedNames(names, [many])).toEqual({ refused: "map" });
		const fifty = Object.fromEntries(many.slice(0, 50).map((address) => [address, "R"]));
		expect(checkedNames(fifty, [many])).toMatchObject({ names: fifty });
	});

	it("is refused for its name when a name is not taken, and nothing of it is kept", () => {
		for (const name of HOSTILE) {
			expect(checkedNames({ "jane@example.test": name }, recipients), name).toEqual({
				refused: "name",
			});
		}
	});

	it("names nobody by a key that every object has", () => {
		for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
			expect(nameOf({}, key), key).toBeUndefined();
			expect(nameOf(storedNames("{}", [key]), key), key).toBeUndefined();
		}
		// A map that names such a key as an address of its own is read as its own key.
		const own = storedNames(JSON.stringify({ constructor: "Built" }), ["constructor"]);
		expect(nameOf(own, "constructor")).toBe("Built");
		expect(Object.getPrototypeOf(storedNames('{"__proto__": "x"}', ["__proto__"]))).toBe(
			Object.prototype,
		);
	});

	it("as a row keeps it, gives only the names of recipients that are taken", () => {
		const stored = JSON.stringify({
			"jane@example.test": "Jane",
			"gone@example.test": "Gone",
			"copy@example.test": "Bad <x@y.test>",
		});
		expect(storedNames(stored, recipients)).toEqual({ "jane@example.test": "Jane" });
		expect(storedNames("not json", recipients)).toEqual({});
		expect(storedNames("[1]", recipients)).toEqual({});
		expect(storedNames(null, recipients)).toEqual({});
		expect(namesFor({ "jane@example.test": "Jane" }, ["copy@example.test"])).toEqual({});
	});
});

describe("what the service is given for a message with names", () => {
	const stored = (names: Record<string, unknown> | string | null) => ({
		subject: "Hello",
		sender: "desk@example.com",
		recipient: "jane@example.test, two@example.test",
		cc: "copy@example.test",
		bcc: "hidden@example.test",
		recipient_names: typeof names === "string" || names === null ? names : JSON.stringify(names),
		body: "<p>Hi</p>",
		in_reply_to: null,
		email_references: null,
		raw_headers: null,
	});

	it("is each name beside its own address, and every other address as the plain string", () => {
		const message = fromStored(
			stored({ "jane@example.test": "Jane Doe", "hidden@example.test": "Hidden One" }),
		);
		expect(message.to).toEqual([
			{ email: "jane@example.test", name: "Jane Doe" },
			"two@example.test",
		]);
		expect(message.cc).toEqual(["copy@example.test"]);
		expect(message.bcc).toEqual([{ email: "hidden@example.test", name: "Hidden One" }]);
	});

	it("gives no name to a recipient written as a key every object has", () => {
		const message = fromStored({
			...stored(null),
			recipient: "constructor, __proto__, toString",
			cc: null,
			bcc: null,
		});
		expect(message.to).toEqual(["constructor", "__proto__", "toString"]);
	});

	it("never gives an address object without a name, or with an empty one", () => {
		for (const names of [null, {}, { "jane@example.test": "" }, { "jane@example.test": "  " }]) {
			const message = fromStored(stored(names));
			for (const one of [...message.to, ...(message.cc ?? []), ...(message.bcc ?? [])]) {
				expect(typeof one, JSON.stringify(names)).toBe("string");
			}
		}
	});

	it("goes to exactly the addresses of To, Cc and Bcc, whatever the row's names say", () => {
		const message = fromStored(
			stored({
				"other@example.test": "Other",
				"jane@example.test": "Jane <other@example.test>",
				"two@example.test": "Two\r\nBcc: other@example.test",
			}),
		);
		const addresses = [message.to, message.cc ?? [], message.bcc ?? []].flat();
		expect(addresses).toEqual([
			"jane@example.test",
			"two@example.test",
			"copy@example.test",
			"hidden@example.test",
		]);
		expect(JSON.stringify(message)).not.toContain("other@example.test");
	});

	it("is counted by its addresses: a name does not add a recipient", () => {
		const many = Array.from({ length: MAX_RECIPIENTS }, (_, i) => `r${i}@example.test`);
		const named = Object.fromEntries(many.map((address) => [address, `Name ${address.length}`]));
		const message = fromStored({
			...stored(named),
			recipient: many.join(", "),
			cc: null,
			bcc: null,
		});
		expect(message.to.every((one) => typeof one !== "string")).toBe(true);
		expect(fits(message, [])).toBe(true);
		expect(fits({ ...message, cc: ["one-more@example.test"] }, [])).toBe(false);
	});
});

describe("a chip as the person types it", () => {
	it('reads "Name <address>" as the address with its name beside it', () => {
		expect(chipOf("Jane Doe <jane@example.test>")).toEqual({
			address: "jane@example.test",
			name: "Jane Doe",
			leftOut: false,
		});
		expect(chipOf('"Jane Doe" <jane@example.test>')).toMatchObject({ name: "Jane Doe" });
		expect(chipOf("<jane@example.test>")).toEqual({
			address: "jane@example.test",
			name: null,
			leftOut: false,
		});
		expect(chipOf("jane@example.test")).toEqual({
			address: "jane@example.test",
			name: null,
			leftOut: false,
		});
	});

	it("leaves out a name that is not taken, and never puts it into the address", () => {
		for (const typed of [
			"other@example.test <jane@example.test>",
			"Jane‮Doe <jane@example.test>",
			'Ja"ne <jane@example.test>',
		]) {
			expect(chipOf(typed), typed).toEqual({
				address: "jane@example.test",
				name: null,
				leftOut: true,
			});
		}
	});

	it("ends each piece at a comma, a semicolon or a line break, with its name", () => {
		const typed = typeNamed(["one@example.test"], "Jane <jane@example.test>; two@example.test, th");
		expect(typed.value).toBe("one@example.test, jane@example.test, two@example.test, th");
		expect(typed.chips).toEqual([
			{ address: "jane@example.test", name: "Jane", leftOut: false },
			{ address: "two@example.test", name: null, leftOut: false },
		]);
	});
});

describe("the assistant's draft tools", () => {
	beforeEach(() => {
		vi.spyOn(log, "info").mockImplementation(() => {});
		vi.spyOn(log, "warn").mockImplementation(() => {});
		vi.spyOn(log, "error").mockImplementation(() => {});
	});
	afterEach(() => vi.restoreAllMocks());

	it("have no field for a recipient's name, and refuse a call that gives one", async () => {
		const tools = createAgentTools(world().env, MAILBOX);
		for (const [name, tool] of Object.entries(tools)) {
			const schema = JSON.stringify(z.toJSONSchema(tool.inputSchema as z.ZodType));
			expect(schema, name).not.toContain("recipient_names");
		}
		const input = {
			to: "jane@example.test",
			subject: "Hello",
			body: "Hello there.",
			recipient_names: { "jane@example.test": "Jane <other@example.test>" },
		};
		for (const name of ["draft_email", "draft_reply"] as const) {
			const schema = tools[name].inputSchema as z.ZodType;
			expect(schema.safeParse({ originalEmailId: "mail-1", ...input }).success, name).toBe(false);
		}

		const { env, mailbox, send } = world();
		const model = new MockLanguageModelV4({
			doGenerate: [asks({ name: "draft_email", input }), says("Done.")],
		});
		const result = await generateText({
			model,
			tools: createAgentTools(env, MAILBOX),
			prompt: "Write to Jane.",
			stopWhen: stepCountIs(3),
		});
		expect(mailbox.in(Folders.DRAFT)).toEqual([]);
		expect(send.calls).toEqual([]);
		const errors = result.steps.flatMap((step) =>
			step.content.filter((part) => part.type === "tool-error"),
		);
		expect(errors).toHaveLength(1);
	});
});
