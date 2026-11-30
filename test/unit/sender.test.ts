import { describe, expect, it } from "vitest";
import {
	SenderValidationError,
	validateSender,
} from "../../modules/mail/worker/lib/email-helpers.ts";

/** The addresses of the mailbox, as the index gives them: its own first, then an alias. */
const MAILBOX = ["hello@example.com", "sales@example.com"];

describe("validateSender", () => {
	it("accepts the mailbox's own address, case-insensitively", () => {
		expect(validateSender("ada@sender.test", "Hello@Example.com", MAILBOX)).toEqual({
			toStr: "ada@sender.test",
			fromEmail: "hello@example.com",
			fromDomain: "example.com",
		});
	});

	it("accepts the named form", () => {
		const from = { email: "hello@example.com", name: "Hello" };
		expect(validateSender(["a@x.test", "B@x.test"], from, MAILBOX).toStr).toBe(
			"a@x.test, b@x.test",
		);
	});

	it("accepts an alias of the mailbox (ADR-0036, decision 9)", () => {
		expect(validateSender("ada@sender.test", "Sales@Example.com", MAILBOX).fromEmail).toBe(
			"sales@example.com",
		);
	});

	it.each([
		["another address of the domain", "ceo@example.com"],
		["another domain that shares the local part", "hello@evil.test"],
		["an alias under a +tag", "sales+x@example.com"],
		["an alias with a space around it", " sales@example.com"],
		["nothing", ""],
	])("refuses %s", (_what, from) => {
		expect(() => validateSender("ada@sender.test", from, MAILBOX)).toThrow(SenderValidationError);
	});

	it("refuses an alias the mailbox no longer has: the list is the index's, never the request's", () => {
		expect(() =>
			validateSender("ada@sender.test", "sales@example.com", ["hello@example.com"]),
		).toThrow(SenderValidationError);
	});

	it("refuses everything for a mailbox with no address", () => {
		expect(() => validateSender("ada@sender.test", "hello@example.com", [])).toThrow(
			SenderValidationError,
		);
	});
});
