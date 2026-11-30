// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Which reading panes a screen has room for (#52): what the Display menu and the settings offer,
 * and what `useSplit` opens. A pane a screen cannot hold is not offered as if it could.
 */
import { describe, expect, it } from "vitest";
import { PANE_NEEDS, paneFits, paneRefusal } from "../../modules/mail/app/lib/reading-pane.ts";

const panes = (width: number, height: number) =>
	(["none", "right", "below"] as const).filter((pane) => paneFits(pane, width, height));

describe("the reading panes a screen has room for", () => {
	it("a phone, upright or on its side, has room for neither pane", () => {
		expect(panes(375, 667)).toEqual(["none"]);
		expect(panes(375, 812)).toEqual(["none"]);
		expect(panes(812, 375)).toEqual(["none"]);
	});

	it("a laptop has room for both", () => {
		expect(panes(1280, 800)).toEqual(["none", "right", "below"]);
		expect(panes(1024, 640)).toEqual(["none", "right", "below"]);
	});

	it("beside the list needs width, under the list needs height as well", () => {
		// A tablet held upright: tall enough, not wide enough.
		expect(panes(768, 1024)).toEqual(["none", "below"]);
		// A wide window that is short.
		expect(panes(1280, 600)).toEqual(["none", "right"]);
		// Neither, one pixel short of each.
		expect(panes(1023, 639)).toEqual(["none"]);
		expect(panes(767, 1024)).toEqual(["none"]);
	});

	it("are the sizes the reading pane always needed", () => {
		expect(PANE_NEEDS).toEqual({
			right: { width: 1024, height: 0 },
			below: { width: 768, height: 640 },
		});
	});
});

describe("why a pane is not offered", () => {
	it("is said once for a screen that has room for neither", () => {
		expect(paneRefusal(375, 667)).toBe(
			"This screen has no room for a reading pane, so a conversation opens in place of the list.",
		);
	});

	it("names the pane that does not fit, and the room it needs", () => {
		expect(paneRefusal(768, 1024)).toBe(
			"A pane beside the list needs a screen at least 1024 pixels wide.",
		);
		expect(paneRefusal(1280, 600)).toBe(
			"A pane under the list needs a screen at least 768 pixels wide and 640 pixels tall.",
		);
	});

	it("is nothing where both fit", () => {
		expect(paneRefusal(1280, 800)).toBeNull();
	});
});
