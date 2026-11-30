import { describe, expect, it } from "vitest";
import { mailboxAddressFor, routeInbound } from "../../modules/mail/shared/inbound.ts";

describe("mailboxAddressFor", () => {
	it("lower-cases and trims", () => {
		expect(mailboxAddressFor("  Hello@Example.COM ")).toBe("hello@example.com");
	});

	it("removes a subaddress", () => {
		expect(mailboxAddressFor("hello+invoices@example.com")).toBe("hello@example.com");
	});

	it.each([
		"",
		"no-at-sign",
		"@example.com",
		"two@@example.com",
		"a@b@example.com",
		"hello@localhost",
		"hello@example..com",
		"../../secrets@example.com",
		"mailboxes/x@example.com",
		"he llo@example.com",
		"hello@exa mple.com",
		"hello\n@example.com",
		"+tag@example.com",
		`${"a".repeat(65)}@example.com`,
		`a@${"b".repeat(250)}.com`,
	])("rejects %j", (address) => {
		expect(mailboxAddressFor(address)).toBeNull();
	});
});

describe("routeInbound", () => {
	/**
	 * The index's table of addresses (ADR-0036): every address of every mailbox, its own and its
	 * aliases, each naming one mailbox by its id.
	 */
	const TABLE: Record<string, string> = {
		"hello@example.com": "mbx_hello",
		"sales@example.com": "mbx_hello",
		"other@example.com": "mbx_other",
	};
	const lookup =
		(table: Record<string, string> = TABLE) =>
		async (address: string) =>
			table[address] ?? null;

	it("delivers to the mailbox of the envelope recipient", async () => {
		expect(await routeInbound("Hello@example.com", [], lookup())).toEqual({
			deliver: true,
			address: "hello@example.com",
			mailbox: "mbx_hello",
		});
	});

	it("delivers an alias to the mailbox its row names, and says the alias", async () => {
		expect(await routeInbound("sales@example.com", [], lookup())).toEqual({
			deliver: true,
			address: "sales@example.com",
			mailbox: "mbx_hello",
		});
	});

	it("reads an alias in capitals and with a +tag as the alias", async () => {
		expect(await routeInbound("Sales+Invoices@Example.COM", [], lookup())).toEqual({
			deliver: true,
			address: "sales@example.com",
			mailbox: "mbx_hello",
		});
	});

	it("rejects an address that was an alias once and is no row now", async () => {
		const { "sales@example.com": _taken, ...after } = TABLE;
		expect(await routeInbound("sales@example.com", [], lookup(after))).toEqual({
			deliver: false,
			reason: "Unknown recipient",
		});
	});

	it("asks the table with the recipient alone, folded and without its tag", async () => {
		const asked: string[] = [];
		await routeInbound("Sales+x@example.com", [], async (address) => {
			asked.push(address);
			return null;
		});
		expect(asked).toEqual(["sales@example.com"]);
	});

	it("rejects a recipient with no mailbox", async () => {
		expect(await routeInbound("nobody@example.com", [], lookup())).toEqual({
			deliver: false,
			reason: "Unknown recipient",
		});
	});

	it("rejects a recipient outside the allow-list, even if a mailbox exists", async () => {
		const decision = await routeInbound("other@example.com", ["Hello@example.com"], lookup());
		expect(decision).toEqual({ deliver: false, reason: "Unknown recipient" });
	});

	it("never looks up a malformed recipient", async () => {
		let looked = false;
		const decision = await routeInbound("../x@example.com", [], async () => {
			looked = true;
			return "mbx_any";
		});
		expect(decision).toEqual({ deliver: false, reason: "Invalid recipient address" });
		expect(looked).toBe(false);
	});
});
