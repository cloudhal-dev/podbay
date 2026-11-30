// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: figures (ADR-0019).
 *
 * - every kind of the audit log is on exactly one of the two lists, counted or never counted, so
 *   a kind a writer adds is found here before it is counted or forgotten (`test/unit/audit.test.ts`
 *   holds that `AUDIT_KINDS` is what the writers write); the counted list is the record's;
 * - the days are the last thirty UTC days, today the last;
 * - the Overview sums only the mailboxes the viewer is a member of, at most twenty, day by day,
 *   also when two answers straddle midnight.
 */
import { describe, expect, it } from "vitest";
import {
	activityByKind,
	activityOfDay,
	activityPoints,
} from "../../apps/podbay/app/lib/activity.ts";
import { AUDIT_KINDS } from "../../apps/podbay/shared/audit.ts";
import { COUNTED_KINDS, NOT_COUNTED_KINDS } from "../../apps/podbay/shared/figures.ts";
import {
	mailboxesToSum,
	SUM_BOUND,
	sumFigures,
	totalOf,
} from "../../modules/mail/app/lib/figures.ts";
import { dayOf, isDay, lastDays, windowOf } from "../../packages/contract/days.ts";
import { dayTime } from "../../packages/ui/charts/series.ts";

describe("the kinds of the audit log", () => {
	it("are each on exactly one list, counted or never counted", () => {
		const placed = [...COUNTED_KINDS, ...NOT_COUNTED_KINDS];
		expect(new Set(placed).size).toBe(placed.length);
		expect([...placed].sort()).toEqual([...AUDIT_KINDS].sort());
	});

	it("counted are the record's twelve, about the instance and never inside a mailbox", () => {
		expect([...COUNTED_KINDS].sort()).toEqual(
			[
				"setup.owner_created",
				"invitation.created",
				"invitation.accepted",
				"invitation.revoked",
				"membership.set",
				"membership.removed",
				"key.created",
				"key.revoked",
				"recovery.issued",
				"recovery.used",
				"mailbox.created",
				"mailbox.deleted",
			].sort(),
		);
	});
});

describe("the days of a figure", () => {
	const now = Date.parse("2026-03-01T00:30:00.000Z");

	it("are the last thirty UTC days, oldest first, today the last", () => {
		const days = lastDays(now);
		expect(days).toHaveLength(30);
		expect(days[0]).toBe("2026-01-31");
		expect(days.at(-1)).toBe("2026-03-01");
		expect(days.every(isDay)).toBe(true);
		expect(dayOf(Date.parse("2026-02-28T23:59:59.999Z"))).toBe("2026-02-28");
	});

	it("cover from the first moment of the first day to before the day after the last", () => {
		expect(windowOf(lastDays(now))).toEqual({
			from: "2026-01-31T00:00:00.000Z",
			until: "2026-03-02T00:00:00.000Z",
		});
	});

	it("take only a real day as a day", () => {
		expect(isDay("2026-02-30")).toBe(false);
		expect(isDay("2026-2-3")).toBe(false);
		expect(isDay(20260203)).toBe(false);
	});
});

const day = (name: string, arrived: number, sent = 0, automatic = 0) => ({
	day: name,
	arrived,
	sent,
	automatic,
});

describe("the sum of the viewer's mailboxes", () => {
	it("asks only the mailboxes the viewer is a member of", () => {
		const mailboxes = [
			{ address: "a@x.test", role: "owner" },
			{ address: "b@x.test", role: null },
			{ address: "c@x.test", role: "reader" },
		];
		expect(mailboxesToSum(mailboxes)).toEqual({ addresses: ["a@x.test", "c@x.test"], over: false });
	});

	it("asks none past twenty, and says so", () => {
		const many = Array.from({ length: SUM_BOUND + 1 }, (_, index) => ({
			address: `m${index}@x.test`,
			role: "reader",
		}));
		expect(SUM_BOUND).toBe(20);
		expect(mailboxesToSum(many)).toEqual({ addresses: [], over: true });
		expect(mailboxesToSum(many.slice(0, SUM_BOUND)).addresses).toHaveLength(SUM_BOUND);
	});

	it("adds day by day, and the counts of now", () => {
		const sum = sumFigures([
			{ days: [day("2026-03-01", 1, 2, 1), day("2026-03-02", 3)], waiting: 1, notSent: 0 },
			{ days: [day("2026-03-01", 4, 1), day("2026-03-02", 0, 5)], waiting: 2, notSent: 3 },
		]);
		expect(sum).toEqual({
			days: [day("2026-03-01", 5, 3, 1), day("2026-03-02", 3, 5)],
			waiting: 3,
			notSent: 3,
		});
	});

	it("joins answers that straddle midnight by day, and keeps the last days", () => {
		const sum = sumFigures([
			{ days: [day("2026-03-01", 1), day("2026-03-02", 1)], waiting: 0, notSent: 0 },
			{ days: [day("2026-03-02", 1), day("2026-03-03", 1)], waiting: 0, notSent: 0 },
		]);
		expect(sum?.days).toEqual([day("2026-03-02", 2), day("2026-03-03", 1)]);
	});

	it("is nothing when there is nothing to sum", () => {
		expect(sumFigures([])).toBeNull();
	});

	it("totals a figure over the days", () => {
		const days = [day("2026-03-01", 1, 2, 1), day("2026-03-02", 3, 4, 2)];
		expect(totalOf(days, "arrived")).toBe(4);
		expect(totalOf(days, "sent")).toBe(6);
		expect(totalOf(days, "automatic")).toBe(3);
	});
});

describe("the instance's activity", () => {
	const activity = [
		{ day: "2026-03-01", counts: { "key.created": 2, "mailbox.created": 1 } },
		{ day: "2026-03-02", counts: {} },
		{ day: "2026-03-03", counts: { "key.created": 1 } },
	];

	it("is summed by day over every counted kind", () => {
		expect(activityOfDay(activity[0] ?? { day: "", counts: {} })).toBe(3);
		expect(activityPoints(activity)).toEqual([
			[dayTime("2026-03-01"), 3],
			[dayTime("2026-03-02"), 0],
			[dayTime("2026-03-03"), 1],
		]);
	});

	it("is listed by kind, the largest first", () => {
		expect(activityByKind(activity)).toEqual([
			["key.created", 3],
			["mailbox.created", 1],
		]);
	});
});
