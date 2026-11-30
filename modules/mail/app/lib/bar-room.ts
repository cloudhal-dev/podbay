// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How much of a bar of buttons stands in its one row. A bar never breaks onto a second row,
 * where it would take room from what it is above (the text of a message): what does not fit
 * goes, from the end, into one More menu at the right. Pure, so the arithmetic is tested apart
 * from any screen; the screen measures and hands in the widths.
 */

/** One entry of a bar: how wide it stands, and whether it only separates groups. */
export interface BarEntry {
	readonly width: number;
	/** A line between groups: it is never left standing last, before More. */
	readonly separator?: boolean;
}

/**
 * How many entries of `entries`, from the first, stand in the row. All of them when they fit in
 * `room`; otherwise as many as fit beside a More button `more` wide, without a separator left
 * last. `between` is the space the row leaves between two of its children.
 */
export function entriesInRow(
	entries: readonly BarEntry[],
	room: number,
	more: number,
	between: number,
): number {
	const width = (count: number, after: number) => {
		let sum = after;
		for (let index = 0; index < count; index++) sum += entries[index]?.width ?? 0;
		const children = count + (after > 0 ? 1 : 0);
		return sum + between * Math.max(0, children - 1);
	};
	if (width(entries.length, 0) <= room) return entries.length;
	let count = entries.length - 1;
	while (count > 0 && width(count, more) > room) count--;
	while (count > 0 && entries[count - 1]?.separator) count--;
	return count;
}
