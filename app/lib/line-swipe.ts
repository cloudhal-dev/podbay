// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A swipe across a line of a list, on a phone (ADR-0039). It is only a shortcut: it does what a
 * button of the line already does there, through the same request, with the same note and Undo,
 * and every deed it does stays reachable without it. The rules are pure functions here, so each
 * is a unit test (`test/unit/line-swipe.test.ts`); `SwipeLine.tsx` follows the finger.
 */
import { Folders, type LineSwipe } from "@podbay/mail/shared";

/** What a swipe can do: archive a line or move it to Trash. Never delete for good. */
export type SwipeDeed = "archive" | "delete";

/** How far across the line the finger must go for the deed: 40 percent of its width. */
export const SWIPE_THRESHOLD = 0.4;
/** How far a finger moves before it is told whether it swipes or scrolls, in pixels. */
export const SWIPE_SLOP = 10;
/** How far the line follows a finger where a swipe does nothing, in pixels. */
export const SWIPE_GIVE = 24;

/**
 * The deed a swipe does on a line, or `null` for none (decision 4): exactly what the line's
 * own button of that name does there. `list` is the place the list shows (none for a search),
 * `place` the place of the line itself.
 *
 * - **Archive** where the line has an Archive button: not in Archive, and not for sent mail.
 * - **Delete** moves to Trash, a draft included, and does nothing in Trash: a swipe never
 *   deletes for good and never asks.
 * - Nothing in Scheduled, whose lines have no deeds, and nothing when the person chose `off`.
 */
export function swipeDeed(
	choice: LineSwipe,
	list: string | undefined,
	place: string | undefined,
): SwipeDeed | null {
	const where = place || list;
	if (choice === "off") return null;
	if (list === Folders.SCHEDULED || where === Folders.SCHEDULED) return null;
	if (choice === "archive") {
		const hasArchive =
			list !== Folders.ARCHIVE &&
			list !== Folders.SENT &&
			where !== Folders.ARCHIVE &&
			where !== Folders.SENT;
		return hasArchive ? "archive" : null;
	}
	return list === Folders.TRASH || where === Folders.TRASH ? null : "delete";
}

/**
 * Whether a swipe is offered at all (decision 3): on a phone, to a finger, and not while a line
 * is ticked, when the toolbar acts and a swipe could not say whether it means one line or all.
 * A mouse and a pen keep the line's drag.
 */
export function swipeOffered(input: {
	choice: LineSwipe;
	phone: boolean;
	pointer: string;
	ticked: number;
}): boolean {
	return input.choice !== "off" && input.phone && input.pointer === "touch" && input.ticked === 0;
}

/**
 * Whether a move that began is a swipe, a scroll, or not yet known (decision 5). A move that is
 * more up or down than sideways is a scroll, and the line does not move.
 */
export function moveKind(dx: number, dy: number): "swipe" | "scroll" | null {
	if (Math.abs(dx) < SWIPE_SLOP && Math.abs(dy) < SWIPE_SLOP) return null;
	return Math.abs(dx) > Math.abs(dy) ? "swipe" : "scroll";
}

/**
 * How far the line is drawn from its place for a finger `dx` from where it began. Where the
 * swipe does nothing it follows a little and no further, so it can only come back.
 */
export function followed(dx: number, deed: SwipeDeed | null): number {
	if (deed !== null) return dx;
	return Math.sign(dx) * Math.min(Math.abs(dx) / 4, SWIPE_GIVE);
}

/** Whether the line is far enough across for the deed, so that letting go does it. */
export function pastThreshold(offset: number, width: number, deed: SwipeDeed | null): boolean {
	return deed !== null && width > 0 && Math.abs(offset) >= width * SWIPE_THRESHOLD;
}

/**
 * What letting go does: the deed when the line is past the threshold, and otherwise the line
 * comes back and nothing is done (Pointer Cancellation). Coming back under the threshold before
 * letting go is the same as never passing it.
 */
export function release(offset: number, width: number, deed: SwipeDeed | null): SwipeDeed | null {
	return pastThreshold(offset, width, deed) ? deed : null;
}
