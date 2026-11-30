// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * One step of an export (ADR-0032, decision 6), taken by the mailbox's alarm after everything a
 * person waits for (`./alarm`). The archive is written into a multipart upload, part after part,
 * and nothing ever holds more than one part and one chunk of a message.
 *
 * **The phases.** `listing`: the messages stored when the export was asked for are named, a batch
 * at a time, as lines of `export_entries` numbered by the order they were stored in (their row's
 * own number), so one stored later is not in it and one deleted meanwhile is found gone.
 * `entries`: each message is written as an entry: a local header, its data (the original as it
 * is, or the message rebuilt from its row, `../lib/rebuilt`), and a descriptor with the checksum
 * computed as the bytes went by. `manifest`: `manifest.json`, written a batch of lines at a time.
 * `directory`: the central directory, from the lines. `end`: the end records, the last part, and
 * the upload completed.
 *
 * **A step** begins from the part that is not full yet (kept in `export_pieces`, a mebibyte a
 * row) and ends after it uploaded one part, or after 200 calls to the bucket, whichever comes
 * first (and, for mail that needs no call, after 5000 moves: `MOVES_PER_STEP`). A message's
 * original and its files are read in ranges of a mebibyte. At the end of a step, in one
 * transaction, the rest of the part goes back into pieces and the row records where
 * it stopped: the phase, the message, the rest of its entry, the offset in the object being read,
 * the checksum and size so far, the parts with their tags, and the archive's length.
 *
 * **A step that throws** writes nothing of where it got to: the next one starts again from the
 * last that finished and writes the same bytes, uploading a part again under its number. Each
 * step that begins counts a try, and one that finishes sets the count back; the alarm takes a
 * failed step again a minute later (`./alarm`), and an export whose sixth try in a row did not
 * finish fails (`./exports`, `fail`).
 *
 * **Something else meanwhile.** A delete of the export, or of the mailbox, may come while a step
 * waits for the bucket. Before it records anything, and again after the upload is completed, the
 * step asks whether the row is still the running export; if not, it writes nothing, the upload it
 * has open is aborted (a listing of the bucket does not show an open upload), and an object it
 * made is deleted.
 */
import { Folders } from "../../shared/folders";
import type { MailEnv as Env } from "../env";
import { type FileOf, type MessageRow, original, rebuild, type Segment } from "../lib/rebuilt";
import {
	base64Lines,
	centralEntry,
	crc32,
	dataDescriptor,
	dosTime,
	endRecords,
	entryName,
	LINE_BYTES,
	localHeader,
	MANIFEST_NAME,
	MAX_ENTRY_BYTES,
} from "../lib/zip";
import { fileKey } from "./drafts";
import {
	abortUpload,
	auditFinished,
	type ExportRow,
	fail,
	KEEP_MS,
	MAX_PARTS,
	PART_BYTES,
	rowOf,
} from "./exports";

/** A read of an object: at most a mebibyte, and a whole number of base64 lines. */
export const CHUNK_BYTES = 1024 * 1024;
const BASE64_CHUNK = Math.floor(CHUNK_BYTES / LINE_BYTES) * LINE_BYTES;
/** The most calls to the bucket one step makes (decision 6). A batch of rows counts as one. */
export const CALLS_PER_STEP = 200;
/**
 * The most moves one step makes, whatever they cost: a message begun, a segment of one written, a
 * batch of rows listed or written out. A mailbox of many messages without files, or of many that
 * were deleted meanwhile, makes no call to the bucket for them, and its steps stay bounded all the same.
 */
export const MOVES_PER_STEP = 5000;
/** The tries in a row after which an export fails (decision 6). */
export const MAX_TRIES = 6;
/** Lines of `export_entries` read at once. */
const ROWS_AT_ONCE = 500;
/** Messages named at once while listing. */
const LISTED_AT_ONCE = 2000;

interface Owner {
	ctx: DurableObjectState;
	env: Env;
}

const encoder = new TextEncoder();
const iso = (ms: number): string => new Date(ms).toISOString();

