// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The words for the names of the text style's table (ADR-0043, `modules/mail/shared/text-style.ts`),
 * shared by the formatting bar and the settings so both say the same. `default` has no word here:
 * each place says it in its own ("Usual font" on the bar, "Default" in the settings).
 */
import type { TextColour, TextFont, TextSize } from "../../shared/index";
import { m } from "../i18n/index";

export const FONT_WORDS: Record<Exclude<TextFont, "default">, string> = {
	sans: m("Sans serif"),
	serif: m("Serif"),
	fixed: m("Fixed width"),
	wide: m("Wide"),
	narrow: m("Narrow"),
};

export const SIZE_WORDS: Record<Exclude<TextSize, "default">, string> = {
	small: m("Small"),
	large: m("Large"),
	huge: m("Huge"),
};

export const COLOUR_WORDS: Record<Exclude<TextColour, "default">, string> = {
	grey: m("Grey"),
	red: m("Red"),
	orange: m("Orange"),
	green: m("Green"),
	teal: m("Teal"),
	blue: m("Blue"),
	purple: m("Purple"),
};
