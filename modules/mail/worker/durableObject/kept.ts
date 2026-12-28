// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What the mailbox keeps in the bucket, in bytes (ADR-0047): the originals of its messages, the
 * arrivals not filed yet, and the files of its messages. The bucket is not asked: every object's
 * size is in the row that names it. An export is not counted: it is one person's, and gone after
 * three days (ADR-0032), so a size every member sees does not tell that one was made.
 *
 * **The index.** A message's `raw_size` stands behind its text in the row, so adding it up from
 * the table would read every message whole. A small index holds the sizes alone. It is not one of
 * the mailbox's migrations: those run when the object wakes, and one that fails for want of room
 * would leave a full mailbox that cannot be opened (ADR-0040, "What is not decided here"). It is
 * made the first time the size is asked for while there is room (`indexSizes`, called by
 * `../lib/room`), and until then the answer is `null`: not known, and never zero.
 */
import { errorFields, log } from "@podbay/platform/log";
import { isFullError } from "../../shared/storage";

const INDEX = "idx_emails_raw_size";

function indexed(sql: SqlStorage): boolean {
	return (
		[...sql.exec(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1`, INDEX)].length >
		0
	);
}

/** The bytes this mailbox keeps in the bucket, or `null` while its sizes are not indexed. */
export function bucketBytes(sql: SqlStorage): number | null {
	if (!indexed(sql)) return null;
	const row = [
		...sql.exec(
			`SELECT
				(SELECT COALESCE(SUM(raw_size), 0) FROM emails INDEXED BY ${INDEX} WHERE raw_size IS NOT NULL)
				+ (SELECT COALESCE(SUM(raw_size), 0) FROM arrivals)
				+ (SELECT COALESCE(SUM(size), 0) FROM attachments WHERE uploading_since IS NULL) AS n`,
		),
	][0];
	return Number(row?.n ?? 0);
}

/** The objects that tried to make the index since they woke. In memory only. */
const TRIED = new WeakSet<DurableObjectState>();

/**
 * Makes the index and answers the size. Asked for only while the mailbox has room, and tried once
 * in each time the object is awake. When the database has no room for it after all (the instance's
 * limit set higher than the account's), the size stays not known and nothing else follows: it is
 * not remembered as a full mailbox, since no mail and no person's write was refused.
 */
export function indexSizes(ctx: DurableObjectState): number | null {
	const { sql } = ctx.storage;
	if (TRIED.has(ctx)) return bucketBytes(sql);
	TRIED.add(ctx);
	try {
		sql.exec(`CREATE INDEX IF NOT EXISTS ${INDEX} ON emails(raw_size) WHERE raw_size IS NOT NULL`);
	} catch (error) {
		if (!isFullError(error)) throw error;
		log.error("storage.sizes_not_indexed", errorFields(error));
		return null;
	}
	return bucketBytes(sql);
}