/** What a step keeps of where it is, written back at its end. */
interface Cursor {
	phase: string;
	done: number;
	cursor_row: number;
	entry_n: number | null;
	plan: Segment[] | null;
	segment_offset: number;
	stage: string | null;
	stage_after: number;
	directory_at: number | null;
}

/** The archive as one step writes it: the part not full yet, the checksum, the calls made. */
class Archive {
	part = new Uint8Array(PART_BYTES);
	length = 0;
	calls = 0;
	/** Moves of the step: a message begun, a segment written, a batch of rows. */
	moves = 0;
	uploaded = false;
	/** Bytes read from the bucket in this step, for the tests of decision 6. */
	read = 0;
	constructor(
		readonly upload: R2MultipartUpload,
		pieces: Uint8Array[],
		readonly parts: R2UploadedPart[],
		public size: number,
		public crc: number,
		public entrySize: number,
	) {
		for (const piece of pieces) {
			this.part.set(piece, this.length);
			this.length += piece.length;
		}
	}
	get spent(): boolean {
		return this.uploaded || this.calls >= CALLS_PER_STEP || this.moves >= MOVES_PER_STEP;
	}
	/** Podbay's own records: headers, descriptors, the directory. */
	raw(bytes: Uint8Array): Promise<void> {
		return this.#put(bytes);
	}
	/** An entry's data, counted into its checksum and size. */
	data(bytes: Uint8Array): Promise<void> {
		this.crc = crc32(bytes, this.crc);
		this.entrySize += bytes.length;
		if (this.entrySize > MAX_ENTRY_BYTES) throw new Error("An entry grew past what it may be");
		return this.#put(bytes);
	}
	async #put(bytes: Uint8Array): Promise<void> {
		let from = 0;
		while (from < bytes.length) {
			const n = Math.min(PART_BYTES - this.length, bytes.length - from);
			this.part.set(bytes.subarray(from, from + n), this.length);
			this.length += n;
			this.size += n;
			from += n;
			if (this.length === PART_BYTES) await this.flush();
		}
	}
	/** Uploads what the part holds, full or (at the end) not. */
	async flush(): Promise<void> {
		if (this.length === 0) return;
		if (this.parts.length >= MAX_PARTS) throw new Error("The archive would pass its parts");
		this.calls += 1;
		this.parts.push(
			await this.upload.uploadPart(this.parts.length + 1, this.part.subarray(0, this.length)),
		);
		this.length = 0;
		this.uploaded = true;
	}
	/** What the part holds, a piece of at most a mebibyte at a time, to keep until the next step. */
	eachPiece(keep: (piece: ArrayBuffer, n: number) => void): void {
		for (let at = 0, n = 0; at < this.length; at += CHUNK_BYTES, n++) {
			keep(this.part.slice(at, Math.min(at + CHUNK_BYTES, this.length)).buffer, n);
		}
	}
}

/** Whether the row is still the export being made: something may have deleted it meanwhile. */
const stillRunning = (sql: SqlStorage, id: string): boolean => rowOf(sql, id)?.state === "running";

const filesOf = (sql: SqlStorage, emailId: string): FileOf[] =>
	(
		[
			...sql.exec(
				`SELECT id, email_id, filename, mimetype, size, content_id, disposition, storage_key
				 FROM attachments WHERE email_id = ?1 AND uploading_since IS NULL ORDER BY id`,
				emailId,
			),
		] as unknown as (FileOf & { id: string; email_id: string; storage_key: string | null })[]
	).map((file) => ({ ...file, size: Number(file.size), key: fileKey(file) }));

/** The name an entry gets: Podbay's, and no other entry's of this export. */
function nameFor(
	sql: SqlStorage,
	exportId: string,
	n: number,
	place: string,
	date: string | null,
	id: string,
): string {
	for (let taken = 0; ; taken++) {
		const name = entryName(place, date, id, taken);
		const other = [
			...sql.exec(
				`SELECT 1 FROM export_entries WHERE export_id = ?1 AND name = ?2 AND n != ?3`,
				exportId,
				name,
				n,
			),
		];
		if (other.length === 0) return name;
	}
}

