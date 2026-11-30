// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The days figures are counted by (ADR-0019): the last thirty days, by UTC, today the last of
 * them. The instance's figures (the shell) and a mailbox's (mail) are counted over the same
 * days, so the app can lay them side by side and sum them.
 */

/** How many days a figure by day covers. */
export const FIGURE_DAYS = 30;

const DAY_MS = 86_400_000;

/** A UTC day as figures name it: `YYYY-MM-DD`. */
export type Day = string;

/** The UTC day of a time in milliseconds. */
export function dayOf(ms: number): Day {
	return new Date(ms).toISOString().slice(0, 10);
}

/** The last `count` UTC days up to the day of `now`, oldest first. */
export function lastDays(now: number, count: number = FIGURE_DAYS): Day[] {
	const today = Date.parse(`${dayOf(now)}T00:00:00.000Z`);
	return Array.from({ length: count }, (_, index) => dayOf(today - (count - 1 - index) * DAY_MS));
}

/**
 * The window of those days as stored times compare: from the first moment of the first day,
 * and before the first moment of the day after the last. Times are ISO strings in UTC
 * (`toISOString()`), which compare as text in the order of time.
 */
export function windowOf(days: readonly Day[]): { from: string; until: string } {
	const first = days[0] ?? dayOf(Date.now());
	const last = days.at(-1) ?? first;
	return {
		from: `${first}T00:00:00.000Z`,
		until: new Date(Date.parse(`${last}T00:00:00.000Z`) + DAY_MS).toISOString(),
	};
}

/** Whether a value is a UTC day as figures name it. */
export function isDay(value: unknown): value is Day {
	return (
		typeof value === "string" &&
		/^\d{4}-\d{2}-\d{2}$/.test(value) &&
		dayOf(Date.parse(`${value}T00:00:00.000Z`)) === value
	);
}
