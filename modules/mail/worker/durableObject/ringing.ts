// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The mailbox rings the inbound queue for what waits (ADR-0030, decisions 4, 5 and 9).
 *
 * When the `email` handler has stored an arrival's original, it tells the mailbox (`arrived`).
 * The mailbox marks the arrival to ring again in fifteen minutes and sends its pointer to the
 * queue; the Worker's consumer files it (`../filing.ts`). When the send fails the arrival keeps
 * its time and the call still answers: the alarm rings for it (`ring`, an entry of `./alarm`),
 * ten at a run, each time moving its time fifteen minutes on, until something files or removes
 * it. The alarm never removes an arrival: only filing does, or `dropArrival` when its original
 * is not there.
 *
 * **The mailbox object is the only producer.** `sendPointer` below is the one place in the
 * Worker's code that reads the queue's binding, and `pnpm static inbound` holds it so.
 *
 * A pointer names the mailbox by its id in the index and the arrival by its id, nothing else
 * (`../lib/inbound-pointer.ts`): a queue message can be read in the account's dashboard.
 */
import { errorFields, log } from "@podbay/platform/log";
import type { MailEnv } from "../env";
import { arrivalPointer } from "../lib/inbound-pointer";
import * as identity from "./identity";
import { ARRIVAL_STALE_MS } from "./originals";

/** Arrivals whose pointer one run of the alarm sends again (decision 9). */
export const RUNG_AT_ONCE = 10;

/** What ringing needs of the mailbox object. */
export interface Ringer {
	ctx: DurableObjectState;
	env: Pick<MailEnv, "INBOUND">;
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** Moves an arrival's time to ring fifteen minutes on. `false` when there is no such arrival. */
function ringLater(sql: SqlStorage, id: string, now: number): boolean {
	return (
		sql.exec(`UPDATE arrivals SET ring_at = ?2 WHERE id = ?1`, id, iso(now + ARRIVAL_STALE_MS))
			.rowsWritten > 0
	);
}

/**
 * Sends an arrival's pointer to the inbound queue: the one place the queue's binding is read.
 * `false` when it could not be sent; the arrival keeps its time and is rung again.
 */
export async function sendPointer(object: Ringer, arrivalId: string): Promise<boolean> {
	const mailboxId = identity.read(object.ctx.storage.sql)?.mailbox_id ?? null;
	if (mailboxId === null) {
		// An object made before ADR-0029 learns its id from the Worker; until then it waits.
		log.error("inbound.ring_failed", { emailId: arrivalId, error: "no_mailbox_id" });
		return false;
	}
	try {
		await object.env.INBOUND.send(arrivalPointer(mailboxId, arrivalId), { contentType: "json" });
		log.info("inbound.queued", { emailId: arrivalId });
		return true;
	} catch (error) {
		log.warn("inbound.ring_failed", { emailId: arrivalId, ...errorFields(error) });
		return false;
	}
}

/**
 * The handler stored an arrival's original (decision 4): it rings in fifteen minutes unless it
 * is filed before, and its pointer goes to the queue now. `gone` when there is no such arrival.
 */
export async function arrived(
	object: Ringer,
	id: string,
	now: number,
): Promise<"queued" | "waiting" | "gone"> {
	if (!ringLater(object.ctx.storage.sql, id, now)) return "gone";
	return (await sendPointer(object, id)) ? "queued" : "waiting";
}

/** The alarm's times for arrivals: the earliest time one rings. */
export function ringingTimes(sql: SqlStorage, _now: number): number[] {
	const row = [...sql.exec(`SELECT MIN(ring_at) AS at FROM arrivals WHERE ring_at IS NOT NULL`)][0];
	return typeof row?.at === "string" ? [Date.parse(row.at)] : [];
}

/**
 * A run of the alarm (decision 9): up to `RUNG_AT_ONCE` arrivals whose time has come ring
 * again. Each one's time moves fifteen minutes on before its pointer is sent, so a queue that
 * refuses is asked again at the next ring, and none is rung twice in one run.
 */
export async function ring(object: Ringer, clock: () => number): Promise<undefined> {
	const { sql } = object.ctx.storage;
	const now = clock();
	const due = [
		...sql.exec(
			`SELECT id FROM arrivals WHERE ring_at IS NOT NULL AND ring_at <= ?1
			 ORDER BY ring_at, id LIMIT ?2`,
			iso(now),
			RUNG_AT_ONCE,
		),
	].map((row) => String(row.id));
	for (const id of due) {
		if (ringLater(sql, id, now)) await sendPointer(object, id);
	}
	return undefined;
}