/** Begins the entry of message line `n`: its line, its header and the head of its data. */
async function begin(
	sql: SqlStorage,
	row: ExportRow,
	cursor: Cursor,
	archive: Archive,
	n: number,
	emailId: string,
): Promise<void> {
	const email = [...sql.exec(`SELECT * FROM emails WHERE id = ?1`, emailId)][0] as unknown as
		| (MessageRow & {
				folder_id: string;
				read: number;
				starred: number;
				raw_key: string | null;
				raw_size: number | null;
		  })
		| undefined;
	if (email === undefined) {
		// Deleted since the export was asked for: named in the manifest as gone (decision 1).
		sql.exec(`UPDATE export_entries SET kind = 'gone' WHERE export_id = ?1 AND n = ?2`, row.id, n);
		cursor.cursor_row = n;
		return;
	}
	const labels = [
		...sql.exec(
			`SELECT l.name FROM email_labels el JOIN labels l ON l.id = el.label_id WHERE el.email_id = ?1 ORDER BY l.name`,
			emailId,
		),
	].map((label) => String(label.name));
	const name = nameFor(sql, row.id, n, email.folder_id, email.date, email.id);
	const hasOriginal = typeof email.raw_key === "string" && email.raw_key !== "";
	sql.exec(
		`UPDATE export_entries SET kind = 'file', name = ?3, at = ?4, place = ?5, labels = ?6, read = ?7,
			starred = ?8, date = ?9, source = ?10, original_missing = 0
		 WHERE export_id = ?1 AND n = ?2`,
		row.id,
		n,
		name,
		archive.size,
		email.folder_id,
		JSON.stringify(labels),
		email.read ? 1 : 0,
		email.starred ? 1 : 0,
		email.date,
		hasOriginal ? "original" : "rebuilt",
	);
	await archive.raw(localHeader(name, dosTime(row.started_at)));
	archive.crc = 0;
	archive.entrySize = 0;
	const plan = hasOriginal
		? original(email.raw_key as string, Number(email.raw_size ?? 0))
		: rebuildOf(sql, email);
	await archive.data(plan.head);
	cursor.entry_n = n;
	cursor.plan = plan.rest;
	cursor.segment_offset = 0;
}

/** The places a message is in only when this mailbox wrote it. */
const WRITTEN_HERE: ReadonlySet<string> = new Set([Folders.SENT, Folders.DRAFT, Folders.SCHEDULED]);

/**
 * A message rebuilt from its row. Bcc is written only for mail this mailbox wrote (decision 3):
 * one in Sent, Drafts or Scheduled, or one that has a row of its way out (`submissions`), wherever
 * it was moved since. What a message says it is from decides nothing: mail sent from another
 * address of the mailbox keeps its Bcc, and mail that arrived with the mailbox's own address as
 * its From gets none.
 */
function rebuildOf(sql: SqlStorage, email: MessageRow & { folder_id?: unknown }) {
	const ours =
		WRITTEN_HERE.has(String(email.folder_id)) ||
		[...sql.exec(`SELECT 1 FROM submissions WHERE email_id = ?1`, email.id)].length > 0;
	return rebuild(email, filesOf(sql, email.id), ours);
}

/** The original of the message being written is not in the bucket: it is rebuilt from its row. */
async function rebuildInstead(sql: SqlStorage, row: ExportRow, cursor: Cursor, archive: Archive) {
	const n = cursor.entry_n as number;
	sql.exec(
		`UPDATE export_entries SET source = 'rebuilt', original_missing = 1 WHERE export_id = ?1 AND n = ?2`,
		row.id,
		n,
	);
	const line = [
		...sql.exec(`SELECT email_id FROM export_entries WHERE export_id = ?1 AND n = ?2`, row.id, n),
	][0];
	const email = [
		...sql.exec(`SELECT * FROM emails WHERE id = ?1`, String(line?.email_id)),
	][0] as unknown as MessageRow | undefined;
	if (email === undefined) {
		cursor.plan = [];
		return;
	}
	const plan = rebuildOf(sql, email);
	await archive.data(plan.head);
	cursor.plan = plan.rest;
	cursor.segment_offset = 0;
}

