// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useState } from "react";

/** One list for each mailbox: the ids of the labels folded in its rail. */
export const foldedKey = (mailboxId: string) => `podbay.folded.${mailboxId}`;

/** The labels the reader left folded last time. A convenience kept in this browser only. */
function foldedBefore(mailboxId: string): ReadonlySet<string> {
	try {
		const saved: unknown = JSON.parse(window.localStorage.getItem(foldedKey(mailboxId)) ?? "[]");
		return new Set(
			Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [],
		);
	} catch {
		return new Set();
	}
}

function rememberFolded(mailboxId: string, folded: ReadonlySet<string>): void {
	try {
		if (folded.size === 0) window.localStorage.removeItem(foldedKey(mailboxId));
		else window.localStorage.setItem(foldedKey(mailboxId), JSON.stringify([...folded]));
	} catch {
		// Private windows and blocked storage: the tree simply opens unfolded next time.
	}
}

/**
 * Which labels of a mailbox's rail are folded, remembered in this browser only, as the rail's
 * collapsed state is. A label is named by its id, so a renamed label stays folded; what is kept
 * is only what the mailbox still has.
 */
export function useFoldedLabels(mailboxId: string, labelIds: readonly string[]) {
	const [state, setState] = useState(() => ({ mailboxId, folded: foldedBefore(mailboxId) }));
	const folded = state.mailboxId === mailboxId ? state.folded : foldedBefore(mailboxId);

	function toggle(id: string) {
		const next = new Set([...folded].filter((one) => labelIds.includes(one)));
		if (folded.has(id)) next.delete(id);
		else next.add(id);
		rememberFolded(mailboxId, next);
		setState({ mailboxId, folded: next });
	}

	return { isFolded: (id: string) => folded.has(id), toggle };
}
