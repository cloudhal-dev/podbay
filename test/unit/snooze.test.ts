// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the pure parts of snooze and mute (ADR-0010): which times may be snoozed until, who a
 * message was sent to directly, where mail that arrives in a muted conversation is filed, and
 * the order of what the mailbox's alarm does.
 */
import { describe, expect, it } from "vitest";
import {
	addressedDirectly,
	placeOfArrival,
	SNOOZE_CODES,
	snoozeRefusal,
} from "../../modules/mail/shared/snooze.ts";
import { TIMED_KINDS } from "../../modules/mail/worker/durableObject/alarm.ts";

const NOW = Date.parse("2026-11-29T10:00:00.000Z");

describe("the time a conversation is snoozed until (decision 2)", () => {
	it("is a time still to come", () => {
		expect(snoozeRefusal("2026-11-29T10:00:01.000Z", NOW)).toBeNull();
		expect(snoozeRefusal(NOW + 7 * 24 * 3_600_000, NOW)).toBeNull();
	});

	it.each([
		["now", "2026-11-29T10:00:00.000Z"],
		["a minute ago", "2026-11-29T09:59:00.000Z"],
		["last year", "2025-11-29T10:00:00.000Z"],
		["no time", "tomorrow"],
		["nothing", ""],
	])("refuses %s", (_what, until) => {
		expect(snoozeRefusal(until, NOW)).toBe("past");
	});

	it("refuses what is not a number of milliseconds", () => {
		expect(snoozeRefusal(Number.NaN, NOW)).toBe("past");
		expect(snoozeRefusal(Number.POSITIVE_INFINITY, NOW)).toBe("past");
	});

	it("has the codes the routes answer", () => {
		expect(SNOOZE_CODES).toEqual({
			past: "PAST",
			notInInbox: "NOT_IN_INBOX",
			notSnoozed: "NOT_SNOOZED",
		});
	});
});

describe("a message sent to the mailbox directly (decision 6)", () => {
	const DESK = "desk@example.com";

	it.each([
		["the address alone", DESK],
		["among others", `team@lists.test, ${DESK}`],
		["in capitals", "DESK@Example.com"],
		["with a +tag", "desk+urgent@example.com"],
		["with spaces around", `  ${DESK}  `],
	])("is %s in To", (_what, to) => {
		expect(addressedDirectly(to, DESK)).toBe(true);
	});

	it.each([
		["another address", "team@lists.test"],
		["the same name at another domain", "desk@example.org"],
		["a longer name", "desk2@example.com"],
		["nothing", ""],
		["no To at all", null],
		["a list that only names it in a name", "Desk at example.com <team@lists.test>"],
	])("is not %s", (_what, to) => {
		expect(addressedDirectly(to, DESK)).toBe(false);
	});

	it("never is for a mailbox address that is not one", () => {
		expect(addressedDirectly("not an address", "not an address")).toBe(false);
	});
});

describe("where mail that arrives is filed (decision 8)", () => {
	it("is where the rules put it in a conversation that is not muted", () => {
		for (const place of ["inbox", "archive", "spam", "trash"] as const) {
			expect(placeOfArrival(place, false, false)).toBe(place);
		}
	});

	it("is Archive instead of the Inbox in a muted conversation", () => {
		expect(placeOfArrival("inbox", true, false)).toBe("archive");
	});

	it("stays the Inbox when it was sent to the mailbox directly", () => {
		expect(placeOfArrival("inbox", true, true)).toBe("inbox");
	});

	it("is still Spam or Trash when a rule sends it there: mute only changes Inbox to Archive", () => {
		for (const place of ["archive", "spam", "trash"] as const) {
			expect(placeOfArrival(place, true, false)).toBe(place);
			expect(placeOfArrival(place, true, true)).toBe(place);
		}
	});
});

describe("the mailbox's one alarm", () => {
	it("wakes snoozed mail first, then lets outgoing mail leave", () => {
		expect(TIMED_KINDS).toEqual(["waking", "leaving"]);
	});
});