/** One move inside the entry being written: a segment of text, a chunk of an object, or its end. */
async function goOn(
	sql: SqlStorage,
	bucket: Env["BUCKET"],
	row: ExportRow,
	cursor: Cursor,
	archive: Archive,
): Promise<void> {
	const plan = cursor.plan ?? [];
	const segment = plan[0];
	if (segment === undefined) {
		// The entry is whole: its descriptor, and its line gets the checksum and the size.
		await archive.raw(dataDescriptor(archive.crc, archive.entrySize));
		sql.exec(
			`UPDATE export_entries SET crc = ?3, size = ?4 WHERE export_id = ?1 AND n = ?2`,
			row.id,
			cursor.entry_n,
			archive.crc,
			archive.entrySize,
		);
		cursor.done += 1;
		cursor.cursor_row = cursor.entry_n as number;
		cursor.entry_n = null;
		cursor.plan = null;
		return;
	}
	if (segment.kind === "text") {
		await archive.data(encoder.encode(segment.text));
		plan.shift();
		return;
	}
	const offset = cursor.segment_offset;
	if (offset >= segment.size) {
		plan.shift();
		cursor.segment_offset = 0;
		return;
	}
	const left = segment.size - offset;
	const length = segment.base64 ? Math.min(BASE64_CHUNK, left) : Math.min(CHUNK_BYTES, left);
	archive.calls += 1;
	const got = await bucket.get(segment.key, { range: { offset, length } });
	if (got === null) {
		const isOriginal = !segment.base64 && offset === 0;
		const source = [
			...sql.exec(
				`SELECT source FROM export_entries WHERE export_id = ?1 AND n = ?2`,
				row.id,
				cursor.entry_n,
			),
		][0]?.source;
		if (isOriginal && source === "original") {
			plan.shift();
			await rebuildInstead(sql, row, cursor, archive);
			return;
		}
		if (!segment.base64) {
			// The original went while it was being read (its message was deleted): it ends here.
			sql.exec(
				`UPDATE export_entries SET original_missing = 1 WHERE export_id = ?1 AND n = ?2`,
				row.id,
				cursor.entry_n,
			);
		}
		// A file that is not there is left out; one that went half way ends where it went.
		plan.shift();
		cursor.segment_offset = 0;
		return;
	}
	let bytes = new Uint8Array(await got.arrayBuffer());
	archive.read += bytes.length;
	if (offset === 0 && got.size !== segment.size) segment.size = got.size;
	const room = Math.max(0, segment.size - offset);
	if (bytes.length > room) bytes = bytes.subarray(0, room);
	const last = offset + bytes.length >= segment.size;
	if (segment.base64 && !last)
		bytes = bytes.subarray(0, bytes.length - (bytes.length % LINE_BYTES));
	if (bytes.length === 0) {
		plan.shift();
		cursor.segment_offset = 0;
		return;
	}
	await archive.data(segment.base64 ? base64Lines(bytes) : bytes);
	cursor.segment_offset = offset + bytes.length;
}

/** The entries phase: one move. False when every listed message has its entry. */
async function entries(
	object: Owner,
	row: ExportRow,
	cursor: Cursor,
	archive: Archive,
): Promise<boolean> {
	const { sql } = object.ctx.storage;
	if (cursor.entry_n !== null) {
		await goOn(sql, object.env.BUCKET, row, cursor, archive);
		return true;
	}
	const next = [
		...sql.exec(
			`SELECT n, email_id FROM export_entries WHERE export_id = ?1 AND n > ?2 AND n <= ?3 ORDER BY n LIMIT 1`,
			row.id,
			cursor.cursor_row,
			row.last_row,
		),
	][0];
	if (next === undefined) return false;
	await begin(sql, row, cursor, archive, Number(next.n), String(next.email_id));
	return true;
}

