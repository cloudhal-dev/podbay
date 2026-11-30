// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Inbound routing. A message is filed by its SMTP envelope recipient, never by the `To:` header:
 * the header is written by the sender, is absent for Bcc, and names the list for list mail.
 */

/** The part of an inbound message that routing needs. `ForwardableEmailMessage` satisfies it. */
export interface InboundEnvelope {
	/** Envelope sender (MAIL FROM). */
	readonly from: string;
	/** Envelope recipient (RCPT TO). */
	readonly to: string;
	/** The header fields of the message, as the platform gives them. */
	readonly headers?: Headers;
	readonly raw: ReadableStream;
	readonly rawSize: number;
	setReject(reason: string): void;
}

const LOCAL_PART = /^[a-z0-9][a-z0-9._%-]*$/;
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * The mailbox address an envelope recipient is delivered to: lower-cased, with a `+tag`
 * (subaddress, RFC 5233) removed. Returns null for anything that is not a plain address, so a
 * crafted recipient can never become part of a storage key.
 */
export function mailboxAddressFor(envelopeTo: string): string | null {
	const address = envelopeTo.trim().toLowerCase();
	if (address.length === 0 || address.length > 254) return null;
	const at = address.lastIndexOf("@");
	if (at <= 0 || at !== address.indexOf("@")) return null;
	const domain = address.slice(at + 1);
	const plus = address.indexOf("+");
	const local = plus > 0 && plus < at ? address.slice(0, plus) : address.slice(0, at);
	if (local.length > 64 || !LOCAL_PART.test(local) || !DOMAIN.test(domain)) return null;
	return `${local}@${domain}`;
}

export type InboundDecision<T> =
	| {
			readonly deliver: true;
			/**
			 * The address the envelope recipient was delivered to, lower case and without its tag:
			 * the mailbox's own address or one of its aliases (ADR-0036, decision 4).
			 */
			readonly address: string;
			/** The mailbox the index's row for that address names. */
			readonly mailbox: T;
	  }
	| { readonly deliver: false; readonly reason: string };

/**
 * Decide where an envelope recipient goes, before the message body is read.
 * `allowed` is the optional allow-list from configuration; `lookup` asks the index which
 * mailbox has an address, as its own or as an alias (`mailbox_addresses`, ADR-0036), and gives
 * that mailbox's row or `null`. A `+tag` of an alias is the alias, as for the own address.
 * Nothing of a header is read here: the `To:` field never picks a mailbox.
 */
export async function routeInbound<T>(
	envelopeTo: string,
	allowed: readonly string[],
	lookup: (address: string) => Promise<T | null>,
): Promise<InboundDecision<T>> {
	const address = mailboxAddressFor(envelopeTo);
	if (address === null) return { deliver: false, reason: "Invalid recipient address" };
	const allowList = allowed.map((a) => a.toLowerCase());
	if (allowList.length > 0 && !allowList.includes(address)) {
		return { deliver: false, reason: "Unknown recipient" };
	}
	const mailbox = await lookup(address);
	if (mailbox === null) return { deliver: false, reason: "Unknown recipient" };
	return { deliver: true, address, mailbox };
}
