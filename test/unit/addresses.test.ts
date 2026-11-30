// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What an alias may be, and which address a message is written from (ADR-0036, decisions 3 and
 * 8). That an alias is never another mailbox's address is the index's primary key, proven in the
 * Workers runtime (test/workerd/addresses.test.ts).
 */
import { describe, expect, it } from "vitest";
import { buildReplyAllFields } from "../../modules/mail/app/lib/answer-fields.ts";
import {
	ADDRESS_CODES,
	ALIAS_LIMITS,
	aliasRefusal,
	configuredDomains,
	isAddressOf,
	startingFrom,
} from "../../modules/mail/shared/addresses.ts";
import { MAIL_REFUSALS } from "../../modules/mail/shared/refusals.ts";

const CONFIG = { domains: ["example.com", "example.org"], allowed: [] as string[] };

describe("what an alias may be (decision 3)", () => {
	it("is a plain address at a configured domain, kept in lower case", () => {
		expect(aliasRefusal("Sales@Example.com", CONFIG)).toEqual({ alias: "sales@example.com" });
		expect(aliasRefusal("  billing@example.org ", CONFIG)).toEqual({
			alias: "billing@example.org",
		});
	});

	it.each([
		["a +tag, which routing would take off", "sales+x@example.com"],
		["no address", "sales"],
		["two at signs", "a@b@example.com"],
		["a path", "../x@example.com"],
		["a space inside", "sa les@example.com"],
		["nothing", ""],
	])("is not %s", (_what, raw) => {
		expect(aliasRefusal(raw, CONFIG)).toEqual({ refused: "address" });
	});

	it("is not at a domain the instance was not set up for, a subdomain included", () => {
		expect(aliasRefusal("sales@evil.test", CONFIG)).toEqual({ refused: "domain" });
		expect(aliasRefusal("sales@mail.example.com", CONFIG)).toEqual({ refused: "domain" });
		expect(aliasRefusal("sales@example.com", { domains: [], allowed: [] })).toEqual({
			refused: "domain",
		});
	});

	it("is on EMAIL_ADDRESSES when that list is set", () => {
		const listed = { ...CONFIG, allowed: ["Sales@example.com"] };
		expect(aliasRefusal("sales@example.com", listed)).toEqual({ alias: "sales@example.com" });
		expect(aliasRefusal("billing@example.com", listed)).toEqual({ refused: "not_listed" });
	});

	it("reads DOMAINS as the deployment writes it", () => {
		expect(configuredDomains(" Example.com, example.org ,,")).toEqual([
			"example.com",
			"example.org",
		]);
		expect(configuredDomains(undefined)).toEqual([]);
	});

	it("has a limit well under the platform's rules for a domain, and its codes", () => {
		expect(ALIAS_LIMITS.perMailbox).toBe(20);
		for (const code of Object.values(ADDRESS_CODES)) expect(MAIL_REFUSALS).toContain(code);
	});
});

describe("the address a message is written from (decision 8)", () => {
	const ADDRESSES = ["desk@example.com", "help@example.com"];

	it("is one of the mailbox's, compared whole", () => {
		expect(isAddressOf(ADDRESSES, "Help@Example.com")).toBe(true);
		expect(isAddressOf(ADDRESSES, "help+x@example.com")).toBe(false);
		expect(isAddressOf(ADDRESSES, "helpdesk@example.com")).toBe(false);
		expect(isAddressOf(ADDRESSES, "")).toBe(false);
	});

	it("starts from the own address", () => {
		expect(startingFrom(ADDRESSES, {})).toBe("desk@example.com");
	});

	it("keeps what a draft was saved with while it is still the mailbox's", () => {
		expect(startingFrom(ADDRESSES, { draft: "help@example.com" })).toBe("help@example.com");
		expect(startingFrom(["desk@example.com"], { draft: "help@example.com" })).toBe(
			"desk@example.com",
		);
	});

	it("starts an answer from the address the answered message came to, when it is the mailbox's", () => {
		expect(startingFrom(ADDRESSES, { answered: "HELP@example.com" })).toBe("help@example.com");
		expect(startingFrom(ADDRESSES, { answered: "ceo@example.com" })).toBe("desk@example.com");
	});
});

describe("an answer to all (ADR-0036)", () => {
	it("writes to none of the mailbox's addresses, its aliases included", () => {
		const fields = buildReplyAllFields(
			{
				sender: "ada@sender.test",
				recipient: "desk@example.com, Help@example.com, bob@other.test",
				cc: "help@example.com, carol@other.test",
			},
			["desk@example.com", "help@example.com"],
		);
		expect(fields.to).toBe("ada@sender.test, bob@other.test");
		expect(fields.cc).toBe("carol@other.test");
	});
});
