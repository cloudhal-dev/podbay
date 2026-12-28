// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What this browser kept for a mailbox under its address, from before a page and the API named a
 * mailbox by its id (ADR-0049, decision 9): past searches, folded labels, and the unsent mail a
 * person was told of. An entry moves to the id once, and the one under the address is removed.
 */
import { foldedKey } from "../hooks/useFoldedLabels";
import { type PastStore, pastKey } from "./past-searches";
import { toldKey } from "./unsent-told";

/** Whether a key is one of these entries, named by an address: an id has no `@`. */
const underAnAddress = (key: string): boolean =>
	(key.startsWith(foldedKey("")) || key.startsWith(toldKey("")) || key.startsWith(PAST)) &&
	/@|%40/.test(key);
const PAST = "podbay.searches/";

/** Whether anything is still kept under an address. Read before a mailbox is drawn. */
export function keptUnderAddresses(store?: PastStore): boolean {
	try {
		const kept = store ?? window.localStorage;
		for (let at = 0; at < kept.length; at += 1) if (underAnAddress(kept.key(at) ?? "")) return true;
	} catch {
		// Blocked storage keeps nothing, so nothing moves.
	}
	return false;
}

/** Moves what one account's browser kept for these mailboxes from their addresses to their ids. */
export function moveToIds(
	accountId: string,
	mailboxes: readonly { readonly id: string; readonly address: string }[],
	store?: PastStore,
): void {
	try {
		const kept = store ?? window.localStorage;
		for (const { id, address } of mailboxes) {
			for (const key of [foldedKey, toldKey, (box: string) => pastKey(accountId, box)]) {
				const saved = kept.getItem(key(address));
				if (saved === null) continue;
				if (kept.getItem(key(id)) === null) kept.setItem(key(id), saved);
				kept.removeItem(key(address));
			}
		}
	} catch {
		// Blocked storage: these are conveniences, and the person starts without them.
	}
}
