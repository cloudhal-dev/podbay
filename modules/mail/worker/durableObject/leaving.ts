// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The one file that lets mail leave, by one call of the service (rule S8; ADR-0016, decisions 4
 * to 8 and 15, as ADR-0042, decision 13, amends decision 4).
 *
 * `handTo` is the only caller of the send binding in Podbay. A message of a mailbox leaves from
 * its alarm by `leaveOne`, one at a time; a notice of the instance (a link to choose a new
 * password, a code that proves a recovery address) leaves by `leaveNotice`, which stores nothing
 * of what it sends. `leaveOne` reads the message from the stored rows and its files from the
 * bucket: nothing of a request reaches it. It runs in the mailbox object, from the alarm, with
 * nobody at the screen.
 *
 * **At most once.** The handover is `handOver` (`./submissions`): `waiting` becomes `sending`
 * only if the row is still as it was read, and that write is on disk before the service is
 * called. A row that is `sending` is never handed over again: an alarm that fires twice, or a
 * handler that starts over, finds `sending` or `sent` and does nothing. When the service gives
 * no answer, nobody knows whether the message left; it is `failed` with `unknown` and comes
 * back to Drafts for a person to decide. It is never sent again by itself.
 *
 * **The rules hold when it leaves** (decision 15), asked in this order: is the mailbox still
 * in the index; may the person who sent it still send here, and is the account still theirs;
 * for a reply the mailbox makes by itself, is that reply still on and saved as it was; is `From` still an
 * address of this mailbox, its own or an alias, as the index says now (ADR-0036); does the message still fit what the service takes; do the caps allow
 * one more: the mailbox's own, then the instance's, which counts every mailbox in the index
 * (`../instance-sends`). A message 24 hours past its time does not leave.
 *
 * A log line carries opaque ids, the state and a code: never the service's own words, which
 * may hold an address.
 */
import { errorFields, log } from "@podbay/platform/log";
import { type Outcome, outcomeOfRefusal, SENDING } from "../../shared/sending";
import { type SendEmailParams, sendEmail } from "../email-sender";
import type { MailEnv as Env } from "../env";
import { givePlace, instanceFreeAt, takePlace } from "../instance-sends";
import { addressesOfOwn, noteLeft, noteRefused } from "../lib/addresses";
import { SenderValidationError, validateSender } from "../lib/email-helpers";
import { noticeSender } from "../lib/notice-sender";
import {
	addressOf,
	fits,
	fromStored,
	isAutomatic,
	type StoredMessage,
} from "../lib/outgoing-message";
import { AUTO_REPLY_RIGHT, type Standing, standingOf } from "../standing";
import * as autoReply from "./auto-reply";
import { type FileRow, fileKey, storedFiles } from "./drafts";
import * as identity from "./identity";
import * as known from "./known";
import { capFull } from "./sending";
import {
	due,
	fail,
	failUnanswered,
	forgetFailed,
	handOver,
	markSent,
	type SubmissionRow,
	tryAgain,
} from "./submissions";

/** What the handover needs of the mailbox object. */
export interface Leaver {
	ctx: DurableObjectState;
	env: Env;
	/** How long the service is waited for; `SENDING.answerWithinMs` outside tests. */
	answerWithinMs: number;
}

/** How soon the mailbox looks again after something other than the service failed. */
const LOOK_AGAIN_MS = 60_000;
/** How soon it looks again while its mailbox is not in the index: it is going or gone. */
const GONE_AGAIN_MS = 15 * 60_000;

const NO_ANSWER = Symbol("no answer");

/** The promise, or `NO_ANSWER` when it has not settled in time. Its late answer is dropped. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof NO_ANSWER> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<typeof NO_ANSWER>((resolve) => {
		timer = setTimeout(() => resolve(NO_ANSWER), ms);
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** The bytes of a stored file as the base64 the sending service takes. */
function base64(bytes: Uint8Array): string {
	let text = "";
	for (let from = 0; from < bytes.length; from += 0x8000) {
		text += String.fromCharCode(...bytes.subarray(from, from + 0x8000));
	}
	return btoa(text);
}

function storedMessage(sql: SqlStorage, id: string): StoredMessage | null {
	const row = [
		...sql.exec(
			`SELECT subject, sender, recipient, cc, bcc, recipient_names, body, in_reply_to, email_references, raw_headers
			 FROM emails WHERE id = ?1`,
			id,
		),
	][0];
	return row === undefined ? null : (row as unknown as StoredMessage);
}

type Attachments = NonNullable<SendEmailParams["attachments"]>;

