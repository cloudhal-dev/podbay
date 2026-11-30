/**
 * Tier 0: the pure parts of what a mailbox's owners are told of member changes made by someone
 * who was not one of its owners (issue #13). The routes are in test/workerd/owners-told.test.ts.
 */
import { describe, expect, it } from "vitest";
import { madeAsManager, seenMark } from "../../packages/auth/manager-changes.ts";
import { membershipDetail } from "../../packages/auth/people.ts";

const NOW = new Date("2026-11-29T10:00:00.000Z");

describe("a mark of seen", () => {
	it("is the time the owner names, written as the audit log writes its times", () => {
		expect(seenMark("2026-11-29T09:59:59.123Z", NOW)).toBe("2026-11-29T09:59:59.123Z");
		expect(seenMark("2026-11-29T12:59:59.123+03:00", NOW)).toBe("2026-11-29T09:59:59.123Z");
	});

	it("is never later than now, so it cannot swallow a change still to come", () => {
		expect(seenMark("2026-11-29T10:00:00.001Z", NOW)).toBe(NOW.toISOString());
		expect(seenMark("2999-01-01T00:00:00.000Z", NOW)).toBe(NOW.toISOString());
	});

	it("is refused for anything that is not a time", () => {
		for (const value of [undefined, null, 0, 1764410400000, "", "soon", {}, ["2026-11-29"]]) {
			expect(seenMark(value, NOW), JSON.stringify(value)).toBeNull();
		}
		expect(seenMark(`2026-11-29T09:00:00.000Z${" ".repeat(20)}`, NOW)).toBeNull();
	});
});

describe("a change made as a manager", () => {
	const detail = (as: "owner" | "manager", self: boolean, role?: "owner" | "reader") =>
		membershipDetail({ userId: "u-1", actorUserId: self ? "u-1" : "u-2", role, as });

	it("is every membership row its writer marks as made by someone who was not an owner", () => {
		expect(madeAsManager(detail("manager", true, "owner"))).toBe(true);
		expect(madeAsManager(detail("manager", false, "reader"))).toBe(true);
		expect(madeAsManager(detail("manager", false))).toBe(true);
	});

	it("is not a change made by an owner, nor a row written before the capacity was recorded", () => {
		expect(madeAsManager(detail("owner", true, "owner"))).toBe(false);
		expect(madeAsManager(detail("owner", false))).toBe(false);
		expect(madeAsManager("user: u-1, role: reader")).toBe(false);
		expect(madeAsManager(null)).toBe(false);
		expect(madeAsManager("as: manager, user: u-1")).toBe(false);
	});
});
