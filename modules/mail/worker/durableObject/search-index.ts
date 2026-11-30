// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The mailbox's full-text index (ADR-0031), in its own database.
 *
 * `search` is a contentless-delete table of the full-text module: it keeps the words of each
 * message and not its text, and takes `DELETE`. `search_rows` gives each message the number the
 * index needs (`n`). Both are made by the migration `24_search`, with the trigger `search_forget`,
 * which removes a message's index row and its number whenever its row of `emails` is deleted:
 * every path that deletes for good, and `purge`, leaves nothing of a message in the index.
 *
 * **Written where the row is** (decision 5), in the same transaction: when an arrival is filed,
 * when a draft is saved, when a draft becomes a message that waits, and when the assistant writes
 * one. Moving, marking, labelling, snoozing and muting change no column the index reads.
 *
 * **Mail that was there before** is indexed by the alarm, `INDEXED_AT_ONCE` messages a run,
 * newest first (decision 10); until it is done, a message without a number is searched the old
 * way (`./search`). Each wake stays as small as before: the migration only makes the tables.
 */
import { errorFields, log } from "@podbay/platform/log";
import { indexedSender, type SearchableRow, searchTextOf } from "../../shared/search-text";

/** Messages indexed by one run of the alarm (decision 10). */
export const INDEXED_AT_ONCE = 200;

/**
 * Writes one message's index row, in place of the one it had. The caller is inside the
 * transaction that wrote the message's row. Nothing when there is no such message.
 */
export function indexMessage(sql: SqlStorage, emailId: string): void {
	const row = [
		...sql.exec(
			`SELECT subject, sender, recipient, cc, bcc, body, unparsed FROM emails WHERE id = ?1`,
			emailId,
		),
	][0] as unknown as SearchableRow | undefined;
	if (row === undefined) return;
	const text = searchTextOf(row);
	const known = [...sql.exec(`SELECT n FROM search_rows WHERE email_id = ?1`, emailId)][0];
	let n: number;
	if (known === undefined) {
		n = Number(
			[...sql.exec(`INSERT INTO search_rows (email_id) VALUES (?1) RETURNING n`, emailId)][0]?.n,
		);
	} else {
		n = Number(known.n);
		sql.exec(`DELETE FROM search WHERE rowid = ?1`, n);
	}
	sql.exec(
		`INSERT INTO search (rowid, subject, sender, recipients, text) VALUES (?1, ?2, ?3, ?4, ?5)`,
		n,
		text.subject,
		text.sender,
		text.recipients,
		text.text,
	);
}

/**
 * The index row of a message whose row was just written, from inside that transaction. Writing
 * the index never stops a message from being stored: when it fails, the message is left without
 * a number, found the old way, and the alarm indexes it again.
 */
export function indexWritten(sql: SqlStorage, emailId: string): void {
	try {
		indexMessage(sql, emailId);
	} catch (error) {
		log.error("search.index_failed", { emailId, ...errorFields(error) });
		try {
			sql.exec(
				`DELETE FROM search WHERE rowid IN (SELECT n FROM search_rows WHERE email_id = ?1)`,
				emailId,
			);
			sql.exec(`DELETE FROM search_rows WHERE email_id = ?1`, emailId);
		} catch (again) {
			log.error("search.index_failed", { emailId, ...errorFields(again) });
		}
	}
}

/** How many messages have no number in the index yet: what `GET …/search` says as `indexing`. */
export function unindexedCount(sql: SqlStorage): number {
	const row = [
		...sql.exec(`SELECT (SELECT COUNT(*) FROM emails) - (SELECT COUNT(*) FROM search_rows) AS n`),
	][0];
	return Math.max(0, Number(row?.n ?? 0));
}

/** The alarm's times for the index: now while a message waits for its number, else none. */
export function indexingTimes(sql: SqlStorage, now: number): number[] {
	return unindexedCount(sql) > 0 ? [now] : [];
}

/**
 * A run of the alarm: the newest `INDEXED_AT_ONCE` messages that have no number get one, each in
 * a transaction of its own. A message whose words cannot be written is given a row with its sender
 * alone, and logged by its id, so it is not tried at every run for ever.
 */
export async function indexSome(object: { ctx: DurableObjectState }): Promise<undefined> {
	const { storage } = object.ctx;
	const waiting = [
		...storage.sql.exec(
			`SELECT e.id FROM emails e
			 WHERE NOT EXISTS (SELECT 1 FROM search_rows r WHERE r.email_id = e.id)
			 ORDER BY e.date DESC LIMIT ?1`,
			INDEXED_AT_ONCE,
		),
	].map((row) => String(row.id));
	for (const id of waiting) {
		try {
			storage.transactionSync(() => indexMessage(storage.sql, id));
		} catch (error) {
			log.error("search.index_failed", { emailId: id, ...errorFields(error) });
			storage.transactionSync(() => indexEmpty(storage.sql, id));
		}
	}
	return undefined;
}

/**
 * A number and an index row with the sender alone, for a message whose other words could not be
 * written: it is still found by `from:`.
 */
function indexEmpty(sql: SqlStorage, emailId: string): void {
	if ([...sql.exec(`SELECT 1 FROM search_rows WHERE email_id = ?1`, emailId)].length > 0) return;
	const sender = [...sql.exec(`SELECT sender FROM emails WHERE id = ?1`, emailId)][0]?.sender;
	const n = Number(
		[...sql.exec(`INSERT INTO search_rows (email_id) VALUES (?1) RETURNING n`, emailId)][0]?.n,
	);
	sql.exec(
		`INSERT INTO search (rowid, subject, sender, recipients, text) VALUES (?1, '', ?2, '', '')`,
		n,
		indexedSender(typeof sender === "string" ? sender : null),
	);
}
