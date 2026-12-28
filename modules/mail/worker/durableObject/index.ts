// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { DurableObject } from "cloudflare:workers";
import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/durable-sqlite";
import type { BulkFilter } from "../../shared/bulk";
import { Folders } from "../../shared/folders";
import { SENDING } from "../../shared/sending";
import { takesNewMail } from "../../shared/storage";
import * as schema from "../db/schema";
import type { MailEnv as Env } from "../env";
import type { ListOrder, SearchFilterOptions } from "../lib/list-options";
import * as alarm from "./alarm";
import * as autoReply from "./auto-reply";
import { countConversations, listConversations } from "./conversations";
import * as steps from "./deed-steps";
import * as deeds from "./deeds";
import * as deleting from "./deleting";
import * as deletion from "./deletion";
import * as drafts from "./drafts";
import * as emptying from "./emptying";
import * as exporting from "./exports";
import * as figures from "./figures";
import * as files from "./files";
import * as identity from "./identity";
import * as imageSenders from "./image-senders";
import * as kept from "./kept";
import * as known from "./known";
import * as labels from "./labels";
import * as live from "./live";
import { applyMigrations, mailboxMigrations } from "./migrations";
import * as mute from "./mute";
import * as originals from "./originals";
import * as phishing from "./phishing";
import * as ringing from "./ringing";
import * as room from "./room";
import * as rules from "./rules";
import { countSearchResults, searchEmails } from "./search";
import { unindexedCount } from "./search-index";
import { withSenderNames } from "./sender-names";
import type { AttachmentData, EmailData, GetEmailsOptions } from "./shapes";
import * as snooze from "./snooze";
import * as storing from "./storing";
import * as submissions from "./submissions";
import { threadOfReferences, threadOfSubject } from "./threads";

/** What a method answers for a message that waits to leave: nothing else changes it. */
const SCHEDULED = "scheduled" as const;
/** What a move answers when the place cannot take that message. */
const NOT_A_TARGET = "not_a_target" as const;

export class MailboxDO extends DurableObject<Env> {
	declare __DURABLE_OBJECT_BRAND: never;
	db: ReturnType<typeof drizzle>;
	/** How long the sending service is waited for. A test shortens it; nothing else sets it. */
	answerWithinMs: number = SENDING.answerWithinMs;

	constructor(state: DurableObjectState, env: Env) {
		super(state, env);
		this.db = drizzle(this.ctx.storage, { schema });
		applyMigrations(this.ctx.storage.sql, mailboxMigrations, this.ctx.storage);
		// An object made before ADR-0029 learns its address from its name, once (./identity).
		identity.fromOldName(this.ctx);
		live.answerPings(this.ctx);
		// Whenever the object wakes: something waits and no alarm is set, so it is set (ADR-0016).
		alarm.repair(this.ctx);
	}

	// ── Telling the open app (ADR-0013, ./live) ────────────────────

	/**
	 * Every method of this class is wrapped here, once: a call that changed a row moves the
	 * counters it is about and tells the open app. A method that writes needs to do nothing
	 * for it, and cannot leave it out; what it is about, when that is not mail, is `live.ABOUT`.
	 */
	static {
		live.watch(MailboxDO.prototype, (object) => object.ctx);
	}

	/** The one request this object takes: a connection the guard allowed, built by the Worker. */
	async fetch(request: Request) {
		return live.accept(this.ctx, request, Date.now());
	}
	/** The app says `ping`, which the platform answers. Anything else ends the connection. */
	async webSocketMessage(ws: WebSocket) {
		live.refuse(this.ctx, ws);
	}
	async webSocketClose(_ws: WebSocket, code: number) {
		live.gone(this.ctx, code);
	}
	/** Closes the connections of a person whose right ended, or all of them. */
	async closeLive(person?: string) {
		return live.end(this.ctx, person);
	}
	/**
	 * Which mailbox this is, said by the Worker from the index (ADR-0029, decision 5): when the
	 * mailbox is made, and to an object made before, which learns its id. Never changed after.
	 * Once the id is learned old files can be moved under it, so the alarm is set.
	 */
	async identify(mailboxId: string, address: string) {
		const said = identity.identify(this.ctx, mailboxId, address);
		if (said === "learned") await alarm.set(this.ctx.storage, Date.now());
		return said;
	}
	/** The mailbox's settings are in the index; the route that saved them says so here. */
	async settingsSaved() {
		live.move(this.ctx.storage.sql, ["settings"]);
	}

