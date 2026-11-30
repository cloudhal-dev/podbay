// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The instance's activity as the Overview draws it (ADR-0019, decision 3): the audit log's
 * entries of each day, counted by kind. Pure functions, so every rule is a unit test
 * (`test/unit/figures.test.ts`). A mailbox's own figures are mail's (`@podbay/mail/app`).
 */
import { dayTime, type Point } from "@podbay/ui/charts/series";
import type { ActivityDay } from "shared/figures";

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
