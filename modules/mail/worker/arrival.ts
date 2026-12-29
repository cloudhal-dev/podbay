// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { errorFields, type Lines } from "@podbay/platform/log";
/**
 * A message arrives (ADR-0015, decision 5; ADR-0030, decision 4). The steps, in this order and
 * no other:
 *
 *   a  the mailbox is picked by the envelope recipient; an unknown one is rejected;
 *   b  a declared size that is not between 1 byte and 25 MiB is refused; nothing is read;
 *      a mailbox that is refusing new mail (from 95 percent of the instance's limit, or full)
 *      refuses it at step c, before its row, with the reason "Mailbox full" (ADR-0027);
 *   c  a row for the arrival is written in the mailbox: id, key, size, envelope sender, time,
 *      the platform's statement, and the time it rings again if nothing files it;
 *   d  the bytes are stored under that key, all of them, exactly as they came;
 *
 * and then the mailbox is told (`arrived`), which sends the arrival's pointer to the inbound
 * queue. The queue's consumer parses and files it (`./filing.ts`, steps e to g): this handler
 * never parses, files, writes files or takes up an arrival that was left half done.
 *
 * Step d is the line. Before the original is stored a failure removes what was written and
 * the handler throws: Podbay has not taken the message. After it the handler neither throws
 * nor rejects: Podbay has the message, and what the queue does not file the mailbox's alarm
 * rings for again. The sending server is answered once the mailbox was told, never before the
 * original is stored.
 *
 * A row always comes before the object it names (c before d), so nothing is ever in the bucket
 * that no row of the mailbox names.
 *
 * No line is written here: the platform adds the event's fields to a handler's lines, and this
 * event names the sender and the recipient. Each is handed to `lines`, which writes it in an
 * event of its own (rule S7, #282; `pnpm static inbound`).
 */
import { type InboundEnvelope, routeInbound } from "../shared/inbound";
import { MAX_ORIGINAL_BYTES } from "../shared/original";
import { FULL_REASON, isFullError } from "../shared/storage";
import type { MailEnv as Env } from "./env";
import { ensureOwnAddress, mailboxOfAddress, noteArrived } from "./lib/addresses";
import { type MailboxName, mailboxStub } from "./lib/mailbox-rpc";
import { platformStatement } from "./lib/original";
import { readStorageLimit } from "./lib/room";
import { newRawKey } from "./lib/storage-keys";

/** The envelope sender is the sender's text: it is kept as text, and not much of it. */
const MAX_ENVELOPE_FROM = 320;

/**
 * Reads a stream of a declared size into memory. A stream that gives more or fewer bytes has
 * failed: a part of a message is never kept as if it were the whole.
 */
async function readExactly(stream: ReadableStream, size: number): Promise<Uint8Array> {
	const result = new Uint8Array(size);
	let read = 0;
	const reader = stream.getReader();
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		const chunk = value as Uint8Array;
		if (read + chunk.length > size) {
			await reader.cancel().catch(() => undefined);
			throw new Error("The message is longer than its declared size");
		}
		result.set(chunk, read);
		read += chunk.length;
	}
	if (read !== size) throw new Error("The message is shorter than its declared size");
	return result;
}

