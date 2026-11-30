// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

/**
 * The inbound queue's consumer: an arrival whose original is stored is parsed and filed here
 * (ADR-0030, decisions 6 to 8), and nowhere else. The `email` handler stores the original and
 * hands over (`./arrival.ts`); the mailbox sends a pointer to the queue (`durableObject/ringing.ts`);
 * the Worker's `queue()` handler gives each message to `consumeInbound`.
 *
 * For each message, in this order and no other:
 *
 *   1  it is read through the pointer's strict schema; anything else is acknowledged and counted;
 *   2  the mailbox's row is found in the index by its id; none: the mailbox was deleted, and the
 *      message is acknowledged;
 *   3  the mailbox's object is reached from that row, and the arrival is read from it; none: it
 *      was filed or removed, and the message is acknowledged;
 *   4  the original is read from the bucket by the key in the arrival's row; none: the arrival is
 *      removed (`dropArrival`);
 *   5  the arrival is claimed, which counts the attempt (so only an attempt that reached the
 *      parser counts); `busy` while another delivery of the same pointer holds it;
 *   6  from its second attempt it is filed as `interrupted` and not parsed again; on its first it
 *      is parsed (e), filed in one transaction with its rules (f, `fileArrival`), and its files'
 *      bytes are written (g);
 *   7  the assistant is woken, when it is on and the message is in the Inbox.
 *
 * **Exactly once** from the mailbox's point of view is the arrival's id: only a call that finds
 * the arrival's row files it, in one transaction that removes the row; a later delivery of the
 * same pointer finds `gone` and does nothing else. The rules, the automatic reply and the
 * assistant follow only a filing that wrote the row.
 *
 * **What cannot be reached is asked again.** An error reaching the index, the object or the
 * bucket retries that message alone, later each time; when the queue gives up, the arrival's
 * row is still there and the mailbox's alarm rings for it. Nothing here throws out of the batch.
 *
 * A message that cannot be read is still a message: it is filed with its original and says why
 * it has nothing else (ADR-0015).
 */
import { errorFields, log } from "@podbay/platform/log";
import PostalMime, { type Email } from "postal-mime";
import type { Unparsed } from "../shared/original";
import { senderNameBeside } from "../shared/sender-names";
import { fileKey } from "./durableObject/drafts";
import type { MailboxDO } from "./durableObject/index";
import { type Arrival, type Filed, MAX_ROW_BYTES, rowWeight } from "./durableObject/originals";
import type { MailEnv as Env } from "./env";
import { addressesOf } from "./lib/addresses";
import { features } from "./lib/features";
import { storageFilename } from "./lib/filenames";
import { type ArrivalPointer, parseArrivalPointer } from "./lib/inbound-pointer";
import {
	agentStub,
	type MailboxName,
	mailboxById,
	mailboxQueries,
	mailboxStub,
} from "./lib/mailbox-rpc";
import { factsOfParsed } from "./lib/rule-facts";
import { newFileKey } from "./lib/storage-keys";

type Stub = DurableObjectStub<MailboxDO>;

/** How much later a message is asked again, for each attempt the queue counted (decision 8). */
export const RETRY_SECONDS_PER_ATTEMPT = 30;

/** What became of one pointer. */
export type Consumed =
	| "filed"
	| "gone"
	| "no_mailbox"
	| "busy"
	| "dropped"
	| "interrupted"
	| "unparsed";

/** What the assistant is told about a new message, when it is switched on. */
interface Wake {
	emailId: string;
	sender: string;
	subject: string;
	threadId: string;
}

const messageIdOf = (text: string): string => {
	const found = text.match(/<([^>]+)>/);
	return found?.[1] ?? text.trim().split(/\s+/)[0] ?? "";
};
const addresses = (list: Email["to"]): string =>
	(list ?? [])
		.map((one) => one.address?.toLowerCase())
		.filter(Boolean)
		.join(", ");

