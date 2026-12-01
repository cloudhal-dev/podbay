// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the formatting bar stays one row. What does not fit goes, from the end, into More; with
 * room for everything there is no More; and a line between groups is never left standing last
 * before More. The widths are the bar's as the built app draws it: a button 26 px wide, a line 1
 * px with 4 px on each side, 2 px between two children, 8 px of padding on each side.
 *
 * That the bar draws this, and that More holds the rest by name, is
 * `apps/podbay/test/e2e/writing.spec.ts` (the formatting bar in a narrow window).
 */
import { describe, expect, it } from "vitest";
import { type BarEntry, entriesInRow } from "../../modules/mail/app/lib/bar-room.ts";

const BUTTON = 26;
const LINE = 9;
const BETWEEN = 2;
const o: BarEntry = { width: BUTTON };
const line: BarEntry = { width: LINE, separator: true };

/** The writing window's bar: two, a line, seven, a line, five, a line, six (Picture among them). */
const BAR: BarEntry[] = [
	o,
	o,
	line,
	...Array<BarEntry>(7).fill(o),
	line,
	...Array<BarEntry>(5).fill(o),
	line,
	...Array<BarEntry>(6).fill(o),
];
/** Every child of the row side by side: what the row needs to hold them all. */
const ALL = 20 * BUTTON + 3 * LINE + BETWEEN * (BAR.length - 1);

const fits = (room: number) => entriesInRow(BAR, room, BUTTON, BETWEEN);

describe("the formatting bar's one row", () => {
	it("holds every entry, and no More, when there is room for all of them", () => {
		expect(ALL).toBe(591);
		expect(fits(ALL)).toBe(BAR.length);
		// The enlarged writing window: 924 px of room.
		expect(fits(924)).toBe(BAR.length);
	});

	it("puts the last entries in More, from the end, once one pixel is missing", () => {
		// Without the last two, beside More: as wide as all of them but one, so the last goes and
		// the one before it makes room for More.
		expect(fits(ALL - 1)).toBe(BAR.length - 2);
		// The writing window at its usual width: 564 px. Undo to Picture stand, then More.
		expect(fits(564)).toBe(BAR.length - 2);
	});

	it("leaves no line between groups standing last before More", () => {
		// A phone: 325 px. Up to Highlight (ten entries) fits; the line after it does not stand alone.
		const count = fits(325);
		expect(count).toBe(10);
		expect(BAR[count - 1]?.separator).toBeFalsy();
		for (let room = 0; room <= ALL; room++) {
			const shown = fits(room);
			if (shown > 0 && shown < BAR.length)
				expect(BAR[shown - 1]?.separator, `at ${room}`).toBeFalsy();
		}
	});

	it("never holds more than its room, with More beside what it holds", () => {
		for (let room = 0; room <= ALL + 10; room++) {
			const shown = fits(room);
			const widths = BAR.slice(0, shown).reduce((sum, entry) => sum + entry.width, 0);
			const children = shown + (shown < BAR.length ? 1 : 0);
			const used = widths + (shown < BAR.length ? BUTTON : 0) + BETWEEN * Math.max(0, children - 1);
			if (shown > 0) expect(used, `at ${room}`).toBeLessThanOrEqual(room);
		}
	});
});
