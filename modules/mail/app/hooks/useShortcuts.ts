// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useEffect, useRef } from "react";
import { m } from "../i18n/index";
import { shortcutTakes } from "../lib/shortcut-keys";
import { useDisplay } from "./useDisplay";

/** A key (`c`, `#`, `Shift+I`) or two keys pressed one after the other (`g i`), and what it does. */
export type Shortcuts = Record<string, () => void>;

/** The shortcuts shown in the help dialog, in the order a reader looks for them. */
export const SHORTCUT_HELP: { keys: string; does: string }[] = [
	{ keys: "c", does: m("Write a new message") },
	{ keys: "/", does: m("Search") },
	{ keys: "j  /  k", does: m("Next or previous conversation in the list") },
	{ keys: m("o  or  Enter"), does: m("Open the conversation") },
	{ keys: "u", does: m("Back to the list") },
	{ keys: "k  /  j", does: m("Newer or older conversation, when one is open") },
	{ keys: "r  /  a  /  f", does: m("Reply, reply to all or forward the open conversation") },
	{ keys: "x", does: m("Select the conversation") },
	{ keys: m("*  then  a  /  n"), does: m("Select all or none") },
	{ keys: "e", does: m("Archive") },
	{ keys: "]  /  [", does: m("Archive the open conversation and go to the older or newer one") },
	{ keys: "z", does: m("Undo the last move, while its note is on screen") },
	{ keys: ";  /  :", does: m("Open or fold every message of the open conversation") },
	{ keys: "#", does: m("Move to Trash") },
	{ keys: "!", does: m("Report spam") },
	{ keys: "s", does: m("Star or unstar") },
	{ keys: "Shift+I  /  Shift+U", does: m("Mark as read or unread") },
	{ keys: m("g  then  i"), does: m("Go to Inbox") },
	{ keys: m("g  then  s"), does: m("Go to Starred") },
	{ keys: m("g  then  t"), does: m("Go to Sent") },
	{ keys: m("g  then  d"), does: m("Go to Drafts") },
	{ keys: "?", does: m("Show this list") },
];

/**
 * A dialog, a confirmation or a menu is open: its keys are its own. A toast is announced as a
 * dialog that is not modal, and it must not silence the keyboard while it is on screen.
 */
const OPEN_LAYER =
	'[role="dialog"]:not([aria-modal="false"]), [role="alertdialog"]:not([aria-modal="false"]), [role="menu"]';

/** How a key press is written in a shortcut map. */
export function shortcutName(event: Pick<KeyboardEvent, "key" | "shiftKey">): string {
	if (event.key.length === 1 && /[a-z]/i.test(event.key)) {
		return event.shiftKey ? `Shift+${event.key.toUpperCase()}` : event.key.toLowerCase();
	}
	return event.key;
}

/**
 * Single-key shortcuts for the mail screens. They never fire while the reader is typing, with a
 * modifier held, or while a dialog or a menu is open, so they cannot collide with writing a message.
 * Enter is theirs only on nothing or on a control `own` names (a line of the list): on any other
 * link or button it does what that control does (`shortcutTakes`).
 */
export function useShortcuts(shortcuts: Shortcuts, enabled = true, own?: string): void {
	const latest = useRef(shortcuts);
	latest.current = shortcuts;
	// A person who turned shortcuts off types freely anywhere on the page.
	const wanted = useDisplay((state) => state.shortcuts);

	useEffect(() => {
		if (!enabled || !wanted) return;
		let prefix: string | null = null;
		let timer: ReturnType<typeof setTimeout> | undefined;

		const onKeyDown = (event: KeyboardEvent) => {
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			const name = shortcutName(event);
			if (!shortcutTakes(name, event.target, own) || document.querySelector(OPEN_LAYER)) return;
			const combined = prefix ? `${prefix} ${name}` : name;
			clearTimeout(timer);
			prefix = null;

			const action = latest.current[combined];
			if (action) {
				event.preventDefault();
				action();
				return;
			}
			// The first key of a sequence: wait a moment for the second.
			if (Object.keys(latest.current).some((keys) => keys.startsWith(`${name} `))) {
				prefix = name;
				timer = setTimeout(() => {
					prefix = null;
				}, 1200);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => {
			clearTimeout(timer);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [enabled, wanted, own]);
}
