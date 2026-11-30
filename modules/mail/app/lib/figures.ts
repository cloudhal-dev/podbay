// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { dayTime, type Point } from "@podbay/ui/charts/series";
/**
 * Figures as the screens put them together (ADR-0019, decision 3). The Worker never reads more
 * than one mailbox in a request: the Overview asks each mailbox the viewer is a member of for its
 * own figures and sums them here, up to `SUM_BOUND` mailboxes; past that it sums nothing and
 * each mailbox's figures stay on its own page. Pure functions, so every rule is a unit test
 * (`test/unit/figures-sum.test.ts`).
 */
import type { MailboxCounts, MailboxDay } from "../../shared/index";

/** The most mailboxes the Overview asks for figures and sums. */
export const SUM_BOUND = 20;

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
export function sumFigures(list: readonly MailboxCounts[]): MailboxCounts | null {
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
