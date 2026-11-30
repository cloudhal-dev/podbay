// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Where a long address may go on to a second row (#52), as the list of mailboxes on the home
 * screen draws it on a phone: at the `@` and the dots of its domain, and nothing is lost.
 */
import { describe, expect, it } from "vitest";
import { addressBreaks } from "../../apps/podbay/app/lib/address-breaks.ts";

describe("where a long address may break", () => {
	it("after the @ and before each dot of the domain", () => {
		expect(addressBreaks("test@example.com")).toEqual(["test@", "example", ".com"]);
		expect(addressBreaks("first.last@mail.example.co.uk")).toEqual([
			"first.last@",
			"mail",
			".example",
			".co",
			".uk",
		]);
	});

	it("keeps every character, in order", () => {
		for (const text of [
			"test@example.com",
			"a@b",
			"odd@@example.com",
			"dots@a..b.",
			"Ada Lovelace",
			"@example.com",
			"someone@",
			"",
		]) {
			expect(addressBreaks(text).join(""), text).toBe(text);
		}
	});

	it("leaves text that holds no address whole", () => {
		expect(addressBreaks("Ada Lovelace")).toEqual(["Ada Lovelace"]);
		expect(addressBreaks("@example.com")).toEqual(["@example.com"]);
		expect(addressBreaks("someone@")).toEqual(["someone@"]);
	});
});