/** The row of a message that was read, with the conversation it joins. */
async function rowOf(stub: Stub, mailboxAddress: string, id: string, parsed: Email) {
	const inReplyTo = parsed.inReplyTo ? messageIdOf(parsed.inReplyTo) : null;
	const references = parsed.references
		? parsed.references.split(/\s+/).filter(Boolean).map(messageIdOf)
		: [];
	let threadId = references[0] || inReplyTo || id;
	if (inReplyTo || references.length > 0) {
		// The message joins the conversation of what it answers when that message is here; an
		// answer to something this mailbox never held keeps the id the sender's program gave it.
		const known = await mailboxQueries(stub).findThreadOfReferences(
			[...references, ...(inReplyTo ? [inReplyTo] : [])],
			parsed.subject || "",
		);
		if (known) threadId = known;
	} else {
		const bySubject = await mailboxQueries(stub).findThreadBySubject(
			parsed.subject || "",
			parsed.from?.address || undefined,
		);
		if (bySubject) threadId = bySubject;
	}
	const sender = (parsed.from?.address || "").toLowerCase();
	return {
		subject: parsed.subject || "",
		sender,
		// The name in From, cleaned once, here, and never written by anything else; only beside a
		// whole address (ADR-0033).
		sender_name: senderNameBeside(sender, parsed.from?.name),
		recipient: addresses(parsed.to) || mailboxAddress,
		cc: addresses(parsed.cc) || null,
		bcc: addresses(parsed.bcc) || null,
		body: parsed.html || parsed.text || "",
		in_reply_to: inReplyTo,
		email_references: references.length > 0 ? JSON.stringify(references) : null,
		thread_id: threadId,
		message_id: parsed.messageId ? messageIdOf(parsed.messageId) : null,
		raw_headers: JSON.stringify(parsed.headers),
	};
}

/**
 * Steps e to g for a claimed arrival on its first attempt. Gives what the assistant is told
 * about the message, or `null` when it was filed as one that could not be read, was filed
 * elsewhere than the Inbox, or was filed by someone else meanwhile.
 */
async function parseAndFile(
	env: Env,
	stub: Stub,
	mailbox: MailboxName,
	arrival: Arrival,
	bytes: Uint8Array,
): Promise<{ wake: Wake | null; as: Consumed }> {
	const id = arrival.id;
	const unread = (why: Unparsed): Filed => ({
		kind: "unparsed",
		why,
		recipient: mailbox.address,
		auth_results: arrival.auth_results,
	});

	// e. The parser refuses a message that nests too deep, has too large a header or too many
	// parts. That message is not lost: it is filed with its original and says so.
	let parsed: Email;
	try {
		parsed = await new PostalMime().parse(bytes);
	} catch (error) {
		log.warn("inbound.unparsed", { emailId: id, ...errorFields(error) });
		const filed = await stub.fileArrival(id, unread("parser"));
		return { wake: null, as: filed === "gone" ? "gone" : "unparsed" };
	}

	const email = await rowOf(stub, mailbox.address, id, parsed);
	const files = (parsed.attachments ?? []).map((part) => ({
		row: {
			id: crypto.randomUUID(),
			filename: storageFilename(part.filename),
			mimetype: part.mimeType,
			size: typeof part.content === "string" ? part.content.length : part.content.byteLength,
			content_id: part.contentId || null,
			disposition: part.disposition || "attachment",
			// A key Podbay made, under the mailbox's id: nothing of the file's name is in it (ADR-0029).
			storage_key: newFileKey(mailbox.id),
		},
		content: part.content,
	}));

	// f. A text larger than a row can hold is known here, before it is carried to the mailbox.
	const filed =
		rowWeight(email) > MAX_ROW_BYTES
			? "too_large"
			: await stub.fileArrival(id, {
					kind: "parsed",
					email,
					attachments: files.map((file) => file.row),
					auth_results: arrival.auth_results,
					// What the mailbox's rules are told about the message (ADR-0008). They run in the
					// mailbox, with this call: after the message was parsed, before its row is written.
					facts: factsOfParsed(parsed),
					// Every address of the mailbox, from the index and never from the message: the
					// automatic reply and mute treat each as the mailbox (ADR-0036, decision 10).
					addresses: await addressesOf(env.DB, mailbox.id),
				});
	if (filed === "too_large") {
		log.warn("inbound.unparsed", { emailId: id, error: "too_large" });
		const again = await stub.fileArrival(id, unread("too_large"));
		return { wake: null, as: again === "gone" ? "gone" : "unparsed" };
	}
	if (filed === "gone") return { wake: null, as: "gone" };

	// g. The rows are there; now the bytes. A failure leaves a row whose file cannot be
	// downloaded, never an object without a row, and the file is still inside the original.
	const stored: string[] = [];
	try {
		for (const file of files) {
			await env.BUCKET.put(fileKey({ ...file.row, email_id: id }), file.content);
			stored.push(file.row.id);
		}
	} catch (error) {
		log.error("inbound.files_unfinished", { emailId: id, ...errorFields(error) });
	}
	if (stored.length > 0) await stub.filesStored(id, stored);
	// Only mail filed in the Inbox is given to the assistant: what the rules filed elsewhere,
	// and mail from a blocked sender, is not (ADR-0008).
	if (filed !== "filed") return { wake: null, as: "filed" };
	return {
		wake: { emailId: id, sender: email.sender, subject: email.subject, threadId: email.thread_id },
		as: "filed",
	};
}