/** The files of a message as they travel, or `null` when the bytes of one are not there. */
async function carried(bucket: Env["BUCKET"], files: readonly FileRow[]) {
	const attachments: Attachments = [];
	for (const file of files) {
		const object = await bucket.get(fileKey(file));
		if (object === null) return null;
		attachments.push({
			content: base64(new Uint8Array(await object.arrayBuffer())),
			filename: file.filename,
			type: file.mimetype,
			disposition: file.disposition === "inline" ? "inline" : "attachment",
			contentId: file.content_id ?? undefined,
		});
	}
	return attachments;
}

/**
 * The one call of the sending service in Podbay: the file's only read of the send binding and
 * only call of the adapter. `leaveOne` and `leaveNotice` both hand over through it, and nothing
 * else does. The answer is the service's, or `unknown` when it gave none within `ms`.
 */
async function handTo(
	env: Pick<Env, "EMAIL">,
	params: SendEmailParams,
	ms: number,
): Promise<Outcome> {
	try {
		const answer = await within(sendEmail(env.EMAIL, params), ms);
		return answer !== NO_ANSWER && typeof answer.messageId === "string" && answer.messageId !== ""
			? { is: "sent", serviceId: answer.messageId }
			: outcomeOfRefusal(null);
	} catch (error) {
		return outcomeOfRefusal(error);
	}
}

/** A mail of the instance itself, to one person (ADR-0042, decisions 13 and 14). */
export interface Notice {
	/** What it is, for the log: a link to choose a new password, or a code that proves an address. */
	readonly kind: "reset" | "proof";
	/** The one recipient: an address the person gave for this. */
	readonly to: string;
	readonly subject: string;
	readonly text: string;
	readonly html: string;
}

/**
 * What became of a notice: it left, or the service's code (or `instance-full`, or `unknown`
 * when the service gave no answer) for why it did not.
 */
export type NoticeLeft = { readonly left: true } | { readonly left: false; readonly code: string };

/**
 * Lets one notice of the instance leave (ADR-0042, decision 13; it amends ADR-0016, decision 4):
 * a link to choose a new password, or a code that proves a recovery address. It is not a
 * mailbox's mail: nothing of it is stored, it is in nobody's Sent, and it is handed over once and
 * never again (there is no row to keep a state in, and the service takes no idempotency key).
 *
 * It comes from the address the deployer set (`NOTICE_FROM`), which it reads itself
 * (`noticeSender`), and from nothing a caller gives: while there is none, nothing leaves
 * (`no-sender`). Its one caller is the shell's reset routes (`pnpm static sender`).
 *
 * It takes a place in the instance's count as a mailbox's message does (`takePlace`), and gives
 * it back when the service says it did not take the notice; no answer keeps the place. The log
 * line holds the kind and the service's code: never an address or the words.
 */
export async function leaveNotice(
	env: Pick<Env, "EMAIL" | "DB" | "NOTICE_FROM" | "DOMAINS">,
	notice: Notice,
	clock: () => number = Date.now,
	answerWithinMs: number = SENDING.answerWithinMs,
): Promise<NoticeLeft> {
	const from = await noticeSender(env);
	if (from === null) {
		log.warn("notice.no_sender", { kind: notice.kind });
		return { left: false, code: "no-sender" };
	}
	const place = await takePlace(env.DB, clock());
	if (place === null) {
		log.warn("notice.instance_full", { kind: notice.kind });
		return { left: false, code: "instance-full" };
	}
	const outcome = await handTo(
		env,
		{
			to: notice.to,
			from,
			subject: notice.subject,
			text: notice.text,
			html: notice.html,
			headers: { "Auto-Submitted": "auto-generated" },
		},
		answerWithinMs,
	);
	if (outcome.is === "sent") {
		log.info("notice.left", { kind: notice.kind });
		return { left: true };
	}
	const code = outcome.is === "again" ? outcome.code : outcome.error;
	if (code !== "unknown") {
		try {
			await givePlace(env.DB, place);
		} catch (error) {
			log.error("notice.place_not_returned", { kind: notice.kind, ...errorFields(error) });
		}
	}
	log.warn("notice.refused", { kind: notice.kind, code });
	return { left: false, code };
}

type Left = "sent" | "waiting" | "failed" | "held" | "instance-full" | "skipped" | "gone";

/** The address of a message's `From`, as the sender check read it. */
const addressOfFrom = (from: string | { email: string }): string =>
	(typeof from === "string" ? from : from.email).toLowerCase();