/** A file's line of the manifest (decision 5): JSON text, no address of anyone. */
function manifestLine(line: Record<string, SqlStorageValue>): string {
	let labels: unknown = [];
	try {
		labels = JSON.parse(String(line.labels ?? "[]"));
	} catch {
		labels = [];
	}
	return JSON.stringify({
		path: line.name,
		place: line.place,
		labels,
		read: line.read === 1,
		starred: line.starred === 1,
		date: line.date,
		source: line.source,
	});
}

/** The manifest phase: one batch of lines. False when the manifest is whole. */
async function manifest(
	sql: SqlStorage,
	row: ExportRow,
	cursor: Cursor,
	archive: Archive,
): Promise<boolean> {
	const n = Number(row.last_row) + 1;
	if (cursor.stage === null) {
		sql.exec(
			`INSERT OR REPLACE INTO export_entries (export_id, n, kind, name, at) VALUES (?1, ?2, 'manifest', ?3, ?4)`,
			row.id,
			n,
			MANIFEST_NAME,
			archive.size,
		);
		await archive.raw(localHeader(MANIFEST_NAME, dosTime(row.started_at)));
		archive.crc = 0;
		archive.entrySize = 0;
		await archive.data(
			encoder.encode(`{"format":1,"started":${JSON.stringify(row.started_at)},"files":[`),
		);
		cursor.stage = "files";
		cursor.stage_after = 0;
		return true;
	}
	const stages: Record<
		string,
		{
			where: string;
			line: (one: Record<string, SqlStorageValue>) => string;
			next: string | null;
			close: string;
		}
	> = {
		files: { where: `kind = 'file'`, line: manifestLine, next: "gone", close: `\n],"gone":[` },
		gone: {
			where: `kind = 'gone'`,
			line: (one) => JSON.stringify(one.email_id),
			next: "missing",
			close: `],"originalMissing":[`,
		},
		missing: {
			where: `kind = 'file' AND original_missing = 1`,
			line: (one) => JSON.stringify(one.name),
			next: null,
			close: "]}\n",
		},
	};
	const stage = stages[cursor.stage] as (typeof stages)["files"];
	const lines = [
		...sql.exec(
			`SELECT * FROM export_entries WHERE export_id = ?1 AND n > ?2 AND ${stage.where} ORDER BY n LIMIT ?3`,
			row.id,
			cursor.stage_after,
			ROWS_AT_ONCE,
		),
	];
	if (lines.length > 0) {
		let text = "";
		for (const line of lines) {
			const first = cursor.stage_after === 0 && text === "";
			text += `${first ? (cursor.stage === "files" ? "\n" : "") : cursor.stage === "files" ? ",\n" : ","}${stage.line(line)}`;
		}
		cursor.stage_after = Number(lines.at(-1)?.n);
		await archive.data(encoder.encode(text));
		return true;
	}
	await archive.data(encoder.encode(stage.close));
	cursor.stage_after = 0;
	if (stage.next !== null) {
		cursor.stage = stage.next;
		return true;
	}
	await archive.raw(dataDescriptor(archive.crc, archive.entrySize));
	sql.exec(
		`UPDATE export_entries SET crc = ?3, size = ?4 WHERE export_id = ?1 AND n = ?2`,
		row.id,
		n,
		archive.crc,
		archive.entrySize,
	);
	cursor.stage = null;
	return false;
}

/** The directory phase: one batch of its lines. False when it is whole. */
async function directory(
	sql: SqlStorage,
	row: ExportRow,
	cursor: Cursor,
	archive: Archive,
): Promise<boolean> {
	if (cursor.directory_at === null) cursor.directory_at = archive.size;
	const lines = [
		...sql.exec(
			`SELECT n, name, crc, size, at FROM export_entries
			 WHERE export_id = ?1 AND n > ?2 AND kind IN ('file', 'manifest') ORDER BY n LIMIT ?3`,
			row.id,
			cursor.stage_after,
			ROWS_AT_ONCE,
		),
	];
	if (lines.length === 0) return false;
	const time = dosTime(row.started_at);
	for (const line of lines) {
		await archive.raw(
			centralEntry({
				name: String(line.name),
				crc: Number(line.crc),
				size: Number(line.size),
				offset: Number(line.at),
				time,
			}),
		);
	}
	cursor.stage_after = Number(lines.at(-1)?.n);
	return true;
}

