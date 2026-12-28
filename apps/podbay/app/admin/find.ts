// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Finding and ordering rows of the administration area's lists. Pure, so every rule is a unit
 * test (`test/unit/admin-find.test.ts`).
 */

/** A text as it is compared: without case and without the marks of letters, so `sube` finds "Şube". */
export const fold = (text: string): string =>
	text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i");

/** Whether every word of what was typed is somewhere in the text. */
export function finds(typed: string, text: string): boolean {
	const within = fold(text);
	return fold(typed)
		.split(/\s+/)
		.every((word) => within.includes(word));
}

/** The rows in the order of a value of theirs, as a new list; rows of one value keep their order. */
export function ordered<T>(
	rows: readonly T[],
	by: (row: T) => string | number,
	down: boolean,
	locale?: string,
): T[] {
	const sign = down ? -1 : 1;
	return [...rows].sort((one, other) => {
		const a = by(one);
		const b = by(other);
		return (
			sign *
			(typeof a === "number" && typeof b === "number"
				? a - b
				: String(a).localeCompare(String(b), locale))
		);
	});
}
