// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How much room the mailbox has (ADR-0027, decision 6; ADR-0040, decisions 2 and 4).
 *
 * **The size** is what the object reads of its own database, `databaseSize`, and nothing else:
 * no allowed pragma counts free pages (docs/cloudflare/ledger.json,
 * `runtime.durable_objects.sql.databaseSize`, `runtime.durable_objects.sql.pragmas`). The limit
 * is the instance's, which only the Worker reads; the object is handed it where it decides.
 *
 * **The memory of being full** is kept here, in memory only and never in the database, which
 * may have no room for it. When a write of the object fails as full, the time is kept, and until
 * a delete for good succeeds or a minute has passed every method that would write anything but
 * `DELETE` is refused without being tried (`refusedWhileFull`), so one full error is not followed
 * by another that would break the object (`runtime.durable_objects.sqlite_full.transaction`). An
 * object woken fresh knows nothing, and learns at its first failure.
 *
 * **The methods** fall in three groups, and `test/workerd/full-mailbox.test.ts` holds them
 * against the object: those that only read; those that delete for good, which write nothing but
 * `DELETE` (ADR-0040, decision 2); and every other, which writes, and is refused while the
 * object remembers. A method written tomorrow is in the last group until it is placed.
 */
import {
	isFullError,
	NO_ROOM,
	REMEMBERED_FULL,
	type Room,
	takesAddedData,
} from "../../shared/storage";
import { MAX_ROW_BYTES } from "./originals";

/** How long the object remembers a full error without a delete for good (ADR-0040, decision 4). */
export const REMEMBERED_FOR_MS = 60_000;

/** The methods that only read: they are answered whatever the object remembers. */
export const READING: readonly string[] = [
	"allKeys",
	"arrivalOf",
	"batchToEmpty",
	"bucketBytes",
	"closeLive",
	"completeAddress",
	"countEmails",
	"countSearchResults",
	"countThreadedEmails",
	"countToEmpty",
	"draftFile",
	"exportFor",
	"exportsOf",
	"fetch",
	"figures",
	"findThreadBySubject",
	"findThreadOfReferences",
	"getAttachment",
	"getAutoReply",
	"getEmail",
	"getEmails",
	"getFolders",
	"getImageSenders",
	"getLabels",
	"getRules",
	"getThreadEmails",
	"getThreadedEmails",
	"getTrustedSenders",
	"holdsFiles",
	"messageKeys",
	"originalOf",
	"provenSender",
	"room",
	"rowsLeft",
	"searchEmails",
	"searchIndexing",
	"threadOf",
	"waitingArrivals",
	"webSocketClose",
	"webSocketMessage",
];

/**
 * The methods that delete for good. In the call that deletes they write nothing but `DELETE`: no
 * `INSERT`, no `UPDATE`, no alarm set and no counter moved (ADR-0040, decision 2). A path added
 * later that deletes for good keeps their form and joins them here.
 */
export const DELETING: readonly string[] = ["deleteEmail", "emptyBatch", "purge"];

/** Whether the object refuses this method while it remembers being full. */
export function refusedWhileFull(method: string): boolean {
	return !READING.includes(method) && !DELETING.includes(method);
}

/** When each object last met a full error, by its state. In memory only. */
const REMEMBERED = new WeakMap<DurableObjectState, number>();

/** A write of this object failed as full, now. */
export function rememberFull(ctx: DurableObjectState, now: number): void {
	REMEMBERED.set(ctx, now);
}

/** A delete for good succeeded: there may be room again. */
export function forgetFull(ctx: DurableObjectState): void {
	REMEMBERED.delete(ctx);
}

/** Whether the object remembers a full error from less than a minute ago. */
export function remembersFull(ctx: DurableObjectState, now: number): boolean {
	const at = REMEMBERED.get(ctx);
	if (at === undefined) return false;
	if (now - at < REMEMBERED_FOR_MS && now >= at) return true;
	REMEMBERED.delete(ctx);
	return false;
}

/** The object's size and its memory: what the Worker weighs against the limit. */
export function roomOf(ctx: DurableObjectState, now: number): Room {
	return { used: ctx.storage.sql.databaseSize, full: remembersFull(ctx, now) };
}

/**
 * What the arrivals that were begun and not filed yet will add when they are (a review of
 * ADR-0027 on 2026-11-30): each counts its size, bounded by the largest row a message can make,
 * since a larger one is filed with its original alone. So mail that arrives faster than it is
 * filed cannot carry a mailbox from below 95 percent past its limit.
 */
export function waitingWeight(sql: SqlStorage): number {
	const row = [
		...sql.exec(`SELECT COALESCE(SUM(MIN(raw_size, ?1)), 0) AS n FROM arrivals`, MAX_ROW_BYTES),
	][0];
	return Number(row?.n ?? 0);
}

/** The room an arrival is weighed by: the size, and what waits to be filed. */
export function arrivalRoomOf(ctx: DurableObjectState, now: number): Room {
	const room = roomOf(ctx, now);
	return { ...room, used: room.used + waitingWeight(ctx.storage.sql) };
}

/** The refusal of a method the object does not try while it remembers being full. */
export function rememberedRefusal(): Error {
	return new Error(REMEMBERED_FULL);
}

/**
 * Every write of a draft or of a message stored by the mailbox's own people, its assistant or a
 * program's key is weighed here (ADR-0027, decision 7): from 98 percent of the instance's `limit`,
 * or while the object remembers being full, it is refused with `NO_ROOM`, which is answered as
 * `MAILBOX_FULL` and is not remembered as a full error.
 */
export function weighAddedData(ctx: DurableObjectState, limit: number): void {
	if (!handedLimit(limit)) return;
	if (!takesAddedData(roomOf(ctx, Date.now()), limit)) throw new Error(NO_ROOM);
}

/**
 * Whether a caller handed a limit. A Worker of a version before ADR-0027 that reaches an object
 * of this one hands none (whether a deployment can pair them is not verified); its call is then
 * not weighed, as it was not before, rather than every arrival of it answered `full`, which that
 * Worker would not read and would store the bytes of a message with no row. The platform's own
 * full error still stands. Every caller of this version hands one; the types require it.
 */
export function handedLimit(limit: unknown): limit is number {
	return typeof limit === "number" && limit > 0;
}

/**
 * Around one call of a method: refused before it runs while the object remembers being full and
 * it would write; a full error a method that writes meets is remembered (a read cannot fill the
 * database); a delete for good that removed rows forgets (`changed` says whether the call
 * changed a row), and one that found nothing to delete forgets nothing.
 */
export async function guarded<T>(
	ctx: DurableObjectState,
	method: string,
	run: () => Promise<T>,
	changed: () => boolean,
): Promise<T> {
	if (refusedWhileFull(method) && remembersFull(ctx, Date.now())) throw rememberedRefusal();
	try {
		const answer = await run();
		if (DELETING.includes(method) && changed()) forgetFull(ctx);
		return answer;
	} catch (error) {
		if (isFullError(error) && !READING.includes(method)) rememberFull(ctx, Date.now());
		throw error;
	}
}
