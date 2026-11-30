// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the pure parts of snooze and mute (ADR-0010): which times may be snoozed until, who a
 * message was sent to directly, where mail that arrives in a muted conversation is filed, and
 * the order of what the mailbox's alarm does.
 */
import { describe, expect, it } from "vitest";
import { fieldValue } from "../../modules/mail/app/lib/sending-words.ts";
import { snoozeChoices, snoozeTimeRefusal } from "../../modules/mail/app/lib/snooze-times.ts";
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

	it("is any address of the mailbox, an alias too (ADR-0036, decision 10)", () => {
		const addresses = [DESK, "help@example.com"];
		expect(addressedDirectly("Help+x@Example.com", addresses)).toBe(true);
		expect(addressedDirectly("team@lists.test, help@example.com", addresses)).toBe(true);
		expect(addressedDirectly("help@example.com", [DESK])).toBe(false);
		expect(addressedDirectly("helpdesk@example.com", addresses)).toBe(false);
		expect(addressedDirectly(DESK, [])).toBe(false);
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
	it("wakes snoozed mail first, then lets outgoing mail leave, then steps a deed that was left, then rings for arrivals, then moves old files, then indexes old mail, then steps an export", () => {
		// The third entry is ADR-0014's (issue #35), after outgoing mail; the fourth ADR-0030's,
		// after deeds; then ADR-0029's, after everything a person waits for; then ADR-0031's,
		// after the entries of both; the last is ADR-0032's, so an export never holds mail back.
		expect(TIMED_KINDS).toEqual([
			"waking",
			"leaving",
			"deeds",
			"ringing",
			"moving",
			"indexing",
			"exporting",
		]);
	});
});

describe("the times the app offers to snooze until (decision 2)", () => {
	it("are later today, tomorrow and next week, in this device's time zone", () => {
		// A Wednesday morning, in this device's own time zone.
		const wednesday = new Date(2026, 10, 18, 10, 30);
		const choices = snoozeChoices(wednesday);
		expect(choices.map((choice) => choice.name)).toEqual(["Later today", "Tomorrow", "Next week"]);
		expect(choices.map((choice) => fieldValue(choice.at))).toEqual([
			"2026-11-18T18:00",
			"2026-11-19T08:00",
			"2026-11-23T08:00",
		]);
	});

	it("leave out later today once the evening is less than an hour away", () => {
		const evening = new Date(2026, 10, 18, 17, 30);
		expect(snoozeChoices(evening).map((choice) => choice.name)).toEqual(["Tomorrow", "Next week"]);
		const late = new Date(2026, 10, 18, 23, 0);
		expect(snoozeChoices(late).map((choice) => choice.name)).toEqual(["Tomorrow", "Next week"]);
	});

	it("make next week the Monday after tomorrow when tomorrow is a Monday", () => {
		const sunday = new Date(2026, 10, 22, 9, 0);
		expect(snoozeChoices(sunday).map((choice) => fieldValue(choice.at))).toEqual([
			"2026-11-22T18:00",
			"2026-11-23T08:00",
			"2026-11-30T08:00",
		]);
		const monday = new Date(2026, 10, 23, 9, 0);
		expect(fieldValue(snoozeChoices(monday).at(-1)?.at ?? monday)).toBe("2026-11-30T08:00");
	});

	it("are each a time the mailbox takes", () => {
		for (const start of [
			new Date(2026, 10, 18, 10, 30),
			new Date(2026, 10, 22, 23, 59),
			new Date(2026, 11, 31, 16, 59),
		]) {
			for (const choice of snoozeChoices(start)) {
				expect(snoozeRefusal(choice.at.getTime(), start.getTime()), choice.name).toBeNull();
				expect(snoozeTimeRefusal(choice.at, start), choice.name).toBeNull();
			}
		}
	});

	it("refuse a time a person picked that is past, now, or no time", () => {
		const now = new Date(NOW);
		expect(snoozeTimeRefusal(new Date(NOW + 60_000), now)).toBeNull();
		expect(snoozeTimeRefusal(new Date(NOW), now)).toMatch(/still to come/);
		expect(snoozeTimeRefusal(new Date(NOW - 60_000), now)).toMatch(/still to come/);
		expect(snoozeTimeRefusal(new Date("not a date"), now)).toMatch(/date and a time/);
	});
});
