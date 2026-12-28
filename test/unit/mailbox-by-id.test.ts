// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A page and a request name a mailbox by its id (ADR-0049): what counts as one, what becomes of a
 * link saved with an address, and of what this browser kept under an address (decisions 1, 8, 9).
 */
import { describe, expect, it } from "vitest";
import { pathById } from "../../apps/podbay/app/lib/path-by-id.ts";
import { foldedKey } from "../../modules/mail/app/hooks/useFoldedLabels.ts";
import { keptUnderAddresses, moveToIds } from "../../modules/mail/app/lib/entries-by-id.ts";
import { type PastStore, pastKey } from "../../modules/mail/app/lib/past-searches.ts";
import { toldKey } from "../../modules/mail/app/lib/unsent-told.ts";
import { isMailboxId } from "../../packages/contract/mailbox-id.ts";

const ID = "mbx_11111111-2222-4333-8444-555555555555";
const DESK = "desk+x@example.com";

describe("a mailbox's id", () => {
	it("is known by its exact shape", () => {
		expect(isMailboxId(ID)).toBe(true);
		for (const other of [
			undefined,
			"",
			DESK,
			encodeURIComponent(DESK),
			ID.toUpperCase(),
			` ${ID}`,
			`${ID}\n`,
			`${ID}/x`,
			ID.slice(4),
			ID.slice(0, -1),
			`${ID}0`,
		])
			expect(isMailboxId(other), String(other)).toBe(false);
	});
});

describe("a link saved with an address", () => {
	it("leads to the same page of the mailbox by its id, however the address was written", () => {
		for (const written of [DESK, encodeURIComponent(DESK), "desk+x%40example.com"])
			expect(pathById(`/mailbox/${written}/emails/inbox`, DESK, ID)).toBe(
				`/mailbox/${ID}/emails/inbox`,
			);
	});

	it("changes nothing else of the path, and stands a part that cannot be read", () => {
		expect(pathById("/mailbox/%E0%A4%A/emails/inbox", DESK, ID)).toBe(
			"/mailbox/%E0%A4%A/emails/inbox",
		);
		expect(pathById(`/members/x${DESK}`, DESK, ID)).toBe(`/members/x${DESK}`);
	});
});

/** A store of the test's own, as the browser's local storage behaves. */
function aStore(kept: Record<string, string>): PastStore & { all: () => Record<string, string> } {
	const items = new Map(Object.entries(kept));
	return {
		get length() {
			return items.size;
		},
		key: (at: number) => [...items.keys()][at] ?? null,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key),
		all: () => Object.fromEntries(items),
	};
}

describe("what the browser kept under an address", () => {
	const mine = [{ id: ID, address: DESK }];

	it("moves to the id, once, and nothing is left under the address", () => {
		const store = aStore({
			[foldedKey(DESK)]: `["a"]`,
			[toldKey(DESK)]: `["b"]`,
			[pastKey("ada", DESK)]: `[{"q":"c"}]`,
			"podbay.theme": "dark",
		});
		expect(keptUnderAddresses(store)).toBe(true);
		moveToIds("ada", mine, store);
		expect(store.all()).toEqual({
			[foldedKey(ID)]: `["a"]`,
			[toldKey(ID)]: `["b"]`,
			[pastKey("ada", ID)]: `[{"q":"c"}]`,
			"podbay.theme": "dark",
		});
		expect(keptUnderAddresses(store)).toBe(false);
	});

	it("never writes over what is kept under the id already", () => {
		const store = aStore({ [foldedKey(DESK)]: "old", [foldedKey(ID)]: "new" });
		moveToIds("ada", mine, store);
		expect(store.all()).toEqual({ [foldedKey(ID)]: "new" });
	});

	it("moves no other account's searches, and nothing of a mailbox that is not the person's", () => {
		const kept = { [pastKey("bob", DESK)]: "x", [foldedKey("other@example.com")]: "y" };
		const store = aStore(kept);
		moveToIds("ada", mine, store);
		expect(store.all()).toEqual(kept);
	});
});