/**
 * Notes what the instance has seen of an address (ADR-0036, decision 12). It changes nothing
 * that is sent: a note that cannot be written is logged and dropped.
 */
async function observed(note: () => Promise<void>): Promise<void> {
	try {
		await note();
	} catch (error) {
		log.warn("address.not_noted", errorFields(error));
	}
}

/** How soon, at the least, a mailbox held by the instance's cap looks again. */
const INSTANCE_AGAIN_MS = 1000;

/**
 * Lets one waiting message leave, or says why it did not. `held` when a cap of the mailbox is
 * full, `instance-full` when one of the instance is: the message stays `waiting`, and so does
 * what follows it in time.
 */
async function leaveOne(
	leaver: Leaver,
	address: string,
	seen: SubmissionRow,
	clock: () => number,
): Promise<Left> {
	const { ctx, env } = leaver;
	const storage = ctx.storage;
	const id = seen.email_id;
	const mailbox = ctx.id.toString();
	// Mail the mailbox sends by itself (ADR-0008) is known by its own stored header list. It
	// is counted as `auto`, teaches the mailbox no address, and is nobody's draft when it does
	// not leave: it is removed, and never made again for the same message.
	const stored = storedMessage(storage.sql, id);
	const automatic = stored !== null && isAutomatic(stored);
	const notLeft = (reason: string, counted = false): boolean => {
		if (!fail(storage, id, reason, clock(), counted)) return false;
		if (automatic) forgetFailed(storage, id);
		return true;
	};
	const failed = (reason: string): Left => {
		// A reply that does not leave for a reason of the mailbox answered nobody (ADR-0008).
		const record = automatic ? autoReply.answeredBy(storage.sql, id) : null;
		if (!notLeft(reason)) return "skipped";
		if (record !== null) autoReply.unanswered(storage.sql, record);
		log.info("send.failed", { mailbox, message: id, reason });
		return "failed";
	};

	const standing: Standing = await standingOf(
		env.DB,
		address,
		seen.requested_by,
		seen.requested_at,
		automatic ? AUTO_REPLY_RIGHT : "mailbox.send",
	);
	if (standing === "gone") return "gone";
	if (clock() - Date.parse(seen.send_at) > SENDING.lateAfterMs) return failed("late");
	if (standing === "right") {
		// A reply of the mailbox whose saver may no longer have it leave stops that save: no
		// more replies are made from it until an owner saves it again.
		if (automatic) autoReply.stop(storage.sql, seen.requested_at);
		return failed("right");
	}
	// The automatic reply is asked again when it leaves: turned off or past its end date, or
	// saved again since it was made, it does not leave. The words that leave are always those
	// of the save that is in force, on the standing of the person who made it.
	if (automatic) {
		const still = autoReply.stillAnswers(storage.sql, seen.requested_at, clock());
		if (still !== "yes") return failed(still);
	}

	if (stored === null) return "skipped";
	const message = fromStored(stored);
	// `From` is still an address of this mailbox, its own or an alias, as the index says now
	// (ADR-0036, decision 9): an alias taken since the press is refused here, and the message
	// comes back to Drafts with its words (decision 6).
	const addresses = await addressesOfOwn(env.DB, address);
	try {
		validateSender(message.to.map(addressOf), message.from, addresses);
	} catch (error) {
		if (error instanceof SenderValidationError) return failed("sender");
		throw error;
	}
	const files = storedFiles(storage.sql, id);
	if (!fits(message, files)) return failed("limits");
	const attachments = await carried(env.BUCKET, files);
	// A file whose bytes are gone: the message cannot leave as the person saw it.
	if (attachments === null) return failed("limits");

	// The caps (rule S8). The mailbox's own are asked here and again inside the handover, where
	// they are counted. The instance's are asked by taking a place in its count, in one statement
	// of the index that refuses when a cap is reached, so two mailboxes cannot both take the last
	// place. The place is given back when this message does not leave after all.
	if (capFull(storage.sql, clock()) !== null) return "held";
	const place = await takePlace(env.DB, clock());
	if (place === null) return "instance-full";
	const giveBack = async () => {
		try {
			await givePlace(env.DB, place);
		} catch (error) {
			// It stays taken until it ages out: the instance sends less, never more.
			log.error("send.place_not_returned", { mailbox, message: id, ...errorFields(error) });
		}
	};

	// The handover. From here the row is `sending`, and nothing hands it over again.
	const began = handOver(storage, seen, clock(), automatic ? "auto" : "person");
	if (began !== true) {
		await giveBack();
		return began === "held" ? "held" : "skipped";
	}
	await storage.sync();

	const outcome = await handTo(
		env,
		{ ...message, ...(attachments.length > 0 ? { attachments } : {}) },
		leaver.answerWithinMs,
	);

	if (outcome.is === "sent") {
		if (!markSent(storage, id, outcome.serviceId, clock())) return "skipped";
		// The mailbox learns whom it wrote to when a message a person sent has left, once
		// (ADR-0012). An automatic reply goes to an address a stranger gave: it teaches nothing.
		if (!automatic) {
			const { skipped } = known.learn(
				storage.sql,
				{
					sender: stored.sender ?? "",
					recipient: stored.recipient ?? "",
					cc: stored.cc,
					bcc: stored.bcc,
					recipient_names: stored.recipient_names ?? null,
				},
				clock(),
			);
			if (skipped > 0) log.warn("known_addresses.skipped", { skipped });
		}
		log.info("send.left", { mailbox, message: id, attempt: seen.attempts + 1 });
		await observed(() => noteLeft(env.DB, addressOfFrom(message.from), clock()));
		return "sent";
	}
	// The service answered that it did not take the message: its place in the instance's count
	// is free again. `unknown` keeps it, as it keeps the mailbox's.
	if (outcome.is === "again" || outcome.error !== "unknown") await giveBack();
	if (outcome.is === "again") {
		const now = tryAgain(storage, id, outcome.code, clock());
		if (now === "failed" && automatic) forgetFailed(storage, id);
		log.info("send.refused", { mailbox, message: id, code: outcome.code, state: now });
		return now;
	}
	// What the instance has seen of the address: the service's code, when it gave one (ADR-0036,
	// decision 12). Its own words are never kept.
	const code = outcome.error;
	if (/^E_[A-Z0-9_]{1,80}$/.test(code)) {
		await observed(() => noteRefused(env.DB, addressOfFrom(message.from), code, clock()));
	}
	// `unknown` keeps its place in the caps: the message may have left.
	if (!notLeft(outcome.error, outcome.error === "unknown")) return "skipped";
	log.warn("send.failed", { mailbox, message: id, reason: outcome.error });
	return "failed";
}