	// ── Email CRUD (Drizzle) ───────────────────────────────────────

	async getEmails(options: GetEmailsOptions = {}) {
		const { folder, thread_id, page = 1, limit: rawLimit = 25, order } = options;
		// What waits is listed soonest first, whatever order was asked for (ADR-0016, decision 2).
		if (folder === Folders.SCHEDULED && !thread_id) {
			return this.#shown(
				submissions.listScheduled(this.ctx.storage.sql, { page, limit: rawLimit }),
			);
		}

		// Cap pagination limit to prevent unbounded queries
		const limit = Math.min(Math.max(rawLimit, 1), 100);

		const offset = (page - 1) * limit;

		const conditions: SQL[] = [];
		if (folder) {
			conditions.push(
				sql`${schema.emails.folder_id} = (SELECT id FROM folders WHERE name = ${folder} OR id = ${folder} LIMIT 1)`,
			);
		}
		if (thread_id) {
			conditions.push(eq(schema.emails.thread_id, thread_id));
		}

		// Unread or starred messages first when asked, newest first inside each group (ADR-0014).
		// A message that came back from Snoozed is as new as the time it came back (ADR-0010).
		const newest = desc(
			sql`MAX(COALESCE(${schema.emails.date}, ''), COALESCE(${schema.emails.snoozed_until}, ''))`,
		);
		// What is snoozed is listed by the time it comes back, soonest first (ADR-0010).
		const orderBy =
			folder === Folders.SNOOZED
				? [asc(schema.emails.snoozed_until), desc(schema.emails.date)]
				: order === "unread"
					? [asc(schema.emails.read), newest]
					: order === "starred"
						? [desc(schema.emails.starred), newest]
						: [newest];

		const result = this.db
			.select({
				id: schema.emails.id,
				subject: schema.emails.subject,
				sender: schema.emails.sender,
				recipient: schema.emails.recipient,
				cc: schema.emails.cc,
				bcc: schema.emails.bcc,
				date: schema.emails.date,
				read: schema.emails.read,
				starred: schema.emails.starred,
				in_reply_to: schema.emails.in_reply_to,
				email_references: schema.emails.email_references,
				thread_id: schema.emails.thread_id,
				folder_id: schema.emails.folder_id,
				snippet: sql<string>`SUBSTR(${schema.emails.body}, 1, 300)`,
			})
			.from(schema.emails)
			.where(conditions.length > 0 ? and(...conditions) : undefined)
			.orderBy(...orderBy)
			.limit(limit)
			.offset(offset)
			.all();

