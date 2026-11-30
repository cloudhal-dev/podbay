// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a swipe across a line on a phone (ADR-0039). It is only a shortcut for a button the
 * line already has there, it never deletes for good, it is offered only to a finger on a phone
 * while nothing is ticked, and letting go before the threshold does nothing.
 *
 * What a browser shows (the note, Undo, a scroll, a mouse's drag) is `apps/podbay/test/e2e/swipe.spec.ts`.
 */
import { Folders, LINE_SWIPES, type LineSwipe } from "@podbay/mail/shared";
import { describe, expect, it } from "vitest";
import {
	followed,
	moveKind,
	pastThreshold,
	release,
	SWIPE_GIVE,
	SWIPE_SLOP,
	SWIPE_THRESHOLD,
	swipeDeed,
	swipeOffered,
} from "../../modules/mail/app/lib/line-swipe.ts";

describe("what a swipe does in each place, for each choice", () => {
	// For a list of each place, the deed of each choice: the line's own button of that name.
	const table: Record<string, Record<LineSwipe, string | null>> = {
		[Folders.INBOX]: { archive: "archive", delete: "delete", off: null },
		[Folders.SNOOZED]: { archive: "archive", delete: "delete", off: null },
		[Folders.SPAM]: { archive: "archive", delete: "delete", off: null },
		[Folders.DRAFT]: { archive: "archive", delete: "delete", off: null },
		// No Archive button in Archive, and none for sent mail.
		[Folders.ARCHIVE]: { archive: null, delete: "delete", off: null },
		[Folders.SENT]: { archive: null, delete: "delete", off: null },
		// In Trash the line's Delete deletes for good after asking: a swipe never does.
		[Folders.TRASH]: { archive: "archive", delete: null, off: null },
		// Scheduled's lines have no deeds.
		[Folders.SCHEDULED]: { archive: null, delete: null, off: null },
	};

	it("is the line's own button there, and nothing where the line has none", () => {
		expect(LINE_SWIPES).toEqual(["archive", "delete", "off"]);
		for (const [place, deeds] of Object.entries(table)) {
			for (const choice of LINE_SWIPES) {
				expect(swipeDeed(choice, place, place), `${place} ${choice}`).toBe(deeds[choice]);
			}
		}
	});

	it("goes by the place of the line itself in a search, which spans places", () => {
		for (const [place, deeds] of Object.entries(table)) {
			for (const choice of LINE_SWIPES) {
				expect(swipeDeed(choice, undefined, place), `search ${place} ${choice}`).toBe(
					deeds[choice],
				);
			}
		}
		// A line whose place is not known reads as the list's.
		expect(swipeDeed("delete", Folders.TRASH, undefined)).toBeNull();
		expect(swipeDeed("archive", Folders.ARCHIVE, "")).toBeNull();
	});

	it("never deletes for good: in Trash, by a list or by a line, delete does nothing", () => {
		for (const [list, place] of [
			[Folders.TRASH, Folders.TRASH],
			[undefined, Folders.TRASH],
			[Folders.TRASH, undefined],
		] as const) {
			expect(swipeDeed("delete", list, place)).toBeNull();
		}
	});
});

describe("where a swipe is offered", () => {
	const phone = { choice: "archive" as const, phone: true, pointer: "touch", ticked: 0 };

	it("is a finger on a phone while nothing is ticked", () => {
		expect(swipeOffered(phone)).toBe(true);
		expect(swipeOffered({ ...phone, choice: "delete" })).toBe(true);
	});

	it("is never a mouse or a pen, a wide screen, a ticked line, or the choice off", () => {
		expect(swipeOffered({ ...phone, pointer: "mouse" })).toBe(false);
		expect(swipeOffered({ ...phone, pointer: "pen" })).toBe(false);
		expect(swipeOffered({ ...phone, pointer: "" })).toBe(false);
		expect(swipeOffered({ ...phone, phone: false })).toBe(false);
		expect(swipeOffered({ ...phone, ticked: 1 })).toBe(false);
		expect(swipeOffered({ ...phone, ticked: 25 })).toBe(false);
		expect(swipeOffered({ ...phone, choice: "off" })).toBe(false);
	});
});

describe("the gesture", () => {
	it("is not known until the finger has moved, then a swipe only when more sideways", () => {
		expect(moveKind(0, 0)).toBeNull();
		expect(moveKind(SWIPE_SLOP - 1, SWIPE_SLOP - 1)).toBeNull();
		expect(moveKind(SWIPE_SLOP, 2)).toBe("swipe");
		expect(moveKind(-30, 10)).toBe("swipe");
		// A move that begins up or down is a scroll, and the line does not move.
		expect(moveKind(2, SWIPE_SLOP)).toBe("scroll");
		expect(moveKind(10, -30)).toBe("scroll");
		expect(moveKind(20, 20)).toBe("scroll");
	});

	it("follows the finger, and only a little where it does nothing", () => {
		expect(followed(120, "archive")).toBe(120);
		expect(followed(-120, "delete")).toBe(-120);
		expect(followed(40, null)).toBe(10);
		expect(followed(400, null)).toBe(SWIPE_GIVE);
		expect(followed(-400, null)).toBe(-SWIPE_GIVE);
	});

	it("does the deed only when let go past 40 percent of the line, either way", () => {
		expect(SWIPE_THRESHOLD).toBe(0.4);
		const width = 375;
		expect(release(150, width, "archive")).toBe("archive");
		expect(release(-150, width, "delete")).toBe("delete");
		expect(release(width, width, "archive")).toBe("archive");
	});

	it("does nothing when let go before it, or after coming back under it", () => {
		const width = 375;
		expect(release(149, width, "archive")).toBeNull();
		expect(release(-149, width, "delete")).toBeNull();
		expect(release(0, width, "archive")).toBeNull();
		// Past and back: what counts is where the line is when the finger leaves.
		expect(pastThreshold(200, width, "archive")).toBe(true);
		expect(release(100, width, "archive")).toBeNull();
	});

	it("never passes where there is no deed, or on a line with no width", () => {
		expect(pastThreshold(SWIPE_GIVE, 50, null)).toBe(false);
		expect(release(1000, 375, null)).toBeNull();
		expect(release(100, 0, "archive")).toBeNull();
	});
});
