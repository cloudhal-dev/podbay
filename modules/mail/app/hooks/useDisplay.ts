// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The person's choices as mail's screens read them, and what mail reads of the screen's size.
 * The choices themselves are the shell's store (ADR-0012), handed to mail with its other parts
 * (`../host.ts`); their values and defaults are mail's own table (`MAIL_CHOICES`) and the two
 * that belong to no module (`@podbay/contract/choices`).
 */
import { useSyncExternalStore } from "react";
import type { ReadingPane } from "../../shared/index";
import { useDisplay } from "../host";
import { paneFits, paneRefusal } from "../lib/reading-pane";

export {
	AFTER_FILING,
	type AfterFiling,
	DEFAULT_REPLIES,
	DENSITIES,
	type DefaultReply,
	type Density,
	LIST_ORDERS,
	type ListOrder,
	PAGE_SIZES,
	type PageSize,
	READING_PANES,
	type ReadingPane,
} from "../../shared/index";
export { type DisplayStore, type MailDisplay, useDisplay } from "../host";

/** Whether the screen is of a size, kept up to date as the window changes. */
function useRoom(media: string): boolean {
	return useSyncExternalStore(
		(notify) => {
			const query = window.matchMedia(media);
			query.addEventListener("change", notify);
			return () => query.removeEventListener("change", notify);
		},
		() => window.matchMedia(media).matches,
		() => false,
	);
}

/**
 * Whether the screen is a phone's: below `md` (768px), where the rail slides over the mail and
 * a small control needs room for a finger (#52). The same width as Tailwind's `max-md:`.
 */
export function usePhone(): boolean {
	return !useRoom("(min-width: 768px)");
}

/** Something read from the size of the screen, kept up to date as the window changes. */
function useScreen<T extends string | boolean | null>(
	read: (width: number, height: number) => T,
): T {
	return useSyncExternalStore(
		(notify) => {
			window.addEventListener("resize", notify);
			return () => window.removeEventListener("resize", notify);
		},
		() => read(window.innerWidth, window.innerHeight),
		() => read(0, 0),
	);
}

/** Whether this screen has room for a reading pane (`paneFits` in `~/lib/reading-pane`). */
export function usePaneFits(pane: ReadingPane): boolean {
	return useScreen((width, height) => paneFits(pane, width, height));
}

/** Why a reading pane this screen has no room for is not offered; `null` when both fit. */
export function usePaneRefusal(): string | null {
	return useScreen(paneRefusal);
}

/**
 * Where a conversation opens with the list still on screen: beside it or under it, when the
 * reader chose that and the screen has room. `null` when a conversation replaces the list.
 */
export function useSplit(): "right" | "below" | null {
	const pane = useDisplay((state) => state.readingPane);
	const fits = usePaneFits(pane);
	return pane !== "none" && fits ? pane : null;
}