		const list = result.map((email) => ({
			...email,
			read: !!email.read,
			starred: !!email.starred,
		}));
		return this.#shown(list);
	}

	/** Count total emails matching the given filters (for pagination). */
	async countEmails(options: { folder?: string; thread_id?: string } = {}) {
		const { folder, thread_id } = options;
		const conditions: string[] = [];
		const params: (string | number)[] = [];

		if (folder) {
			conditions.push("folder_id = (SELECT id FROM folders WHERE name = ?1 OR id = ?1 LIMIT 1)");
			params.push(folder);
		}

		if (thread_id) {
			conditions.push(`thread_id = ?${params.length + 1}`);
			params.push(thread_id);
		}

		const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
		const row = [
			...this.ctx.storage.sql.exec(`SELECT COUNT(*) as total FROM emails ${where}`, ...params),
		][0] as { total: number } | undefined;
		return row?.total ?? 0;
	}

	// ── Lists by conversation (./conversations) ────────────────────

	async getThreadedEmails(options: GetEmailsOptions = {}) {
		const { folder } = options;
		if (!folder) return this.getEmails(options);
		// What waits is listed by its time, each message a line of its own (ADR-0016).
		if (folder === Folders.SCHEDULED) return this.getEmails(options);
		return this.#shown(listConversations(this.ctx.storage.sql, { ...options, folder }));
	}

	/** How many lines a place has by conversation (for pagination). */
	async countThreadedEmails(folder: string) {
		if (folder === Folders.SCHEDULED) return this.countEmails({ folder });
		return countConversations(this.ctx.storage.sql, folder);
	}

	// ── Single email operations (Drizzle) ──────────────────────────

	async getEmail(id: string) {
		const email = this.db.select().from(schema.emails).where(eq(schema.emails.id, id)).get();

		if (!email) return null;

		// A file whose bytes have not arrived is not part of the message (ADR-0011).
		const emailAttachments = this.db
			.select()
			.from(schema.attachments)
			.where(and(eq(schema.attachments.email_id, id), isNull(schema.attachments.uploading_since)))
			.all();

		// The key of the original stays here: the answer says `has_original` (ADR-0015).
		const one = originals.shownMessage({ ...email, read: !!email.read, starred: !!email.starred });
		return this.#shown([{ ...one, attachments: emailAttachments }])[0] ?? null;
	}

	/** A thread's messages with their bodies and files, in two queries rather than one a message. */
	async getThreadEmails(threadId: string) {
		const emailRows = [
			...this.ctx.storage.sql.exec(
				`SELECT * FROM emails WHERE thread_id = ?1 ORDER BY date ASC`,
				threadId,
			),
		];

		if (emailRows.length === 0) return [];

		const emailIds = emailRows.map((e) => e.id as string);

		// Batch-fetch all attachments for the thread in a single query
		const placeholders = emailIds.map((_, i) => `?${i + 1}`).join(",");
		const attachmentRows = [
			...this.ctx.storage.sql.exec(
				`SELECT * FROM attachments WHERE email_id IN (${placeholders}) AND uploading_since IS NULL`,
				...emailIds,
			),
		];

		// Group attachments by email_id
		const attachmentsByEmail = new Map<string, Record<string, SqlStorageValue>[]>();
		for (const att of attachmentRows) {
			const emailId = String(att.email_id);
			const list = attachmentsByEmail.get(emailId) || [];
			list.push(att);
			attachmentsByEmail.set(emailId, list);
		}

		const list = emailRows.map((email) => ({
			...originals.shownMessage(email),
			read: !!email.read,
			starred: !!email.starred,
			attachments: attachmentsByEmail.get(String(email.id)) || [],
		}));
		return this.#shown(list);
	}

	async updateEmail(id: string, { read, starred }: { read?: boolean; starred?: boolean }) {
		const data: { read?: number; starred?: number } = {};
		// A draft is never unread (#123): the mailbox's own people wrote it.
		if (read !== undefined && !(read === false && this.#placeOf(id) === Folders.DRAFT)) {
			data.read = read ? 1 : 0;
		}
		if (starred !== undefined) {
			data.starred = starred ? 1 : 0;
		}

		if (Object.keys(data).length === 0) {
			return this.getEmail(id);
		}
		// A message that waits to leave is changed by nothing but its own way out (ADR-0016).
		if (submissions.inScheduled(this.ctx.storage.sql, id)) return SCHEDULED;

		this.db.update(schema.emails).set(data).where(eq(schema.emails.id, id)).run();

		return this.getEmail(id);
	}

	async markThreadRead(threadId: string) {
		this.ctx.storage.sql.exec(
			`UPDATE emails SET read = 1 WHERE thread_id = ? AND read = 0`,
			threadId,
		);
		return { threadId, markedRead: true };
	}

	/**
	 * Deletes a message's rows and names the objects it had at that moment. The caller has
	 * deleted its objects first (`messageKeys`, `lib/messages.ts`). A message that waits
	 * to leave is not deleted: it is taken back first. Nothing but `DELETE` is written, and the
	 * open app is told by `mailChanged` after it (ADR-0040, decisions 2 and 3; `./deleting`).
	 */
	async deleteEmail(id: string) {
		return deleting.deleteMessageRows(this.ctx.storage, id);
	}

	// ── How full the mailbox is (ADR-0027, ADR-0040; ./room) ───────

	async room() {
		return room.roomOf(this.ctx, Date.now());
	}
	// What it keeps in the bucket, and the index that is read from (ADR-0047, ./kept).
	async bucketBytes() {
		return kept.bucketBytes(this.ctx.storage.sql);
	}
	async indexSizes() {
		return kept.indexSizes(this.ctx.storage.sql);
	}
	/**
	 * The second call after a delete for good (ADR-0040, decision 3): the `mail` counter moves and
	 * the open app is told. Its failure costs the signal, never the delete.
	 */
	async mailChanged() {
		live.move(this.ctx.storage.sql, ["mail"]);
	}

	// ── Arrivals and originals (ADR-0015, ./originals; ADR-0030, ./ringing) ─

	/**
	 * Step c: the arrival's row, with the time it rings again if nothing files it. The alarm is
	 * set for that time, so an arrival whose handler stopped before step d is not forgotten.
	 * Before it, the mailbox's size, with what the arrivals not filed yet will add, is weighed
	 * against the instance's `limit`: from 95 percent,
	 * or while the object remembers a full error, nothing is written and `full` is answered, so
	 * the Worker refuses the message (ADR-0027, decision 7; ADR-0040, decision 6).
	 */
	async beginArrival(arrival: Parameters<typeof originals.beginArrival>[1], limit: number) {
		if (room.handedLimit(limit) && !takesNewMail(room.arrivalRoomOf(this.ctx, Date.now()), limit)) {
			return "full" as const;
		}
		originals.beginArrival(this.ctx.storage, arrival, Date.now());
		await alarm.set(this.ctx.storage, Date.now());
		return "begun" as const;
	}
	/**
	 * The handler stored the arrival's original (ADR-0030, decision 4): its pointer goes to the
	 * inbound queue. When the queue refuses, the arrival keeps its time and the alarm rings for
	 * it; this call still answers, so the handler answers the sending server.
	 */
	async arrived(id: string) {
		const said = await ringing.arrived({ ctx: this.ctx, env: this.env }, id, Date.now());
		if (said === "waiting") await alarm.set(this.ctx.storage, Date.now());
		return said;
	}
	/** One arrival, for the consumer that files it: its key, its size, its attempts. */
	async arrivalOf(id: string) {
		return originals.arrivalOf(this.ctx.storage, id);
	}
	/**
	 * How many arrivals wait longer than fifteen minutes, and when the oldest came (ADR-0030,
	 * decision 10). Nothing of their content.
	 */
	async waitingArrivals() {
		return originals.waitingArrivals(this.ctx.storage.sql, Date.now());
	}
	/** Removes an arrival whose original is not there; it rings no more. */
	async dropArrival(id: string) {
		originals.dropArrival(this.ctx.storage, id);
		await alarm.set(this.ctx.storage, Date.now());
	}
	/**
	 * Files an arrival where the mailbox's rules put it (ADR-0008), and answers it when owed. The
	 * arrival rings no more, so the alarm is set to what still waits.
	 */
	async fileArrival(id: string, filed: originals.Filed) {
		const done = await rules.file(this.ctx, id, filed, Date.now());
		if (done !== "too_large") await alarm.set(this.ctx.storage, Date.now());
		return done;
	}
	async filesStored(emailId: string, fileIds: string[]) {
		return originals.filesStored(this.ctx.storage, emailId, fileIds);
	}
	/**
	 * The consumer claims an arrival before it parses it, and the attempt is counted; `busy`
	 * while another delivery of its pointer holds it, `null` when it was filed or removed.
	 */
	async claimArrival(id: string) {
		return originals.claimArrival(this.ctx.storage, id, Date.now());
	}
	/** Where a message's original is. For the Worker's two routes only: never an answer. */
	async originalOf(id: string) {
		return originals.originalOf(this.ctx.storage, id);
	}
	/** The keys of every object a message has, to delete them before its rows. */
	async messageKeys(id: string) {
		if (submissions.inScheduled(this.ctx.storage.sql, id)) return SCHEDULED;
		return originals.messageKeys(this.ctx.storage, id);
	}
	/** The keys of everything this mailbox has in the bucket, by kind (ADR-0032, decision 15). */
	async allKeys() {
		return deletion.keysOf(this.ctx.storage);
	}
	/** What is left after a purge: rows of messages, files, arrivals and exports (decision 15). */
	async rowsLeft() {
		return deletion.rowsLeft(this.ctx.storage.sql);
	}

	/** A stored file by its id. One whose bytes have not arrived does not exist yet. */
	async getAttachment(id: string) {
		return (
			this.db
				.select()
				.from(schema.attachments)
				.where(and(eq(schema.attachments.id, id), isNull(schema.attachments.uploading_since)))
				.get() ?? null
		);
	}

	// ── Drafts and their files (ADR-0011, ./drafts) ────────────────

	/** Weighed against the instance's `limit` first (ADR-0027, decision 7; `./room`). */
	async saveDraft(id: string, fields: drafts.DraftFields, limit: number) {
		room.weighAddedData(this.ctx, limit);
		return drafts.saveDraft(this.ctx.storage, id, fields, Date.now());
	}
	async declareFile(draftId: string, file: Parameters<typeof drafts.declareFile>[2]) {
		return drafts.declareFile(this.ctx.storage, draftId, file, Date.now());
	}
	async draftFile(draftId: string, fileId: string) {
		return drafts.draftFile(this.ctx.storage, draftId, fileId);
	}
	async markStored(draftId: string, fileId: string, type?: string) {
		return drafts.markStored(this.ctx.storage, draftId, fileId, type);
	}
	async removeFile(draftId: string, fileId: string) {
		return drafts.removeFile(this.ctx.storage, draftId, fileId);
	}
	async holdsFiles(id: string) {
		return drafts.holdsFiles(this.ctx.storage, id);
	}

	// ── Outgoing mail (ADR-0016, ./submissions, ./leaving, ./alarm) ─

	/**
	 * Takes a message a person sent: it waits in Scheduled and leaves at its time. Nothing is
	 * handed to the sending service here. The assistant and MCP get a handle on the mailbox
	 * without this method and the three after it (`agent/tools.ts`).
	 */
	async submit(message: submissions.ToTake) {
		const taken = submissions.take(this.ctx.storage, message, Date.now());
		if (!("refused" in taken)) await alarm.set(this.ctx.storage, Date.now());
		return taken;
	}
	/** Takes a waiting message back into Drafts, or the mark off a message that failed. */
	async unsend(id: string) {
		const back = submissions.takeBack(this.ctx.storage, id, Date.now());
		if (back === "draft") await alarm.set(this.ctx.storage, Date.now());
		return back;
	}
	/** Gives a waiting message a new time; `by` is whose right is asked when it leaves. */
	async reschedule(id: string, sendAt: number, by: string) {
		const given = submissions.giveTime(this.ctx.storage, id, sendAt, by, Date.now());
		if (typeof given !== "string") await alarm.set(this.ctx.storage, Date.now());
		return given;
	}
	/**
	 * The alarm: mail whose time has come leaves, and the alarm is set to the next time. It
	 * catches its own errors (`./alarm`), and like every write it tells the open app, unless all
	 * it wrote was what no read of mail shows (`live.unseenRun`).
	 */
	async alarm() {
		await alarm.wake({ ctx: this.ctx, env: this.env, answerWithinMs: this.answerWithinMs });
	}

	// ── Rules for incoming mail (ADR-0008, ./rules, ./auto-reply) ──
	// The assistant and MCP get a handle on the mailbox without these (`agent/tools.ts`).

	async getRules() {
		return rules.list(this.ctx.storage.sql);
	}
	async setRules(list: Parameters<typeof rules.replace>[1], by: string) {
		return rules.replace(this.ctx.storage, list, by, Date.now());
	}
	async blockSender(sender: string, by: string) {
		return rules.block(this.ctx.storage, sender, by, Date.now());
	}
	async unblockSender(sender: string) {
		return rules.unblock(this.ctx.storage.sql, sender);
	}
	async getAutoReply() {
		return autoReply.read(this.ctx.storage.sql);
	}
	async setAutoReply(reply: Parameters<typeof autoReply.save>[1], by: string) {
		return autoReply.save(this.ctx.storage.sql, reply, by, Date.now());
	}
	// The addresses whose remote images are shown (ADR-0021, ./image-senders): no tool's either.
	async getImageSenders() {
		return imageSenders.list(this.ctx.storage.sql);
	}
	async addImageSender(sender: string, by: string) {
		return imageSenders.add(this.ctx.storage, sender, by, Date.now());
	}
	async removeImageSender(sender: string) {
		return imageSenders.remove(this.ctx.storage.sql, sender);
	}

	// ── Snooze and mute (ADR-0010, ./snooze, ./mute) ───────────────
	// Waking snoozed mail is the first entry of the alarm (`./alarm`).

	/** Snoozes a message's conversation until a time still to come; the route checked it. */
	async snooze(emailId: string, until: number) {
		const done = snooze.snooze(this.ctx.storage, emailId, until);
		if (typeof done === "object") await alarm.set(this.ctx.storage, Date.now());
		return done;
	}
	/** Brings a message's snoozed conversation back now. */
	async unsnooze(emailId: string) {
		const done = snooze.unsnooze(this.ctx.storage, emailId, Date.now());
		if (typeof done === "object") await alarm.set(this.ctx.storage, Date.now());
		return done;
	}
	async mute(emailId: string) {
		return mute.mute(this.ctx.storage, emailId);
	}
	async unmute(emailId: string) {
		return mute.unmute(this.ctx.storage, emailId);
	}

	// ── Reporting phishing (ADR-0034, ./phishing): no tool's, and nothing leaves ──

	/** Marks a received message as reported by a person, and moves it to Spam. */
	async reportPhishing(emailId: string, by: string) {
		return phishing.report(this.ctx.storage, emailId, by, Date.now());
	}
	/** Takes the mark off and moves nothing. */
	async clearPhishing(emailId: string) {
		return phishing.clear(this.ctx.storage.sql, emailId);
	}

	// ── Known addresses (ADR-0012, ./known) ────────────────────────
	// A mailbox learns an address in one place: where a message has left (`./leaving`).

	/** The known addresses that what is typed could become: a handful, best first. */
	async completeAddress(typed: string) {
		return known.complete(this.ctx.storage.sql, typed);
	}
	async forgetAddress(id: string) {
		return known.forgetOne(this.ctx.storage.sql, id);
	}
	async forgetAddresses() {
		return known.forgetAll(this.ctx.storage.sql);
	}

	// ── Folders (Drizzle) ──────────────────────────────────────────

	/** The place a message is in, or null when there is none of that id. */
	#placeOf(id: string): string | null {
		const row = [...this.ctx.storage.sql.exec(`SELECT folder_id FROM emails WHERE id = ?1`, id)][0];
		return row === undefined ? null : String(row.folder_id);
	}
	async figures() {
		return figures.figuresOf(this.ctx.storage.sql, Date.now());
	}

	async getFolders() {
		const result = this.db
			.select({
				id: schema.folders.id,
				name: schema.folders.name,
				unreadCount:
					sql<number>`COALESCE(SUM(CASE WHEN ${schema.emails.read} = 0 THEN 1 ELSE 0 END), 0)`.mapWith(
						Number,
					),
				messages: sql<number>`COUNT(${schema.emails.id})`.mapWith(Number),
			})
			.from(schema.folders)
			.leftJoin(schema.emails, eq(schema.emails.folder_id, schema.folders.id))
			.groupBy(schema.folders.id, schema.folders.name)
			.all();
		// How many wait to leave, and how many drafts came back unsent (ADR-0016, decision 9).
		// Beside Drafts the number is how many drafts there are (#123).
		const marks = submissions.placeMarks(this.ctx.storage.sql);
		return result.map(({ messages, ...place }) =>
			place.id === Folders.SCHEDULED
				? { ...place, waiting: marks.waiting }
				: place.id === Folders.DRAFT
					? { ...place, drafts: messages, notSent: marks.notSent }
					: place,
		);
	}

	// ── Labels (ADR-0007; the SQL is in ./labels) ─────────────────

	/**
	 * The same rows, each with the labels its conversation carries, whether it carries files
	 * (#114), what a message says about its way out (ADR-0016), whether its conversation is muted
	 * and when it comes back from Snoozed (ADR-0010), its sender's name (ADR-0033) and whether it
	 * was reported as phishing, without who reported it (ADR-0034).
	 */
	#shown<T extends object>(list: T[]) {
		const { sql } = this.ctx.storage;
		const marked = phishing.withPhishing(sql, withSenderNames(sql, list));
		return snooze.withQuiet(
			sql,
			files.withFiles(sql, submissions.withSubmissions(sql, labels.withLabels(sql, marked))),
		);
	}

	async getLabels() {
		return labels.listLabels(this.ctx.storage.sql);
	}

	async createLabel(name: string, color: number) {
		return labels.createLabel(this.ctx.storage.sql, name, color);
	}

	async updateLabel(id: string, change: { name?: string; color?: number }) {
		return labels.updateLabel(this.ctx.storage.sql, id, change);
	}

	async deleteLabel(id: string) {
		return labels.deleteLabel(this.ctx.storage, id);
	}

	async labelConversation(emailId: string, add: string[], remove: string[]) {
		if (submissions.inScheduled(this.ctx.storage.sql, emailId)) return SCHEDULED;
		return labels.labelConversation(this.ctx.storage, emailId, add, remove);
	}

	/**
	 * Moves one message. Scheduled is neither a source nor a target: a message enters and
	 * leaves it only by being sent, taken back or let go (ADR-0016, decision 2). Sent is never a
	 * target, since a message is there because the sending service took it, and Drafts takes
	 * back only a draft, which is how the app undoes deleting one (issue #31). Snoozed is filled
	 * only by snoozing, which takes a time, and a move out of it ends the snooze (ADR-0010).
	 */
	async moveEmail(id: string, folderId: string) {
		if (folderId === Folders.SCHEDULED) return SCHEDULED;
		if (submissions.inScheduled(this.ctx.storage.sql, id)) return SCHEDULED;
		if (folderId === Folders.SENT || folderId === Folders.SNOOZED) return NOT_A_TARGET;
		if (folderId === Folders.DRAFT && !drafts.writtenHere(this.ctx.storage.sql, id)) {
			return NOT_A_TARGET;
		}
		const folder = this.db
			.select({ id: schema.folders.id })
			.from(schema.folders)
			.where(eq(schema.folders.id, folderId))
			.get();

		if (!folder) return false;

		this.ctx.storage.sql.exec(
			`UPDATE emails SET folder_id = ?1, ${snooze.OUT_OF_SNOOZED} WHERE id = ?2`,
			folderId,
			id,
		);

		return true;
	}

	// ── Deeds on many conversations (ADR-0014, ./deeds) ───────────

	/** Acts on the ticked lines at once, or counts what a filter finds and changes nothing. */
	async bulk(request: deeds.DeedRequest) {
		return deeds.begin(this.ctx.storage, request, Date.now());
	}
	/**
	 * One step of a filter deed that was asked for, from its page. The alarm is set for the
	 * moment the page counts as left, when the mailbox finishes the deed by itself (issue #35).
	 */
	async runDeed(deedId: string) {
		const step = steps.run(this.ctx.storage, deedId, Date.now());
		if (typeof step !== "string") await alarm.set(this.ctx.storage, Date.now());
		return step;
	}
	/**
	 * One step of taking a deed back, from its page; finished by the alarm in the same way. A
	 * conversation it puts back into Snoozed keeps its time.
	 */
	async undoDeed(deedId: string) {
		const step = steps.undo(this.ctx.storage, deedId, Date.now());
		if (typeof step !== "string") await alarm.set(this.ctx.storage, Date.now());
		return step;
	}

	// ── Search (./search) ──────────────────────────────────────────

	async searchEmails(
		options: SearchFilterOptions & { page?: number; limit?: number; order?: ListOrder },
	) {
		return this.#shown(searchEmails(this.ctx.storage.sql, options));
	}

	/** Count total search results matching the given filters (for pagination). */
	async countSearchResults(options: SearchFilterOptions) {
		return countSearchResults(this.ctx.storage.sql, options);
	}

	/** How many messages the index has not reached yet (ADR-0031, decision 11). */
	async searchIndexing() {
		return unindexedCount(this.ctx.storage.sql);
	}

	// ── Threading helpers (raw SQL) ────────────────────────────────

	/** The conversation an incoming message joins by what it says it answers (./threads). */
	async findThreadOfReferences(messageIds: string[], subject: string) {
		return threadOfReferences(this.ctx.storage.sql, messageIds, subject);
	}

	async findThreadBySubject(subject: string, senderAddress?: string): Promise<string | null> {
		return threadOfSubject(this.ctx.storage.sql, subject, senderAddress);
	}

	// ── Emptying (ADR-0009, ./emptying) ────────────────────────────

	/** One batch of what a scope of Trash or Spam held at `before`, and its objects. */
	async batchToEmpty(place: string, before: string, scope?: emptying.EmptyScope, expect?: number) {
		return emptying.batchToEmpty(this.ctx.storage, place, before, scope, expect);
	}
	/** Deletes the rows of a named batch, after its objects are gone (ADR-0009, ./emptying). */
	async emptyBatch(
		place: string,
		before: string,
		ids: string[],
		scope?: emptying.EmptyScope,
	): Promise<emptying.EmptiedBatch> {
		return emptying.emptyBatch(this.ctx.storage, place, before, ids, scope);
	}
	/** What a search finds in Trash or Spam, counted before any of it is deleted for good. */
	async countToEmpty(place: string, before: string, filter: BulkFilter) {
		return emptying.countToEmpty(this.ctx.storage, place, before, filter);
	}

	// ── Email creation (Drizzle) ───────────────────────────────────

	/** Delete everything this mailbox holds (rule S13; ADR-0032, decision 15; `./deletion`). */
	async purge() {
		return deletion.purge({ ctx: this.ctx, env: this.env });
	}

	// ── Exports (ADR-0032, ./exports, ./export-steps) ──────────────

	/** Starts an export for `person`, under `mailboxId`, the index's id; the alarm makes it. */
	async askExport(mailboxId: string, person: string) {
		const asked = exporting.ask(this.ctx.storage.sql, mailboxId, person, Date.now());
		if (typeof asked !== "string") await alarm.set(this.ctx.storage, Date.now());
		return asked;
	}
	async exportsOf(person: string) {
		return exporting.listFor(this.ctx, person);
	}
	async exportFor(id: string, person: string) {
		return exporting.downloadOf(this.ctx, id, person, Date.now());
	}
	async deleteExport(id: string, person: string) {
		const owner = { ctx: this.ctx, env: this.env };
		const deleted = await exporting.remove(owner, id, person, Date.now());
		await alarm.set(this.ctx.storage, Date.now());
		return deleted;
	}
	/** The Worker says that `person`'s membership changed: their right is asked again. */
	async recheckExports(person: string) {
		if (exporting.recheck(this.ctx.storage.sql, person, Date.now()) === 0) return false;
		await alarm.set(this.ctx.storage, Date.now());
		return true;
	}

	/**
	 * Stores a message the mailbox's people, its assistant or a program wrote, weighed against
	 * the instance's `limit` first (ADR-0027, decision 7; `./room`).
	 */
	async createEmail(
		folder: string,
		email: EmailData,
		attachments: AttachmentData[],
		limit: number,
	) {
		room.weighAddedData(this.ctx, limit);
		storing.createEmail(this.ctx.storage, this.db, folder, email, attachments);
	}
}