export async function receiveEmail(event: InboundEnvelope, env: Env, lines: Lines): Promise<void> {
	// a. Route by the envelope recipient, before the body is read. The `To:` header is the
	// sender's text: it is missing for Bcc and names the list for list mail. The recipient may be
	// the mailbox's own address or one of its aliases (ADR-0036, decision 4): either only picks a
	// row of the index, and the mailbox's objects and its keys are reached from that row alone,
	// never from the address the message came to.
	const decision = await routeInbound<MailboxName>(
		event.to,
		(env.EMAIL_ADDRESSES ?? []) as string[],
		(address) => mailboxOfAddress(env.DB, address),
	);
	if (!decision.deliver) {
		event.setReject(decision.reason);
		return;
	}
	const mailbox = decision.mailbox;

	// b. The platform rejects mail above 25 MiB; one that arrives all the same is refused here.
	const size = event.rawSize;
	if (!Number.isInteger(size) || size < 1 || size > MAX_ORIGINAL_BYTES) {
		event.setReject("Message size is not accepted");
		return;
	}

	const stub = mailboxStub(env, mailbox);
	// The object is told which mailbox it is: one made before ADR-0029 learns its id, so its old
	// files can be moved under it, and one whose identity could not be written when it was made
	// gets it now, so the automatic reply knows its address. One that knows changes nothing.
	try {
		await stub.identify(mailbox.id, mailbox.address);
	} catch (error) {
		await lines.error("mailbox.identify_failed", errorFields(error));
	}
	// A mailbox reached by an alias whose own address has no row gets it again (ADR-0036).
	try {
		await ensureOwnAddress(env.DB, mailbox);
	} catch (error) {
		await lines.error("mailbox.own_address_failed", errorFields(error));
	}
	const id = crypto.randomUUID();
	const rawKey = newRawKey(mailbox.id);

	// c. The row first: the object below is never in the bucket without it. What the platform
	// said about the message is kept with it: only this handler is handed it (ADR-0015).
	// A mailbox from 95 percent of the instance's limit writes nothing and says it is full, and
	// so does a database that refuses the row as full: the message is refused with one fixed
	// reason, and the handler does not throw. Any other failure is not a full mailbox: the
	// handler throws, as before, and the message is never refused for good on a guess
	// (ADR-0027, decisions 7 to 9; ADR-0040, decisions 7 and 8).
	// Read without a fallback: a failure here throws, before anything is written (see above).
	const { limit } = await readStorageLimit(env.DB);
	let begun: "begun" | "full";
	try {
		begun = await stub.beginArrival(
			{
				id,
				raw_key: rawKey,
				raw_size: size,
				envelope_from: String(event.from ?? "").slice(0, MAX_ENVELOPE_FROM),
				auth_results: platformStatement(event.headers),
				// The address it came to, as routing read it: the mailbox's own or an alias, lower case
				// and without its tag (ADR-0036, decision 5). Never a header.
				delivered_to: decision.address,
			},
			limit,
		);
	} catch (error) {
		if (!isFullError(error)) throw error;
		begun = "full";
	}
	if (begun === "full") {
		await lines.warn("inbound.mailbox_full", { mailbox: mailbox.id });
		event.setReject(FULL_REASON);
		return;
	}

	// d. The bytes, exactly as they came: nothing added, removed or decoded, and no metadata.
	try {
		const bytes = await readExactly(event.raw, size);
		const stored = await env.BUCKET.put(rawKey, bytes);
		if (stored === null || stored.size !== size) throw new Error("The original was not stored");
	} catch (error) {
		// Podbay has not taken the message. What was written goes, then the row that named it;
		// if that fails the row stays, and the alarm rings for it: the consumer finds no original
		// and removes it.
		try {
			await env.BUCKET.delete(rawKey);
			await stub.dropArrival(id);
		} catch (cleanup) {
			await lines.error("inbound.cleanup_failed", { emailId: id, ...errorFields(cleanup) });
		}
		throw error;
	}

	// From here Podbay has the message. Nothing below throws or rejects: the mailbox sends its
	// pointer to the queue, and when it cannot, its alarm rings for the arrival (ADR-0030).
	try {
		await stub.arrived(id);
	} catch (error) {
		await lines.error("inbound.ring_failed", { emailId: id, ...errorFields(error) });
	}
	// What the instance has seen of the address (ADR-0036, decision 12): mail arrived for it
	// today. Only a day is kept, and a failure to note it changes nothing about the message.
	try {
		await noteArrived(env.DB, decision.address, Date.now());
	} catch (error) {
		await lines.warn("address.not_noted", errorFields(error));
	}
}
