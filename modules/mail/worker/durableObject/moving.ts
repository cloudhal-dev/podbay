// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Old files are moved under the mailbox's id (ADR-0029, decision 12), a batch at each run of
 * the mailbox's alarm, after snoozed mail, outgoing mail and deeds (`./alarm`).
 *
 * A file stored before ADR-0029 has no `storage_key`: its key is built from its row, with the
 * file's name in it. Each such file is moved in four steps, and a run stopped between any two
 * leaves the file readable and no object that no row names:
 *
 *   1. its row gets the new key in `storage_key_next`, before a byte is written;
 *   2. the bytes are read under the old key and written under the new one;
 *   3. one statement makes the new key `storage_key` and keeps the old one in
 *      `storage_key_next`, as the object still to delete;
 *   4. the old object is deleted, and then `storage_key_next` is emptied.
 *
 * Until step 3 the file is read under its old key, and from step 3 under its new one, whose
 * bytes are there. Every delete reads both columns (`fileKeys` in `./drafts`), so a message or a
 * mailbox deleted while a file is half moved loses both objects. A file whose bytes are on their
 * way (a draft's, `uploading_since`) is left until they have arrived. A file whose bytes were
 * never there gets its new key all the same: it was missing before and is missing after.
 *
 * Originals are not moved: their keys already say nothing (decision 12).
 */
import type { MailEnv as Env } from "../env";
import { newFileKey } from "../lib/storage-keys";
import { type FileRow, fileKey, KEY_COLUMNS } from "./drafts";
import * as identity from "./identity";

/** How many old files one run of the alarm moves. */
export const MOVED_AT_ONCE = 50;

/** The files that still have a step to take. */
const UNMOVED = `(storage_key IS NULL AND uploading_since IS NULL) OR storage_key_next IS NOT NULL`;

type Row = Pick<FileRow, "id" | "email_id" | "filename" | "storage_key" | "storage_key_next">;

/** The mailbox's id, when it knows it: no file is moved under a prefix it does not know. */
function mailboxIdOf(sql: SqlStorage): string | null {
	return identity.read(sql)?.mailbox_id ?? null;
}

/** When the alarm should run for this kind: now, while an old file is left and the id is known. */
export function movingTimes(sql: SqlStorage, now: number): number[] {
	if (mailboxIdOf(sql) === null) return [];
	return [...sql.exec(`SELECT 1 FROM attachments WHERE ${UNMOVED} LIMIT 1`)].length > 0
		? [now]
		: [];
}

/** One file, from whatever step it was left at. */
async function moveOne(sql: SqlStorage, bucket: Env["BUCKET"], mailboxId: string, row: Row) {
	// Step 4 was left: the object under the old key is still to go.
	if (typeof row.storage_key === "string" && typeof row.storage_key_next === "string") {
		await bucket.delete(row.storage_key_next);
		sql.exec(`UPDATE attachments SET storage_key_next = NULL WHERE id = ?1`, row.id);
		return;
	}
	const old = fileKey(row);
	// 1. The row names the new key before a byte is written under it.
	let next = row.storage_key_next ?? null;
	if (next === null) {
		next = newFileKey(mailboxId);
		const named = sql.exec(
			`UPDATE attachments SET storage_key_next = ?1
			 WHERE id = ?2 AND storage_key IS NULL AND storage_key_next IS NULL`,
			next,
			row.id,
		);
		if (named.rowsWritten === 0) return;
	}
	// 2. The bytes, read whole and written under the new key.
	const object = await bucket.get(old);
	if (object !== null) await bucket.put(next, await object.arrayBuffer());
	// 3. The new key becomes the file's; the old one is kept as the object still to delete.
	const moved = sql.exec(
		`UPDATE attachments SET storage_key = storage_key_next, storage_key_next = ?1
		 WHERE id = ?2 AND storage_key IS NULL AND storage_key_next = ?3`,
		old,
		row.id,
		next,
	);
	if (moved.rowsWritten === 0) {
		// The file was deleted meanwhile, with both its keys: what was just written is no row's.
		await bucket.delete(next);
		return;
	}
	// 4. The old object goes, and then the row stops naming it.
	await bucket.delete(old);
	sql.exec(`UPDATE attachments SET storage_key_next = NULL WHERE id = ?1`, row.id);
}

/** A run: up to fifty old files, one after the other. Answers nothing: the next run is `now`. */
export async function moveFiles(object: {
	ctx: DurableObjectState;
	env: Env;
}): Promise<number | undefined> {
	const { sql } = object.ctx.storage;
	const mailboxId = mailboxIdOf(sql);
	if (mailboxId === null) return undefined;
	const rows = [
		...sql.exec(`SELECT ${KEY_COLUMNS} FROM attachments WHERE ${UNMOVED} LIMIT ?1`, MOVED_AT_ONCE),
	] as unknown as Row[];
	for (const row of rows) await moveOne(sql, object.env.BUCKET, mailboxId, row);
	return undefined;
}
