// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Snooze and mute (ADR-0010): what both sides need. Pure functions, held by the unit tests.
 *
 * - **Snooze** takes a conversation out of the Inbox until a time. Its messages wait in the
 *   place Snoozed, each with `snoozed_until` and `snoozed_from`; the mailbox's alarm brings
 *   them back (decisions 1 to 5).
 * - **Mute** is a mark on a conversation's messages (`muted`). A message that arrives in a
 *   muted conversation is filed in Archive instead of the Inbox, unless the mailbox's address
 *   is in its To (decisions 6 to 8).
 */
import { mailboxAddressFor } from "./inbound.ts";

/** The codes of the answers that refuse a snooze or an unsnooze. */
export const SNOOZE_CODES = {
	/** The time to come back at is not a time, or not one still to come (decision 2). */
	past: "PAST",
	/** Nothing of the conversation is in the Inbox, so there is nothing to snooze. */
	notInInbox: "NOT_IN_INBOX",
	/** Nothing of the conversation is in Snoozed. */
	notSnoozed: "NOT_SNOOZED",
} as const;

/**
 * Whether a conversation may be snoozed until `until` (decision 2): `null` when it may,
 * `past` when the time is not a time or is not still to come.
 */
export function snoozeRefusal(until: string | number, now: number): "past" | null {
	const at = typeof until === "number" ? until : Date.parse(until);
	if (!Number.isFinite(at) || at <= now) return "past";
	return null;
}

/**
 * Whether one of the mailbox's addresses, its own or an alias (ADR-0036, decision 10), is among
 * the addresses of a message's To (decision 6): a message sent to the person directly is not
 * hidden by mute. `to` is the To field as the mailbox keeps it, addresses separated by commas;
 * a `+tag` of an address of the mailbox is that address, as the envelope is read
 * (`mailboxAddressFor`).
 */
export function addressedDirectly(
	to: string | null | undefined,
	mailbox: string | readonly string[],
): boolean {
	const own = (typeof mailbox === "string" ? [mailbox] : mailbox)
		.map(mailboxAddressFor)
		.filter((one): one is string => one !== null);
	if (own.length === 0 || typeof to !== "string") return false;
	return to
		.split(",")
		.map((one) => one.trim())
		.some((one) => {
			if (one === "") return false;
			const address = mailboxAddressFor(one);
			return address !== null && own.includes(address);
		});
}

/**
 * Where a message that arrives is filed, once its conversation was matched (decision 8): the
 * place the rules of ADR-0008 chose, except that in a muted conversation a message the rules
 * left in the Inbox goes to Archive, unless it was sent to the mailbox directly. Mute changes
 * only Inbox to Archive: a rule that sends mail to Spam or Trash still does.
 */
export function placeOfArrival<P extends string>(
	place: P | "inbox",
	muted: boolean,
	direct: boolean,
): P | "inbox" | "archive" {
	return muted && !direct && place === "inbox" ? "archive" : place;
}
