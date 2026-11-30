// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Which mailbox a page shows, read from its address, and whether it is a given one. A mailbox is
 * named by its address, which holds an `@`: in the page's address it may stand as `%40` or as
 * `@`, and an address is the same in any case. A message put aside is opened again only on a
 * page of its own mailbox (ADR-0038), so the two are compared as addresses, never as the text
 * one part of the app happened to hold.
 */

/** The mailbox a page's path shows, decoded, or `null` on a page outside any mailbox. */
export function mailboxOfPath(pathname: string): string | null {
	const match = /^\/mailbox\/([^/]+)(?:\/|$)/.exec(pathname);
	if (match === null) return null;
	const segment = match[1] ?? "";
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

/** An address as it is compared: decoded, trimmed, in lower case. */
function addressOf(mailbox: string): string {
	let decoded = mailbox;
	try {
		decoded = decodeURIComponent(mailbox);
	} catch {
		// Not encoded, or not validly: compared as it is.
	}
	return decoded.trim().toLowerCase();
}

/** Whether two names of a mailbox, each decoded or not, name the same one. */
export function sameMailbox(a: string | null | undefined, b: string | null | undefined): boolean {
	if (!a || !b) return false;
	return addressOf(a) === addressOf(b);
}
