// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { ReadingPane } from "../../shared/index";
import { t } from "../i18n/index";

/**
 * What a reading pane needs of the screen, in CSS pixels (#52). Beside the list it needs width;
 * under the list it needs height more than width. A screen without that room opens a
 * conversation in place of the list, whatever was chosen, so a choice that cannot apply there
 * is not offered as if it could.
 */
export const PANE_NEEDS = {
	right: { width: 1024, height: 0 },
	below: { width: 768, height: 640 },
} as const;

/** Whether a pane fits a screen of this size. In place of the list always does. */
export function paneFits(pane: ReadingPane, width: number, height: number): boolean {
	if (pane === "none") return true;
	const needs = PANE_NEEDS[pane];
	return width >= needs.width && height >= needs.height;
}

/** Why a pane that does not fit a screen of this size is not offered; `null` when both fit. */
export function paneRefusal(width: number, height: number): string | null {
	const right = paneFits("right", width, height);
	const below = paneFits("below", width, height);
	if (right && below) return null;
	if (!right && !below) {
		return t(
			"This screen has no room for a reading pane, so a conversation opens in place of the list.",
		);
	}
	if (!right) {
		return t("A pane beside the list needs a screen at least {width} pixels wide.", {
			width: PANE_NEEDS.right.width,
		});
	}
	return t(
		"A pane under the list needs a screen at least {width} pixels wide and {height} pixels tall.",
		{ width: PANE_NEEDS.below.width, height: PANE_NEEDS.below.height },
	);
}
