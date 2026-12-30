// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Trusted senders (ADR-0035): what both sides need. Pure, held by the unit tests.
 *
 * - **A trusted sender is one whole address** (decision 1), in lower case: the `From` address
 *   the row of a message keeps. Never a domain, a name or the envelope sender.
 * - **Its mail is trusted only when the platform proved it** (decision 2). DMARC proves a domain
 *   and not a person (RFC 7489), and anyone can write a listed address into `From`, so being on
 *   the list is half of it: the other half is the domain the platform wrote `dmarc=pass` for
 *   (`provenDomainOf` in `modules/mail/worker/lib/original.ts`), which must be the address's own.
 *   Without it the message is filed as if the list did not exist.
 * - **It overrides a blocked domain and nothing else** (decisions 3 and 4): not a blocked address
 *   (an address is never on both lists), a filter, a phishing mark, remote images, the rules for
 *   attachments, or what the automatic reply refuses.
 */
import { isAddress } from "./rules.ts";

/** At most this many addresses in one mailbox, as blocked senders (decision 9). */
export const TRUSTED_SENDER_LIMIT = 500;

/** The characters of an address a request may name, as the block list takes. */
const ADDRESS_LENGTH = 320;

/** The codes the routes of this record answer with. */
export const TRUSTED_SENDER_CODES = {
	/** The list holds `TRUSTED_SENDER_LIMIT` addresses already. */
	limit: "TRUSTED_SENDERS_LIMIT",
	/** The address is not on the list. */
	notListed: "NOT_A_TRUSTED_SENDER",
	/** An address is never trusted and blocked: it is taken off the other list first. */
	both: "TRUSTED_AND_BLOCKED",
} as const;

/** An address whose proven mail is trusted. */
export interface TrustedSender {
	sender: string;
	created_at: string;
}

/** What `GET …/trusted-senders` answers: the list, in the order of the addresses. */
export interface TrustedSendersAnswer {
	senders: TrustedSender[];
}

/** One form of an address, lower case: the form the row of a message keeps its sender in. */
const fold = (text: string): string => text.normalize("NFC").toLowerCase();

/**
 * The address a person gave, as it is stored, or `null` when it is not one whole address. A
 * domain, in either form (`example.com`, `@example.com`), is refused (decision 1).
 */
export function trustedSenderOf(raw: unknown): string | null {
	if (typeof raw !== "string" || raw.length > ADDRESS_LENGTH) return null;
	const address = fold(raw.trim());
	return isAddress(address) ? address : null;
}

/** Whether the platform proved the domain of this address: `proven` is that domain, exactly. */
export function isProven(sender: unknown, proven: string | null): boolean {
	const address = trustedSenderOf(sender);
	if (address === null || proven === null || proven === "") return false;
	return address.slice(address.lastIndexOf("@") + 1) === fold(proven);
}

/**
 * Whether a message is from a trusted sender (decision 2): its `From` address is on the list,
 * exactly, and the platform proved the domain of that address. `proven` is the domain the
 * platform's statement about this message says passed DMARC, or `null` when it proved none.
 */
export function trustedFor(
	list: readonly string[],
	sender: unknown,
	proven: string | null,
): boolean {
	const address = trustedSenderOf(sender);
	return address !== null && isProven(address, proven) && list.some((one) => one === address);
}
