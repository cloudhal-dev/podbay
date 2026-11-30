// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox's exports, inside the mailbox's database (ADR-0032). This file keeps their rows: who
 * asked, the state, the key of the object, when it expires; it answers the routes and takes the
 * alarm's turn for them. The archive itself is written by `./export-steps`.
 *
 * - **One at a time** (decision 7): a second ask while one runs is `running`, and a mailbox whose
 *   rows say it would pass 10,000 parts of 16 MiB is `too_large`, before anything is written.
 * - **Only its person** (decision 10): every answer about an export compares its `user_id` with
 *   the caller's, and another person is told it does not exist. The person's right is asked again
 *   at each step of a running export and whenever the Worker says that their membership changed
 *   (`check_at`): someone who is no longer an owner loses their exports at the next run.
 * - **It expires** (decision 11): a ready export is kept for 72 hours, then its object goes and its
 *   row becomes `gone`, which says so to its person for another 72 hours and is then forgotten.
 *   A failed one is said for 72 hours too. A deleted one goes at once.
 * - **Objects before rows**: the object is deleted, and the upload aborted, before a row stops
 *   naming them; a failure in between leaves a row that names them, never an object no row names.
 */
import { errorFields, log } from "@podbay/platform/log";
import { EXPORT_KEEP_HOURS, type ExportAnswer, type ExportState } from "../../shared/exports";
import { isFullError, takesAddedData } from "../../shared/storage";
import type { MailEnv as Env } from "../env";
import { storageLimit } from "../lib/room";
import { newExportKey } from "../lib/storage-keys";
import { standingOf, writeAudit } from "../standing";
import * as identity from "./identity";
import { rememberFull, roomOf } from "./room";

/** A part of the archive: every part but the last is exactly this long (decision 6). */
export const PART_BYTES = 16 * 1024 * 1024;
/** The most parts an upload has (docs/cloudflare/ledger.json, `limit.r2.multipart_parts`). */
export const MAX_PARTS = 10_000;
/** How long a ready or failed export is kept, and a gone one remembered. */
export const KEEP_MS = EXPORT_KEEP_HOURS * 60 * 60_000;
/** How soon the alarm looks again while the mailbox is not in the index: it is being deleted. */
const GONE_AGAIN_MS = 15 * 60_000;

/** An export's row, as far as this file and the steps read it. */
export interface ExportRow {
	id: string;
	user_id: string;
	state: ExportState | "gone";
	phase: string;
	started_at: string;
	expires_at: string | null;
	object_key: string | null;
	upload_id: string | null;
	last_row: number;
	total: number;
	done: number;
	cursor_row: number;
	entry_n: number | null;
	plan: string | null;
	segment_offset: number;
	crc: number;
	entry_size: number;
	stage: string | null;
	stage_after: number;
	directory_at: number | null;
	parts: string;
	archive_size: number;
	tries: number;
	check_at: string | null;
}

interface Owner {
	ctx: DurableObjectState;
	env: Env;
}

const iso = (ms: number): string => new Date(ms).toISOString();