/**
 * The listing phase: one batch of the messages stored when it was asked for. False when done. The
 * batch is found first and then named, so a batch named again after a failure names the same.
 */
function listing(sql: SqlStorage, row: ExportRow, cursor: Cursor): boolean {
	const upTo = [
		...sql.exec(
			`SELECT MAX(r) AS r FROM (SELECT rowid AS r FROM emails WHERE rowid > ?1 AND rowid <= ?2 ORDER BY rowid LIMIT ?3)`,
			cursor.stage_after,
			row.last_row,
			LISTED_AT_ONCE,
		),
	][0]?.r;
	if (upTo === null || upTo === undefined) {
		cursor.stage_after = 0;
		return false;
	}
	sql.exec(
		`INSERT OR IGNORE INTO export_entries (export_id, n, kind, email_id)
		 SELECT ?1, rowid, 'pending', id FROM emails WHERE rowid > ?2 AND rowid <= ?3`,
		row.id,
		cursor.stage_after,
		Number(upTo),
	);
	cursor.stage_after = Number(upTo);
	return true;
}

/** The end: the end records, the last part, and the upload completed. */
async function finish(
	object: Owner,
	row: ExportRow,
	cursor: Cursor,
	archive: Archive,
	clock: () => number,
): Promise<void> {
	const { sql } = object.ctx.storage;
	const count = Number(
		[
			...sql.exec(
				`SELECT COUNT(*) AS n FROM export_entries WHERE export_id = ?1 AND kind IN ('file', 'manifest')`,
				row.id,
			),
		][0]?.n ?? 0,
	);
	const at = cursor.directory_at ?? archive.size;
	await archive.raw(endRecords(count, at, archive.size - at));
	await archive.flush();
	if (!stillRunning(sql, row.id)) {
		// Deleted while its last part went up: the upload is aborted, so nothing of it stays open.
		await abortUpload(archive.upload);
		return;
	}
	archive.calls += 1;
	await archive.upload.complete(archive.parts);
	if (!stillRunning(sql, row.id)) {
		// Deleted while it was completed: what was made is no row's.
		await object.env.BUCKET.delete(row.object_key as string);
		return;
	}
	const now = clock();
	object.ctx.storage.transactionSync(() => {
		sql.exec(`DELETE FROM export_entries WHERE export_id = ?1`, row.id);
		sql.exec(`DELETE FROM export_pieces WHERE export_id = ?1`, row.id);
		sql.exec(
			`UPDATE exports SET state = 'ready', phase = 'done', upload_id = NULL, plan = NULL, parts = '[]',
				archive_size = ?2, done = ?3, tries = 0, expires_at = ?4 WHERE id = ?1`,
			row.id,
			archive.size,
			cursor.done,
			iso(now + KEEP_MS),
		);
	});
	await auditFinished(object, {
		user_id: row.user_id,
		done: cursor.done,
		archive_size: archive.size,
	});
}

/** What one step read and did, for the tests of decision 6. */
export interface Stepped {
	calls: number;
	read: number;
	uploaded: boolean;
}

/**
 * One step of the running export `row`. It counts a try before any work, and records where it
 * stopped only when it got there.
 */
