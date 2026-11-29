import { describe, expect, it } from "vitest";
import { BULK_LIMITS } from "../../modules/mail/shared/bulk.ts";
import { EmptyRequestSchema } from "../../modules/mail/shared/emptying.ts";

const ok = (value: unknown) => EmptyRequestSchema.safeParse(value).success;

describe("the request that deletes for good from Trash or Spam (issue #35)", () => {
	it("takes nothing, ticked lines, or a search with the moment it was counted", () => {
		expect(ok({})).toBe(true);
		expect(ok({ before: new Date().toISOString() })).toBe(true);
		expect(ok({ ids: ["a", "b"] })).toBe(true);
		expect(ok({ ids: ["a"], unit: "message" })).toBe(true);
		expect(ok({ filter: { subject: "invoice" } })).toBe(true);
		expect(ok({ filter: { from: "ada" }, before: new Date().toISOString(), expect: 12 })).toBe(
			true,
		);
	});

	it.each([
		["no ids", { ids: [] }],
		["more lines than a page", { ids: Array.from({ length: BULK_LIMITS.ids + 1 }, String) }],
		["an id that is too long", { ids: ["x".repeat(BULK_LIMITS.idLength + 1)] }],
		["a unit that is not one", { ids: ["a"], unit: "thread" }],
		["a field no search has", { filter: { body: "x" } }],
		["a text over its limit", { filter: { query: "x".repeat(BULK_LIMITS.text + 1) } }],
		["a count below nothing", { filter: { subject: "x" }, expect: -1 }],
		["a count that is not whole", { filter: { subject: "x" }, expect: 1.5 }],
		["a moment that is not one", { before: "yesterday" }],
	])("refuses %s", (_what, request) => {
		expect(ok(request)).toBe(false);
	});
});
