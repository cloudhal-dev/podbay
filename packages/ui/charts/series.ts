// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/** What a chart of counts by day draws (ADR-0019): its series and their points. */

/** A point of a chart: the first moment of a UTC day, in milliseconds, and a count. */
export type Point = [number, number];

/** One series of a chart: its name, in the app's own words, and its points. */
export interface DailySeries {
	readonly name: string;
	readonly points: readonly Point[];
}

/** The time of a UTC day (`YYYY-MM-DD`) as a chart's axis takes it. */
export const dayTime = (day: string): number => Date.parse(`${day}T00:00:00.000Z`);