function hex(bytes: number): string {
	return [...crypto.getRandomValues(new Uint8Array(bytes))]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

/** An export's id: `exp_` and 32 hexadecimal characters. */
export const EXPORT_ID = /^exp_[0-9a-f]{32}$/;

export function rowOf(sql: SqlStorage, id: string): ExportRow | null {
	return (
		([...sql.exec(`SELECT * FROM exports WHERE id = ?1`, id)][0] as unknown as
			| ExportRow
			| undefined) ?? null
	);
}

/** The export being made, if one is. */
export function runningExport(sql: SqlStorage): ExportRow | null {
	return (
		([...sql.exec(`SELECT * FROM exports WHERE state = 'running' LIMIT 1`)][0] as unknown as
			| ExportRow
			| undefined) ?? null
	);
}

/**
 * What the archive would weigh at most, from the sizes the rows already hold: each original as
 * it is, each rebuilt message's text three times over (as text and as HTML, in base64), each
 * of its files in base64, and room for every header and line of the directory.
 */
export function estimate(sql: SqlStorage): number {
	const messages = [
		...sql.exec(
			`SELECT COUNT(*) AS n,
				COALESCE(SUM(CASE WHEN raw_key IS NOT NULL AND raw_key != '' THEN COALESCE(raw_size, 0)
					ELSE 3 * LENGTH(CAST(COALESCE(body, '') AS BLOB)) END), 0) AS bytes
			 FROM emails`,
		),
	][0];
	const files = [
		...sql.exec(
			`SELECT COALESCE(SUM(a.size), 0) AS bytes FROM attachments a JOIN emails e ON e.id = a.email_id
			 WHERE e.raw_key IS NULL OR e.raw_key = ''`,
		),
	][0];
	return (
		Number(messages?.bytes ?? 0) +
		Math.ceil((Number(files?.bytes ?? 0) * 4) / 3) +
		Number(messages?.n ?? 0) * 2048
	);
}

/** An export as its person is shown it. */
export function answerOf(row: ExportRow): ExportAnswer {
	return {
		id: row.id,
		state: row.state === "gone" ? "failed" : row.state,
		done: Number(row.done),
		total: Number(row.total),
		size: row.state === "ready" ? Number(row.archive_size) : null,
		startedAt: row.started_at,
		expiresAt: row.expires_at,
		// A failed export's phase says why, when the mailbox had no room (`failFull`).
		reason: row.state === "failed" && row.phase === FULL ? "full" : null,
	};
}

/** The phase a failed export is left in when the mailbox had no room for it. */
const FULL = "full";

/**
 * Exports that failed for want of room and whose row the full database would not even take the
 * mark of: they are answered from memory, by mailbox, until the object sleeps (ADR-0040, decision
 * 4 keeps a full error in memory the same way). Their rows and objects are gone already.
 */
const FAILED_FULL = new Map<string, Map<string, { person: string; answer: ExportAnswer }>>();
const failedFullOf = (ctx: DurableObjectState) => {
	const key = ctx.id.toString();
	let found = FAILED_FULL.get(key);
	if (found === undefined) {
		found = new Map();
		FAILED_FULL.set(key, found);
	}
	return found;
};

export type Asked = ExportAnswer | "running" | "too_large";

/**
 * Starts an export for `person` (decision 7): refused while one runs, and for a mailbox too large
 * for an archive. Every message stored until now is in it (decision 1); the alarm lists them
 * first. The key is made under `mailboxId`, the mailbox's id in the index, said by the Worker.
 */
export function ask(sql: SqlStorage, mailboxId: string, person: string, now: number): Asked {
	if (runningExport(sql) !== null) return "running";
	if (estimate(sql) > MAX_PARTS * PART_BYTES) return "too_large";
	const last = [
		...sql.exec(`SELECT COALESCE(MAX(rowid), 0) AS last, COUNT(*) AS n FROM emails`),
	][0];
	const id = `exp_${hex(16)}`;
	sql.exec(
		`INSERT INTO exports (id, user_id, state, phase, started_at, object_key, last_row, total)
		 VALUES (?1, ?2, 'running', 'listing', ?3, ?4, ?5, ?6)`,
		id,
		person,
		iso(now),
		newExportKey(mailboxId),
		Number(last?.last ?? 0),
		Number(last?.n ?? 0),
	);
	return answerOf(rowOf(sql, id) as ExportRow);
}

/** The exports `person` asked for and may still see, newest first. Nobody else's. */
export function listFor(ctx: DurableObjectState, person: string): ExportAnswer[] {
	const remembered = [...failedFullOf(ctx).values()]
		.filter((one) => one.person === person)
		.map((one) => one.answer);
	return [
		...remembered,
		...(
			[
				...ctx.storage.sql.exec(
					`SELECT * FROM exports WHERE user_id = ?1 AND state IN ('running', 'ready', 'failed')
					 ORDER BY started_at DESC, id`,
					person,
				),
			] as unknown as ExportRow[]
		).map(answerOf),
	];
}

export type Download =
	| { key: string; size: number; startedAt: string; messages: number }
	| "not_found"
	| "running"
	| "gone";

/**
 * What `person` may download of an export: its object, while it is ready and not expired. An
 * export that is someone else's, or not there, is `not_found` alike.
 */
export function downloadOf(
	ctx: DurableObjectState,
	id: string,
	person: string,
	now: number,
): Download {
	if (failedFullOf(ctx).get(id)?.person === person) return "gone";
	const row = rowOf(ctx.storage.sql, id);
	if (row === null || row.user_id !== person) return "not_found";
	if (row.state === "running") return "running";
	if (
		row.state !== "ready" ||
		row.object_key === null ||
		row.expires_at === null ||
		Date.parse(row.expires_at) <= now
	) {
		return "gone";
	}
	return {
		key: row.object_key,
		size: Number(row.archive_size),
		startedAt: row.started_at,
		messages: Number(row.done),
	};
}

/**
 * Whether the bucket said that a multipart upload does not exist: R2's code 10024, which the
 * Workers API puts at the end of an error's message (docs/cloudflare/ledger.json,
 * `runtime.r2.error_code.no_such_upload`). Any other error is not this one.
 */
export function noSuchUpload(error: unknown): boolean {
	return error instanceof Error && /\(10024\)\s*$/.test(error.message);
}

/**
 * Aborts an upload. One the bucket says does not exist (completed, aborted already, or expired
 * after seven days) is no longer open, and that is what was wanted. Any other error is thrown:
 * the row keeps naming the upload, so it is aborted again at the next try, since a listing of
 * the bucket does not show an upload that is open.
 */
export async function abortUpload(upload: R2MultipartUpload): Promise<void> {
	try {
		await upload.abort();
	} catch (error) {
		if (!noSuchUpload(error)) throw error;
	}
}

/**
 * The object and the upload of an export go; the caller then forgets the rows. A call that
 * fails throws, and the row still names both.
 */
async function dropObjects(bucket: Env["BUCKET"], row: ExportRow): Promise<void> {
	if (row.object_key === null) return;
	if (row.upload_id !== null) {
		await abortUpload(bucket.resumeMultipartUpload(row.object_key, row.upload_id));
	}
	await bucket.delete(row.object_key);
}

/** After its objects are gone: the export's own rows go, and its row says `gone` for a while. */
function forget(storage: DurableObjectStorage, id: string, now: number): void {
	storage.transactionSync(() => {
		storage.sql.exec(`DELETE FROM export_entries WHERE export_id = ?1`, id);
		storage.sql.exec(`DELETE FROM export_pieces WHERE export_id = ?1`, id);
		storage.sql.exec(
			`UPDATE exports SET state = 'gone', object_key = NULL, upload_id = NULL, plan = NULL,
				parts = '[]', check_at = NULL, expires_at = ?2 WHERE id = ?1`,
			id,
			iso(now + KEEP_MS),
		);
	});
}

/** What the mailbox's alarm writes to the audit log about an export by itself (decision 14). */
type Audited = {
	action:
		| "mailbox.export_finished"
		| "mailbox.export_failed"
		| "mailbox.export_expired"
		| "mailbox.export_deleted";
	row: Pick<ExportRow, "user_id" | "done" | "archive_size">;
	/** Whether the archive's size is said: only when there is an archive. */
	size: boolean;
};

/**
 * The audit log is told, with the person, the mailbox, and counts and a size only (decision 14),
 * never a word of mail. A failure is logged and changes nothing of the export.
 */
async function audit(object: Owner, { action, row, size }: Audited): Promise<void> {
	const address = identity.read(object.ctx.storage.sql)?.address;
	if (address === undefined) return;
	try {
		await writeAudit(object.env.DB, {
			actorUserId: row.user_id,
			action,
			target: address,
			detail: JSON.stringify({
				messages: Number(row.done),
				...(size ? { size: Number(row.archive_size) } : {}),
			}),
		});
	} catch (error) {
		log.error("export.audit_failed", { action, ...errorFields(error) });
	}
}

/** An export is ready: said by the step that completed it (`./export-steps`). */
export const auditFinished = (object: Owner, row: Audited["row"]) =>
	audit(object, { action: "mailbox.export_finished", row, size: true });

export type Deleted = { messages: number; size: number } | "not_found";

/** `person` deletes one of their own exports (decision 11): its object first, then its rows. */
export async function remove(
	object: Owner,
	id: string,
	person: string,
	now: number,
): Promise<Deleted> {
	const row = rowOf(object.ctx.storage.sql, id);
	if (row === null || row.user_id !== person || row.state === "gone") return "not_found";
	await dropObjects(object.env.BUCKET, row);
	forget(object.ctx.storage, id, now);
	return { messages: Number(row.done), size: Number(row.archive_size) };
}

/** The export failed: its upload is aborted, its object deleted, and its row says so. */
export async function fail(object: Owner, row: ExportRow, now: number): Promise<void> {
	await dropObjects(object.env.BUCKET, row);
	forget(object.ctx.storage, row.id, now);
	// Said to its person for as long as a ready one is kept.
	object.ctx.storage.sql.exec(`UPDATE exports SET state = 'failed' WHERE id = ?1`, row.id);
	log.warn("export.failed", { tries: Number(row.tries) });
	await audit(object, { action: "mailbox.export_failed", row, size: false });
}

/** The Worker says that `person`'s membership changed: their right is asked at the next run. */
export function recheck(sql: SqlStorage, person: string, now: number): number {
	return sql.exec(
		`UPDATE exports SET check_at = ?2 WHERE user_id = ?1 AND state IN ('running', 'ready')`,
		person,
		iso(now),
	).rowsWritten;
}

/** When the alarm should run for exports: now while one runs, and whenever one expires or is asked about. */
export function exportTimes(sql: SqlStorage, now: number): number[] {
	const times: number[] = [];
	if (runningExport(sql) !== null) times.push(now);
	for (const row of sql.exec(
		`SELECT MIN(expires_at) AS at FROM exports WHERE expires_at IS NOT NULL
		 UNION ALL SELECT MIN(check_at) FROM exports WHERE check_at IS NOT NULL`,
	)) {
		if (typeof row.at === "string") times.push(Date.parse(row.at));
	}
	return times;
}

/** Whether the person of an export may still have it: an owner of the mailbox, as when they asked. */
async function stillOwner(object: Owner, row: ExportRow): Promise<"ok" | "right" | "gone"> {
	const address = identity.read(object.ctx.storage.sql)?.address;
	if (address === undefined) return "gone";
	return standingOf(object.env.DB, address, row.user_id, row.started_at, "mailbox.manage");
}

/**
 * Everything of exports whose time has come, before a step is taken: an expired one goes, a
 * gone one is forgotten, and the right of a person the Worker named is asked.
 */
async function sweep(object: Owner, now: number): Promise<void> {
	const { sql } = object.ctx.storage;
	const due = [
		...sql.exec(
			`SELECT * FROM exports WHERE (expires_at IS NOT NULL AND expires_at <= ?1)
				OR (check_at IS NOT NULL AND check_at <= ?1)`,
			iso(now),
		),
	] as unknown as ExportRow[];
	for (const row of due) {
		if (row.expires_at !== null && Date.parse(row.expires_at) <= now) {
			if (row.state === "gone") {
				sql.exec(`DELETE FROM exports WHERE id = ?1 AND state = 'gone'`, row.id);
				continue;
			}
			await dropObjects(object.env.BUCKET, row);
			forget(object.ctx.storage, row.id, now);
			if (row.state === "ready")
				await audit(object, { action: "mailbox.export_expired", row, size: true });
			continue;
		}
		const standing = await stillOwner(object, row);
		if (standing === "right") {
			await dropObjects(object.env.BUCKET, row);
			forget(object.ctx.storage, row.id, now);
			await audit(object, { action: "mailbox.export_deleted", row, size: true });
		} else if (standing === "ok") {
			sql.exec(`UPDATE exports SET check_at = NULL WHERE id = ?1`, row.id);
		}
	}
}

/** A step of the archive, given by `./export-steps`: kept apart so this file stays its rows. */
export type Step = (object: Owner, row: ExportRow, clock: () => number) => Promise<unknown>;

/**
 * The alarm's turn for exports (`./alarm`, last of every run): what expired goes, then one step
 * of the export being made, after its person's right is asked again. While the mailbox is not
 * in the index it is being deleted, and nothing is written.
 */
export async function runExports(
	object: Owner,
	clock: () => number,
	step: Step,
): Promise<number | undefined> {
	await sweep(object, clock());
	const row = runningExport(object.ctx.storage.sql);
	if (row === null) return undefined;
	const standing = await stillOwner(object, row);
	if (standing === "gone") return clock() + GONE_AGAIN_MS;
	if (standing === "right") {
		await dropObjects(object.env.BUCKET, row);
		forget(object.ctx.storage, row.id, clock());
		await audit(object, { action: "mailbox.export_deleted", row, size: false });
		return undefined;
	}
	// An export writes rows of its own while it is made: from 98 percent of the instance's limit,
	// or while the mailbox remembers a full error, it is not taken on (ADR-0027, decision 7).
	const { limit } = await storageLimit(object.env.DB);
	if (!takesAddedData(roomOf(object.ctx, clock()), limit)) {
		await failFull(object, row, clock());
		return undefined;
	}
	try {
		await step(object, row, clock);
	} catch (error) {
		if (!isFullError(error)) throw error;
		// The database refused a write as full: the export ends now, and does not try for ever.
		rememberFull(object.ctx, clock());
		await failFull(object, row, clock());
	}
	return undefined;
}

/**
 * The export ends as failed because the mailbox has no room (ADR-0027; ADR-0040, decision 2): its
 * upload is aborted and its object deleted, then its lines and pieces go with `DELETE` alone,
 * which a full database still takes; then the mark is written. When even the mark finds no room,
 * the row goes too, by `DELETE`, and the failure is answered from memory (`FAILED_FULL`). Its
 * person is told why, and the audit log is told it failed.
 */
async function failFull(object: Owner, given: ExportRow, now: number): Promise<void> {
	const { ctx } = object;
	const { sql } = ctx.storage;
	// The row as it is now: a first step names the upload it opened after the copy it was handed
	// was read, and a full error later in that step must not leave that upload open.
	const row = rowOf(sql, given.id) ?? given;
	await dropObjects(object.env.BUCKET, row);
	sql.exec(`DELETE FROM export_entries WHERE export_id = ?1`, row.id);
	sql.exec(`DELETE FROM export_pieces WHERE export_id = ?1`, row.id);
	const expiresAt = iso(now + KEEP_MS);
	try {
		sql.exec(
			`UPDATE exports SET state = 'failed', phase = ?2, object_key = NULL, upload_id = NULL,
				plan = NULL, parts = '[]', check_at = NULL, expires_at = ?3 WHERE id = ?1`,
			row.id,
			FULL,
			expiresAt,
		);
	} catch (error) {
		if (!isFullError(error)) throw error;
		rememberFull(ctx, now);
		sql.exec(`DELETE FROM exports WHERE id = ?1`, row.id);
		failedFullOf(ctx).set(row.id, {
			person: row.user_id,
			answer: {
				...answerOf(row),
				state: "failed",
				size: null,
				expiresAt,
				reason: "full",
			},
		});
	}
	log.warn("export.failed", { reason: FULL });
	await audit(object, { action: "mailbox.export_failed", row, size: false });
}

/**
 * For deleting the mailbox (decision 15): every upload still open is aborted. The objects are
 * deleted by the caller with the other objects, by the keys the rows name (`./deletion`). An
 * abort that fails for another reason than "no such upload" throws, before anything is emptied:
 * the deletion answers `DELETE_UNFINISHED` and deleting again tries again.
 */
export async function abortUploads(object: Owner): Promise<void> {
	const rows = [
		...object.ctx.storage.sql.exec(
			`SELECT object_key, upload_id FROM exports WHERE object_key IS NOT NULL AND upload_id IS NOT NULL`,
		),
	];
	for (const row of rows) {
		await abortUpload(
			object.env.BUCKET.resumeMultipartUpload(String(row.object_key), String(row.upload_id)),
		);
	}
}
