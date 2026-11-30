// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { splitEmailList } from "~/lib/utils";

/** What an answer to all is made from: the answered message's sender and recipients. */
interface Answered {
	sender: string;
	recipient: string;
	cc?: string | null;
}

function appendUniqueAddress(
	addresses: string[],
	seen: Set<string>,
	address: string,
	exclude: ReadonlySet<string>,
) {
	const trimmed = address.trim();
	if (!trimmed) return;

	const normalized = trimmed.toLowerCase();
	if (exclude.has(normalized) || seen.has(normalized)) return;

	seen.add(normalized);
	addresses.push(trimmed);
}

/**
 * The recipients of an answer to all: the sender and the recipients of the answered message in
 * To, its Cc in Cc, each once, and none of the mailbox's own addresses, its aliases included
 * (ADR-0036): a mailbox does not write to itself.
 */
export function buildReplyAllFields(original: Answered, ownAddresses: readonly string[] = []) {
	const exclude = new Set(ownAddresses.map((one) => one.trim().toLowerCase()));
	const toRecipients: string[] = [];
	const toSeen = new Set<string>();
	appendUniqueAddress(toRecipients, toSeen, original.sender, exclude);

	for (const recipient of splitEmailList(original.recipient)) {
		appendUniqueAddress(toRecipients, toSeen, recipient, exclude);
	}

	const ccRecipients: string[] = [];
	const ccSeen = new Set<string>();
	for (const recipient of splitEmailList(original.cc ?? "")) {
		const normalized = recipient.toLowerCase();
		if (exclude.has(normalized) || toSeen.has(normalized) || ccSeen.has(normalized)) {
			continue;
		}
		ccSeen.add(normalized);
		ccRecipients.push(recipient);
	}

	return {
		to: toRecipients.join(", "),
		cc: ccRecipients.join(", "),
		showCcBcc: ccRecipients.length > 0,
	};
}
