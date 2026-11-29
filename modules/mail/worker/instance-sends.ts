// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The cap for the whole instance (rule S8): what all its mailboxes together may send in an hour
 * and in a day. A mailbox object sees only its own mail, so the count is in the index, the one
 * place every mailbox reaches (`env.DB`), in `mail_send_log` (migrations/0008_mail_send_log.sql):
 * an id and a time for each message handed to the sending service, and nothing else.
 *
 * **Taking the last place.** `takePlace` is one statement that inserts the row only while both
 * windows are below their caps. D1 runs one database's queries one at a time, and one statement
 * is all or nothing (docs/cloudflare/ledger.json, `runtime.d1.single_threaded`), so two mailboxes
 * that ask at the same moment cannot both take the last place: the second statement counts the
 * first one's row. The deletion of rows older than a day goes with it in one batch, a transaction.
 *
 * **Giving it back.** The mailbox object takes a place before its own handover (`handOver`) and
 * gives it back, by its id, when the handover does not happen or the service answers that it did
 * not take the message. A handover without an answer keeps its place: the message may have left.
 * A place that cannot be given back stays taken until it ages out: the count errs towards less.
 */
import { INSTANCE_SENDS_PER_DAY, INSTANCE_SENDS_PER_HOUR } from "./durableObject/sending";

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Takes one place in the instance's count at `now`, or `null` when a cap is reached. The answer
 * is the place's id, for giving it back.
 */
export async function takePlace(db: D1Database, now: number): Promise<string | null> {
	const id = crypto.randomUUID();
	const [, taken] = await db.batch([
		db.prepare(`delete from "mail_send_log" where "at" < ?1`).bind(now - DAY_MS),
		db
			.prepare(
				`insert into "mail_send_log" ("id", "at")
				 select ?1, ?2
				 where (select count(*) from "mail_send_log" where "at" >= ?3) < ?4
				   and (select count(*) from "mail_send_log" where "at" >= ?5) < ?6`,
			)
			.bind(id, now, now - HOUR_MS, INSTANCE_SENDS_PER_HOUR, now - DAY_MS, INSTANCE_SENDS_PER_DAY),
	]);
	return taken?.meta.changes === 1 ? id : null;
}

/** Gives a place back: the message it was taken for did not leave. */
export async function givePlace(db: D1Database, id: string): Promise<void> {
	await db.prepare(`delete from "mail_send_log" where "id" = ?1`).bind(id).run();
}

/** The moment a window that holds `cap` places or more has room again. */
async function roomAt(db: D1Database, now: number, span: number, cap: number): Promise<number> {
	const from = now - span;
	const held =
		(
			await db
				.prepare(`select count(*) as "n" from "mail_send_log" where "at" >= ?1`)
				.bind(from)
				.first<{ n: number }>()
		)?.n ?? 0;
	if (held < cap) return now;
	// When the oldest places that are too many have aged out of the window.
	const row = await db
		.prepare(
			`select "at" from "mail_send_log" where "at" >= ?1 order by "at" asc limit 1 offset ?2`,
		)
		.bind(from, held - cap)
		.first<{ at: number }>();
	return typeof row?.at === "number" ? row.at + span + 1 : now + span;
}

/** When the instance's caps allow one more message: `now` when they do already. */
export async function instanceFreeAt(db: D1Database, now: number): Promise<number> {
	return Math.max(
		await roomAt(db, now, HOUR_MS, INSTANCE_SENDS_PER_HOUR),
		await roomAt(db, now, DAY_MS, INSTANCE_SENDS_PER_DAY),
	);
}
