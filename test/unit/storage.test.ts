// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How full a mailbox is (ADR-0027 as ADR-0040 amends it): the steps, the instance's limit and
 * the one test for the full error, as pure code. The Workers runtime holds the same steps on
 * the mailbox itself (`test/workerd/full-mailbox.test.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	answersFull,
	FULL_REASON,
	isFullError,
	NO_ROOM,
	REMEMBERED_FULL,
	stateOf,
	takesAddedData,
	takesNewMail,
} from "../../modules/mail/shared/storage.ts";
import {
	guarded,
	REMEMBERED_FOR_MS,
	remembersFull,
} from "../../modules/mail/worker/durableObject/room.ts";
import {
	ASSUMED_STORAGE_LIMIT,
	limitOf,
	parseStorageLimit,
	STORAGE_LIMITS,
} from "../../packages/contract/storage-limit.ts";

const GB = STORAGE_LIMITS.free;
/** A size of `percent` of 1 GB, in whole bytes. */
const at = (percent: number) => ({ used: Math.round((GB * percent) / 100), full: false });

describe("the steps of a mailbox's size (ADR-0040, decision 6)", () => {
	it.each([
		[0, "ok", true, true],
		[79.99, "ok", true, true],
		[80, "warn", true, true],
		[94.99, "warn", true, true],
		[95, "refusing", false, true],
		[97.99, "refusing", false, true],
		[98, "refusing", false, false],
		[99.99, "refusing", false, false],
		[100, "full", false, false],
		[130, "full", false, false],
	] as const)(
		"at %s percent the state is %s, new mail taken: %s, added data taken: %s",
		(percent, state, mail, data) => {
			expect(stateOf(at(percent), GB)).toBe(state);
			expect(takesNewMail(at(percent), GB)).toBe(mail);
			expect(takesAddedData(at(percent), GB)).toBe(data);
		},
	);

	it("are the same edges under the Paid plan's limit", () => {
		const paid = STORAGE_LIMITS.paid;
		expect(stateOf({ used: paid * 0.95 - 1, full: false }, paid)).toBe("warn");
		expect(stateOf({ used: paid * 0.95, full: false }, paid)).toBe("refusing");
		expect(takesAddedData({ used: paid * 0.98 - 1, full: false }, paid)).toBe(true);
		expect(takesAddedData({ used: paid * 0.98, full: false }, paid)).toBe(false);
	});

	it("is full, whatever the size, when the mailbox remembers a full error (decision 4)", () => {
		const remembered = { used: 1, full: true };
		expect(stateOf(remembered, GB)).toBe("full");
		expect(takesNewMail(remembered, GB)).toBe(false);
		expect(takesAddedData(remembered, GB)).toBe(false);
	});

	it("reads a limit that is not positive as reached", () => {
		expect(stateOf({ used: 0, full: false }, 0)).toBe("full");
		expect(takesNewMail({ used: 0, full: false }, Number.NaN)).toBe(false);
	});
});

describe("the full error is told apart by its text (ADR-0040, decision 7)", () => {
	it("is an Error whose message includes SQLITE_FULL, the platform's own and the mailbox's", () => {
		expect(isFullError(new Error("database or disk is full: SQLITE_FULL"))).toBe(true);
		expect(isFullError(new Error(`Error: ${"x".repeat(20)} SQLITE_FULL (rpc)`))).toBe(true);
		expect(isFullError(new Error(REMEMBERED_FULL))).toBe(true);
	});

	it("is nothing else: another failure is never answered as a full mailbox (decision 8)", () => {
		expect(isFullError(new Error("database or disk is full"))).toBe(false);
		expect(isFullError(new Error("Exceeded allowed rows written"))).toBe(false);
		expect(isFullError(new Error("sqlite_full"))).toBe(false);
		expect(isFullError({ message: "database or disk is full: SQLITE_FULL" })).toBe(false);
		expect(isFullError("SQLITE_FULL")).toBe(false);
		expect(isFullError(null)).toBe(false);
	});

	it("gives a sending server one fixed sentence (ADR-0027, decision 8)", () => {
		expect(FULL_REASON).toBe("Mailbox full");
	});
});

describe("the instance's limit (ADR-0027, decisions 4 and 5)", () => {
	it("is one of the platform's two, in gigabytes of a billion bytes", () => {
		expect(STORAGE_LIMITS).toEqual({ free: 1_000_000_000, paid: 10_000_000_000 });
		expect(parseStorageLimit(1_000_000_000)).toBe(GB);
		expect(parseStorageLimit("10000000000")).toBe(STORAGE_LIMITS.paid);
	});

	it.each([
		["a gibibyte", 1_073_741_824],
		["another number", 5_000_000_000],
		["text", "1 GB"],
		["digits with a sign", "+1000000000"],
		["nothing", undefined],
		["null", null],
	])("refuses %s", (_what, value) => {
		expect(parseStorageLimit(value)).toBeNull();
	});

	it("reads as the smaller, and says it was assumed, until one is chosen", () => {
		expect(limitOf(undefined)).toEqual({ limit: ASSUMED_STORAGE_LIMIT, assumed: true });
		expect(limitOf("not a limit")).toEqual({ limit: GB, assumed: true });
		expect(ASSUMED_STORAGE_LIMIT).toBe(GB);
		expect(limitOf("10000000000")).toEqual({ limit: STORAGE_LIMITS.paid, assumed: false });
		expect(limitOf("1000000000")).toEqual({ limit: GB, assumed: false });
	});
});

describe("what the mailbox object remembers of a full error (ADR-0040, decision 4)", () => {
	const fullError = () => Promise.reject(new Error("database or disk is full: SQLITE_FULL"));
	const state = () => ({}) as DurableObjectState;
	/**
	 * The object reads the time with `Date.now()`; here that clock stands still at `NOW`, so a full
	 * error is remembered at exactly that moment and the minute is a value, never a wait
	 * (podbay-testing, rule 8). Before, the test read the clock again after the object had, and a
	 * millisecond between the two moved the edge (a flake on Node 26 in CI).
	 */
	const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(NOW);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("is remembered when a method that writes meets it, and never when a read does", async () => {
		const reader = state();
		await expect(guarded(reader, "getEmails", fullError, () => false)).rejects.toThrow();
		expect(remembersFull(reader, Date.now())).toBe(false);
		const writer = state();
		await expect(guarded(writer, "moveEmail", fullError, () => false)).rejects.toThrow();
		expect(remembersFull(writer, Date.now())).toBe(true);
		// Then a write is refused without being tried, and a read is not.
		let tried = false;
		const write = async () => {
			tried = true;
		};
		await expect(guarded(writer, "saveDraft", write, () => false)).rejects.toThrow(REMEMBERED_FULL);
		expect(tried).toBe(false);
		await expect(guarded(writer, "getEmails", write, () => false)).resolves.toBeUndefined();
	});

	it("is forgotten by a delete for good that removed rows, and not by one that removed nothing", async () => {
		const ctx = state();
		await expect(guarded(ctx, "moveEmail", fullError, () => false)).rejects.toThrow();
		await guarded(
			ctx,
			"deleteEmail",
			async () => null,
			() => false,
		);
		expect(remembersFull(ctx, Date.now())).toBe(true);
		await guarded(
			ctx,
			"deleteEmail",
			async () => [],
			() => true,
		);
		expect(remembersFull(ctx, Date.now())).toBe(false);
	});

	it("is forgotten after a minute: remembered at 59.999 seconds, forgotten at 60", async () => {
		expect(REMEMBERED_FOR_MS).toBe(60_000);
		const ctx = state();
		await expect(guarded(ctx, "moveEmail", fullError, () => false)).rejects.toThrow();
		expect(remembersFull(ctx, NOW)).toBe(true);
		expect(remembersFull(ctx, NOW + 59_999)).toBe(true);
		expect(remembersFull(ctx, NOW + 60_000)).toBe(false);
		// Once forgotten it stays forgotten, also asked at an earlier moment.
		expect(remembersFull(ctx, NOW + 1)).toBe(false);
	});

	it("is not remembered for a moment before it was met", async () => {
		const ctx = state();
		await expect(guarded(ctx, "moveEmail", fullError, () => false)).rejects.toThrow();
		expect(remembersFull(ctx, NOW - 1)).toBe(false);
	});

	it("is not what the refusal of a write at 98 percent is: that one is answered as full and not remembered", () => {
		expect(isFullError(new Error(NO_ROOM))).toBe(false);
		expect(answersFull(new Error(NO_ROOM))).toBe(true);
		expect(answersFull(new Error(REMEMBERED_FULL))).toBe(true);
		expect(answersFull(new Error("D1_ERROR: the index is away"))).toBe(false);
	});
});