export async function step(
	object: Owner,
	row: ExportRow,
	clock: () => number,
): Promise<Stepped | undefined> {
	const { sql } = object.ctx.storage;
	const bucket = object.env.BUCKET;
	if (Number(row.tries) >= MAX_TRIES) {
		await fail(object, row, clock());
		return undefined;
	}
	sql.exec(`UPDATE exports SET tries = tries + 1 WHERE id = ?1`, row.id);
	const key = row.object_key as string;
	let calls = 0;
	let upload: R2MultipartUpload;
	if (row.upload_id === null) {
		calls += 1;
		upload = await bucket.createMultipartUpload(key, {
			httpMetadata: { contentType: "application/zip" },
		});
		// Named at once, so a delete meanwhile aborts it. When even that write is refused (a full
		// mailbox), no row names the upload: it is aborted here before the error goes on.
		try {
			sql.exec(
				`UPDATE exports SET upload_id = ?2 WHERE id = ?1 AND state = 'running'`,
				row.id,
				upload.uploadId,
			);
		} catch (error) {
			await abortUpload(upload);
			throw error;
		}
		if (!stillRunning(sql, row.id)) {
			await abortUpload(upload);
			return undefined;
		}
	} else {
		upload = bucket.resumeMultipartUpload(key, row.upload_id);
	}
	const pieces = [
		...sql.exec(`SELECT bytes FROM export_pieces WHERE export_id = ?1 ORDER BY n`, row.id),
	].map((piece) => new Uint8Array(piece.bytes as ArrayBuffer));
	const archive = new Archive(
		upload,
		pieces,
		JSON.parse(row.parts) as R2UploadedPart[],
		Number(row.archive_size),
		Number(row.crc),
		Number(row.entry_size),
	);
	archive.calls = calls;
	const cursor: Cursor = {
		phase: row.phase,
		done: Number(row.done),
		cursor_row: Number(row.cursor_row),
		entry_n: row.entry_n === null ? null : Number(row.entry_n),
		plan: row.plan === null ? null : (JSON.parse(row.plan) as Segment[]),
		segment_offset: Number(row.segment_offset),
		stage: row.stage,
		stage_after: Number(row.stage_after),
		directory_at: row.directory_at === null ? null : Number(row.directory_at),
	};

	while (!archive.spent) {
		archive.moves += 1;
		if (cursor.phase === "listing") {
			if (!listing(sql, row, cursor)) cursor.phase = "entries";
		} else if (cursor.phase === "entries") {
			if (!(await entries(object, row, cursor, archive))) cursor.phase = "manifest";
		} else if (cursor.phase === "manifest") {
			if (!(await manifest(sql, row, cursor, archive))) {
				cursor.phase = "directory";
				cursor.stage_after = 0;
			}
		} else if (cursor.phase === "directory") {
			if (!(await directory(sql, row, cursor, archive))) cursor.phase = "end";
		} else {
			await finish(object, row, cursor, archive, clock);
			return { calls: archive.calls, read: archive.read, uploaded: true };
		}
	}

	// Deleted while this step waited for the bucket: nothing is recorded, and the upload, which the
	// delete may have aborted before this step opened it again with a part, is aborted here.
	if (!stillRunning(sql, row.id)) {
		await abortUpload(archive.upload);
		return { calls: archive.calls, read: archive.read, uploaded: archive.uploaded };
	}
	// Nothing is awaited between the question and the writes: the transaction records what is so.
	object.ctx.storage.transactionSync(() => {
		sql.exec(`DELETE FROM export_pieces WHERE export_id = ?1`, row.id);
		archive.eachPiece((piece, n) => {
			sql.exec(
				`INSERT INTO export_pieces (export_id, n, bytes) VALUES (?1, ?2, ?3)`,
				row.id,
				n,
				piece,
			);
		});
		sql.exec(
			`UPDATE exports SET phase = ?2, done = ?3, cursor_row = ?4, entry_n = ?5, plan = ?6, segment_offset = ?7,
				crc = ?8, entry_size = ?9, stage = ?10, stage_after = ?11, directory_at = ?12, parts = ?13,
				archive_size = ?14, tries = 0
			 WHERE id = ?1`,
			row.id,
			cursor.phase,
			cursor.done,
			cursor.cursor_row,
			cursor.entry_n,
			cursor.plan === null ? null : JSON.stringify(cursor.plan),
			cursor.segment_offset,
			archive.crc,
			archive.entrySize,
			cursor.stage,
			cursor.stage_after,
			cursor.directory_at,
			JSON.stringify(archive.parts),
			archive.size,
		);
	});
	return { calls: archive.calls, read: archive.read, uploaded: archive.uploaded };
}