/**
 * One run for outgoing mail: what was handed over and never answered is given up, then the
 * messages whose time has come leave, at most ten, in the order of their times. Returns a
 * time before which the mailbox need not look again, when something stood in the way that is
 * not the message's own.
 */
export async function leave(leaver: Leaver, clock: () => number): Promise<number | undefined> {
	const { ctx } = leaver;
	const mailbox = ctx.id.toString();
	// Which of the messages that were handed over are the mailbox's own: asked before they are
	// given up, because a message that comes back to Drafts loses its header list.
	const own = new Set(
		[...ctx.storage.sql.exec(`SELECT email_id FROM submissions WHERE state = 'sending'`)]
			.map((row) => String(row.email_id))
			.filter((id) => {
				const stored = storedMessage(ctx.storage.sql, id);
				return stored !== null && isAutomatic(stored);
			}),
	);
	for (const id of failUnanswered(ctx.storage, clock())) {
		if (own.has(id)) forgetFailed(ctx.storage, id);
		log.warn("send.failed", { mailbox, message: id, reason: "unknown" });
	}
	const waiting = due(ctx.storage.sql, clock(), SENDING.perRun);
	if (waiting.length === 0) return undefined;
	// The address is the object's own identity (ADR-0029, decision 5), never its name: an object
	// without one, or whose name says another mailbox, sends nothing (`./identity` logs why).
	const address = identity.ownAddress(ctx);
	if (address === null) {
		log.error("send.unnamed", { mailbox });
		return clock() + GONE_AGAIN_MS;
	}
	let again: number | undefined;
	for (const seen of waiting) {
		try {
			const left = await leaveOne(leaver, address, seen, clock);
			if (left === "held") break;
			if (left === "instance-full") {
				// The mailbox's alarm knows only its own caps: it is held back until the instance
				// has room.
				const free = await instanceFreeAt(leaver.env.DB, clock());
				return Math.max(free, clock() + INSTANCE_AGAIN_MS, again ?? 0);
			}
			if (left === "gone") {
				log.warn("send.mailbox_gone", { mailbox });
				return clock() + GONE_AGAIN_MS;
			}
		} catch (error) {
			// Not the service's answer: the index or the bucket failed before the handover, or a
			// write after it. The message stays as it is and is looked at again.
			log.error("send.not_tried", { mailbox, message: seen.email_id, ...errorFields(error) });
			again = clock() + LOOK_AGAIN_MS;
		}
	}
	return again;
}