/** The auto-draft calls a model, so it runs only when the deployer turned the agent on. */
function wake(env: Env, ctx: ExecutionContext, mailbox: MailboxName, message: Wake | null): void {
	if (message === null || !features(env).agent) return;
	const agent = agentStub(env, mailbox);
	ctx.waitUntil(
		agent
			.fetch(
				new Request("https://agents/onNewEmail", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ mailboxId: mailbox.address, ...message }),
				}),
			)
			.catch((e) => log.error("agent.autodraft_trigger_failed", errorFields(e))),
	);
}

/**
 * Files the arrival one pointer names (steps 2 to 7). Throws only when the index, the object or
 * the bucket could not be reached: the caller asks the queue for the message again.
 */
export async function fileFromPointer(
	pointer: ArrivalPointer,
	env: Env,
	ctx: ExecutionContext,
): Promise<Consumed> {
	// 2. The mailbox by its id in the index: a pointer never names it any other way.
	const mailbox = await mailboxById(env.DB, pointer.mailbox);
	if (mailbox === null) return "no_mailbox";
	// 3. Its object, from its row (ADR-0029, decision 3), and the arrival in it.
	const stub = mailboxStub(env, mailbox);
	const waiting = await stub.arrivalOf(pointer.arrival);
	if (waiting === null) return "gone";
	// 4. The original, by the key the arrival's own row holds.
	const object = await env.BUCKET.get(waiting.raw_key);
	if (object === null) {
		await stub.dropArrival(waiting.id);
		return "dropped";
	}
	// 5. The attempt is counted before the parser is given the message.
	const claimed = await stub.claimArrival(waiting.id);
	if (claimed === null || claimed === "busy") {
		await object.body.cancel().catch(() => undefined);
		return claimed === null ? "gone" : "busy";
	}
	// 6. A message that stopped the parser once is not given to it again (ADR-0015, decision 9).
	if (claimed.attempts >= 2) {
		await object.body.cancel().catch(() => undefined);
		const filed = await stub.fileArrival(claimed.id, {
			kind: "unparsed",
			why: "interrupted",
			recipient: mailbox.address,
			auth_results: claimed.auth_results,
		});
		return filed === "gone" ? "gone" : "interrupted";
	}
	const bytes = new Uint8Array(await object.arrayBuffer());
	const done = await parseAndFile(env, stub, mailbox, claimed, bytes);
	// 7. The assistant, for mail filed in the Inbox.
	wake(env, ctx, mailbox, done.wake);
	return done.as;
}

/** How long the queue waits before it gives a message that failed to the consumer again. */
export const retryDelay = (attempts: number): number =>
	Math.min(RETRY_SECONDS_PER_ATTEMPT * Math.max(1, attempts), 24 * 60 * 60);

/**
 * The inbound queue's messages, one at a time (decision 3 sets a batch of one; more are taken
 * one after the other). Every message is acknowledged or retried by itself; nothing is thrown,
 * so one message never fails another.
 */
export async function consumeInbound(
	messages: readonly Message<unknown>[],
	env: Env,
	ctx: ExecutionContext,
): Promise<void> {
	let refused = 0;
	for (const message of messages) {
		const pointer = parseArrivalPointer(message.body);
		if (pointer === null) {
			refused += 1;
			message.ack();
			continue;
		}
		try {
			await fileFromPointer(pointer, env, ctx);
			message.ack();
		} catch (error) {
			log.warn("inbound.retry", {
				emailId: pointer.arrival,
				attempts: message.attempts,
				...errorFields(error),
			});
			message.retry({ delaySeconds: retryDelay(message.attempts) });
		}
	}
	// Counted, never shown: a message that is not a pointer may hold anything.
	if (refused > 0) log.warn("inbound.queue_refused", { count: refused });
}
