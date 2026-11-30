// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Figures as the screens put them together (ADR-0019, decision 3). The Worker never reads more
 * than one mailbox in a request: the Overview asks each mailbox the viewer is a member of for its
 * own figures and sums them here, up to `SUM_BOUND` mailboxes; past that it sums nothing and
 * each mailbox's figures stay on its own page. Pure functions, so every rule is a unit test
 * (`test/unit/figures-sum.test.ts`).
 */
import type { MailboxDay, MailboxFigures } from "@podbay/mail/shared";
import type { ActivityDay } from "shared/figures";

/** The most mailboxes the Overview asks for figures and sums. */
export const SUM_BOUND = 20;

/** A point of a chart: the first moment of a UTC day, in milliseconds, and a count. */
export type Point = [number, number];

/** One series of a chart: its name, in the app's own words, and its points. */
export interface DailySeries {
	readonly name: string;
	readonly points: readonly Point[];
}

/** The time of a UTC day (`YYYY-MM-DD`) as a chart's axis takes it. */
export const dayTime = (day: string): number => Date.parse(`${day}T00:00:00.000Z`);

/**
 * Which of the viewer's mailboxes the Overview sums: the ones they are a member of, when there
 * are at most `SUM_BOUND`; none when there are more, and `over` says so.
 */
export function mailboxesToSum(mailboxes: readonly { address: string; role: string | null }[]): {
	addresses: string[];
	over: boolean;
} {
	const theirs = mailboxes.filter((one) => one.role !== null).map((one) => one.address);
	return theirs.length > SUM_BOUND
		? { addresses: [], over: true }
		: { addresses: theirs, over: false };
}

/**
 * The sum of several mailboxes' figures, day by day. Answers asked a moment apart can straddle
 * midnight, so the days are joined by name and the last thirty of them kept. Null when there is
 * nothing to sum.
 */
export function sumFigures(list: readonly MailboxFigures[]): MailboxFigures | null {
	if (list.length === 0) return null;
	const byDay = new Map<string, { arrived: number; sent: number; automatic: number }>();
	let length = 0;
	for (const figures of list) {
		length = Math.max(length, figures.days.length);
		for (const one of figures.days) {
			const sum = byDay.get(one.day) ?? { arrived: 0, sent: 0, automatic: 0 };
			sum.arrived += one.arrived;
			sum.sent += one.sent;
			sum.automatic += one.automatic;
			byDay.set(one.day, sum);
		}
	}
	const days = [...byDay.keys()]
		.sort()
		.slice(-length)
		.map(
			(day): MailboxDay => ({ day, ...(byDay.get(day) ?? { arrived: 0, sent: 0, automatic: 0 }) }),
		);
	return {
		days,
		waiting: list.reduce((total, one) => total + one.waiting, 0),
		notSent: list.reduce((total, one) => total + one.notSent, 0),
	};
}

/** The total of one figure over the days. */
export function totalOf(
	days: readonly MailboxDay[],
	figure: "arrived" | "sent" | "automatic",
): number {
	return days.reduce((total, one) => total + one[figure], 0);
}

/** One figure of the days as points of a chart. */
export function pointsOf(days: readonly MailboxDay[], figure: "arrived" | "sent"): Point[] {
	return days.map((one) => [dayTime(one.day), one[figure]]);
}

/** How many entries of the instance's activity a day has, of every counted kind. */
export function activityOfDay(day: ActivityDay): number {
	return Object.values(day.counts).reduce((total, count) => total + (count ?? 0), 0);
}

/** The instance's activity as points of a chart. */
export function activityPoints(days: readonly ActivityDay[]): Point[] {
	return days.map((one) => [dayTime(one.day), activityOfDay(one)]);
}

/** The instance's activity over the days, by kind, the largest first; kinds with none left out. */
export function activityByKind(days: readonly ActivityDay[]): [string, number][] {
	const totals = new Map<string, number>();
	for (const one of days) {
		for (const [kind, count] of Object.entries(one.counts)) {
			totals.set(kind, (totals.get(kind) ?? 0) + (count ?? 0));
		}
	}
	return [...totals.entries()]
		.filter(([, count]) => count > 0)
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
