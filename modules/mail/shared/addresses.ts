// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox answers to more than one address (ADR-0036): its own address and its aliases. What
 * both sides need of that, as pure functions held by the unit tests.
 *
 * - An alias is a second address of one mailbox: mail sent to it is filed there and the mailbox
 *   may write from it (decision 1). Every address is a row of the index's `mailbox_addresses`,
 *   whose primary key is the address, so an address is never two mailboxes' (decision 2).
 * - What an alias may be is `aliasRefusal` (decision 3).
 * - The address a message is written from is one of the mailbox's, and only those (decisions 8
 *   and 9); `startingFrom` says which one a message begins with.
 */
import { mailboxAddressFor } from "./inbound.ts";

/** Decision 3: chosen, well under the platform's 200 routing rules for a domain. */
export const ALIAS_LIMITS = {
	/** Aliases of one mailbox, its own address not counted. */
	perMailbox: 20,
} as const;

/** The codes of the answers that refuse an alias. */
export const ADDRESS_CODES = {
	/** The address is another mailbox's, its own or an alias (decision 2). */
	taken: "ADDRESS_TAKEN",
	/** The mailbox has as many aliases as it may (decision 3). */
	tooMany: "TOO_MANY_ADDRESSES",
	/** The mailbox's own address is neither removed nor changed (decision 4). */
	own: "OWN_ADDRESS",
	/** The address is not an alias of this mailbox. */
	notAlias: "NOT_AN_ALIAS",
} as const;

/** The domains this instance takes mail for, from the deployment's `DOMAINS` (decision 11). */
export function configuredDomains(domains: string | undefined): string[] {
	return (domains ?? "")
		.split(",")
		.map((d) => d.trim().toLowerCase())
		.filter(Boolean);
}

/** The domain of a canonical address. */
export const domainOf = (address: string): string => address.slice(address.indexOf("@") + 1);

/** Why an address cannot be an alias here, before the index is asked. */
export type AliasRefusal = "address" | "domain" | "not_listed";

/**
 * The canonical form of an alias that may be given (decision 3), or why not: it passes
 * `mailboxAddressFor` unchanged (lower case and trimmed, with no `+tag`, so the address routed to
 * and the address stored are one text), its domain is one of `DOMAINS`, and it is on
 * `EMAIL_ADDRESSES` when that list is set. Whether it is already an address of a mailbox is the
 * index's to say, by its primary key.
 */
export function aliasRefusal(
	raw: string,
	config: { readonly domains: readonly string[]; readonly allowed: readonly string[] },
): { alias: string } | { refused: AliasRefusal } {
	const typed = raw.trim().toLowerCase();
	const alias = mailboxAddressFor(typed);
	if (alias === null || alias !== typed) return { refused: "address" };
	if (!config.domains.includes(domainOf(alias))) return { refused: "domain" };
	const allowed = config.allowed.map((a) => a.toLowerCase());
	if (allowed.length > 0 && !allowed.includes(alias)) return { refused: "not_listed" };
	return { alias };
}

/**
 * Whether `address` is one of the mailbox's `addresses`, compared as the sender check compares
 * them: whole, after trimming and folding case. A `+tag` is not the address: a message is
 * written from an address the mailbox has, exactly.
 */
export function isAddressOf(addresses: readonly string[], address: string): boolean {
	const wanted = address.trim().toLowerCase();
	return wanted !== "" && addresses.some((one) => one.trim().toLowerCase() === wanted);
}

/**
 * The address a message being written starts from (decision 8): a draft keeps what it was saved
 * with, an answer starts from the address the answered message came to, and anything else, or
 * an address the mailbox no longer has, from the mailbox's own address. `addresses` begins with
 * the own address.
 */
export function startingFrom(
	addresses: readonly string[],
	given: { readonly draft?: string | null; readonly answered?: string | null },
): string {
	const own = addresses[0] ?? "";
	for (const candidate of [given.draft, given.answered]) {
		if (typeof candidate === "string" && isAddressOf(addresses, candidate)) {
			return candidate.trim().toLowerCase();
		}
	}
	return own;
}

/** Every address a person may see of a mailbox they are a member of: its own first (decision 7). */
export interface MailboxAddresses {
	readonly addresses: readonly string[];
}

/** What someone who manages the instance is shown of one address (decision 12). */
export interface AddressView {
	readonly address: string;
	/** The mailbox's own address, which is neither removed nor changed. */
	readonly own: boolean;
	/** Its domain is in `DOMAINS`: what the instance was told, not that it receives. */
	readonly configured: boolean;
	readonly givenAt: string;
	/** Who gave it: an account's address, or null when that account is gone or for none. */
	readonly givenBy: string | null;
	/** The day mail last arrived for it, or null for never. */
	readonly arrivedOn: string | null;
	/** The day a message last left from it, or null for never. */
	readonly leftOn: string | null;
	/** The last refusal of the sending service for a message from it, by its code. */
	readonly refused: { readonly on: string; readonly code: string } | null;
}

/** The answer of the addresses of one mailbox, for someone who manages the instance. */
export interface AddressesAnswer {
	readonly mailbox: string;
	readonly addresses: readonly AddressView[];
	/** How many aliases a mailbox may have. */
	readonly limit: number;
	/**
	 * Whether the caller is a member of the mailbox. Only a member is told what the instance has
	 * seen of its addresses (`arrivedOn`, `leftOn`, `refused`): for anyone else they are `null`,
	 * since when a mailbox received and sent is a fact about its mail (managing is not reading).
	 */
	readonly observed: boolean;
}

/** The answer of an alias given: whether it was another mailbox's before (question 3). */
export interface AliasGiven {
	readonly address: string;
	readonly wasAnothers: boolean;
}
