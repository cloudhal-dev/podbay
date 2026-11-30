// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Keys a focused control acts on by itself: Enter follows a link and presses a button. A
 * shortcut on one of them must not take it from the control (#159).
 */
const CONTROL_KEYS: ReadonlySet<string> = new Set(["Enter"]);

/** A field, or text being edited: every key is the reader's text. */
function isTyping(focused: Element): boolean {
	return (
		(focused instanceof HTMLElement && focused.isContentEditable) ||
		focused.tagName === "INPUT" ||
		focused.tagName === "TEXTAREA" ||
		focused.tagName === "SELECT"
	);
}

/**
 * Whether a key pressed while `focused` has the focus is the shortcuts' to act on, and not the
 * focused control's. While the reader types, no key is. A key a control acts on by itself (Enter)
 * is the shortcuts' only when the focus is on nothing (the page itself) or on a control of their
 * own, one that `own` (a selector) names, such as a line of the list; on any other link, button
 * or control it does what that control does. Every other key is the shortcuts'.
 */
export function shortcutTakes(key: string, focused: EventTarget | null, own?: string): boolean {
	if (!(focused instanceof Element)) return true;
	if (isTyping(focused)) return false;
	if (!CONTROL_KEYS.has(key)) return true;
	const page = focused.ownerDocument;
	if (focused === page.body || focused === page.documentElement) return true;
	return own !== undefined && focused.matches(own);
}
