// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Where Newer and Older lead from an open conversation, in the list it was opened from. Newer is
 * towards the top of the list in its order, Older towards its bottom, and both go on across the
 * end of a page to the page beside it, as the list's own paging does.
 */

/** The page of a list on screen, as the list asked for it. */
export interface ListPage {
	/** The lines of the page, top first. */
	ids: readonly string[];
	/** The page's number, the first is 1. */
	page: number;
	pageSize: number;
	/** How many lines the whole list has. */
	total: number;
}

/** A line of a page: its place on it, or the last line of a page not yet in hand. */
export interface Step {
	page: number;
	at: number | "last";
}

export type Way = "newer" | "older";

/**
 * The line one step from `current`, or nothing at the top of the list, at its bottom, and when
 * `current` is not on the page (then nobody knows where it stands in the list).
 */
export function stepFrom(list: ListPage, current: string, way: Way): Step | undefined {
	const position = list.ids.indexOf(current);
	if (position < 0) return undefined;
	if (way === "newer") {
		if (position > 0) return { page: list.page, at: position - 1 };
		return list.page > 1 ? { page: list.page - 1, at: "last" } : undefined;
	}
	if (position < list.ids.length - 1) return { page: list.page, at: position + 1 };
	const shown = (list.page - 1) * list.pageSize + list.ids.length;
	return shown < list.total ? { page: list.page + 1, at: 0 } : undefined;
}
