// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The original of a received message, inside the mailbox's database (ADR-0015).
 *
 * A message is in `arrivals` from the moment Podbay takes it until its row is written: the
 * arrival row is there before the bytes are, and the message's row replaces it in one
 * transaction. So the bucket never holds an object that no row names, and what was stopped half
 * way leaves a row the mailbox's alarm rings for again (ADR-0030, `./ringing`).
 *
 * The key of an original is written whole into the message's row (`raw_key`) and is the only
 * way to the object. It is read here and nowhere built: what goes out of this module about a
 * message carries no key, and the keys go out only to the code that reads or deletes objects.
 */

import { Folders } from "../../shared/folders";
import type { Unparsed } from "../../shared/original";
import type { MessageFacts, Outcome } from "../../shared/rules";
import { fileKeys, KEY_COLUMNS } from "./drafts";
import { indexWritten } from "./search-index";
import type { AttachmentData, EmailData } from "./shapes";

interface Storage {
	sql: SqlStorage;
	transactionSync: <T>(closure: () => T) => T;
}

/**
 * An arrival row older than this was left half done (ADR-0015, decision 9): it is counted as
 * waiting for the people of the mailbox, and the alarm rings for it again (ADR-0030, decision 9).
 */
export const ARRIVAL_STALE_MS = 15 * 60_000;

/**
 * How long a claim holds an arrival (ADR-0030): a second delivery of the same pointer within it
 * is told `busy` and does nothing, so two consumers never parse one message at once and a
 * duplicate is never counted as a second attempt. It is shorter than the time the alarm waits
 * before it rings again (`ARRIVAL_STALE_MS`), so a ring always finds an attempt that stopped over.
 */
export const CLAIM_LEASE_MS = 14 * 60_000;

/**
 * What the text of a message's row may weigh, in bytes. A string, a blob or a row of the
 * mailbox's database holds at most 8 MB (docs/cloudflare/ledger.json); this stays under it,
 * so a message that is too large is known before it is handed to the database.
 */
export const MAX_ROW_BYTES = 8_000_000;

export interface Arrival {
	id: string;
	raw_key: string;
	raw_size: number;
	envelope_from: string;
	started_at: string;
	attempts: number;
	/** When the alarm rings for it again, unless it is filed before (ADR-0030). */
	ring_at: string | null;
	/** When a consumer last claimed it. */
	claimed_at: string | null;
	/** The platform's statement, read by the `email` handler from what it was handed (ADR-0015). */
	auth_results: string | null;
	/**
	 * The address the message came to (ADR-0036, decision 5): the envelope recipient as routing
	 * read it, written by the `email` handler and filed with the message. `null` for an arrival
	 * begun before it was kept.
	 */
	delivered_to: string | null;
}

/** What step f writes: a message that was read, or one that says why it was not. */
export type Filed =
	| {
			kind: "parsed";
			/** With the sender's name, which only this step writes (ADR-0033, decision 1). */
			email: Omit<EmailData, "id" | "date"> & { sender_name?: string | null };
			attachments: Omit<AttachmentData, "email_id">[];
			auth_results: string | null;
			/** What the rules are told about the message (ADR-0008); without them it is not answered. */
			facts?: MessageFacts;
			/**
			 * Every address of the mailbox, its own and its aliases, read from the index by the
			 * consumer when it files the message (ADR-0036, decision 10): the automatic reply and
			 * mute treat each as the mailbox. Never read from the message. Without it, the mailbox
			 * knows its own address only.
			 */
			addresses?: readonly string[];
	  }
	| { kind: "unparsed"; why: Unparsed; recipient: string; auth_results: string | null };

export type FiledAs = "filed" | "gone" | "too_large";

/** The places the rules can file a message in. Nothing else is ever a target here. */
const PLACES: Readonly<Record<string, string>> = {
	inbox: Folders.INBOX,
	archive: Folders.ARCHIVE,
	spam: Folders.SPAM,
	trash: Folders.TRASH,
};

const iso = (ms: number): string => new Date(ms).toISOString();

/**
 * Step c: the arrival's row, before a byte is stored. It is written with the time the alarm
 * rings for it, so an arrival whose handler stopped before it told the mailbox is not forgotten
 * (ADR-0030, decision 9). What the platform said about the message is kept with it: the consumer
 * that files it later is not handed what the `email` handler was.
 */
export function beginArrival(
	storage: Storage,
	arrival: Pick<Arrival, "id" | "raw_key" | "raw_size" | "envelope_from"> & {
		auth_results?: string | null;
		delivered_to?: string | null;
	},
	now: number,
): void {
	storage.sql.exec(
		`INSERT INTO arrivals (id, raw_key, raw_size, envelope_from, started_at, attempts, ring_at, auth_results, delivered_to)
		 VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8)`,
		arrival.id,
		arrival.raw_key,
		arrival.raw_size,
		arrival.envelope_from,
		iso(now),
		iso(now + ARRIVAL_STALE_MS),
		arrival.auth_results ?? null,
		arrival.delivered_to ?? null,
	);
}

/** Removes an arrival whose bytes were not stored, or are no longer there. */
export function dropArrival(storage: Storage, id: string): void {
	storage.sql.exec(`DELETE FROM arrivals WHERE id = ?1`, id);
}

const arrivalRow = (sql: SqlStorage, id: string): Arrival | null =>
	([...sql.exec(`SELECT * FROM arrivals WHERE id = ?1`, id)][0] as unknown as
		| Arrival
		| undefined) ?? null;

/** One arrival of this mailbox, or `null` when it was filed or removed. */
export function arrivalOf(storage: Storage, id: string): Arrival | null {
	return arrivalRow(storage.sql, id);
}

const bytesOf = (text: string | null | undefined): number =>
	text === null || text === undefined ? 0 : new TextEncoder().encode(text).length;

/** What the text of a message's row weighs, in bytes. */
export function rowWeight(
	email: Omit<EmailData, "id" | "date"> & { sender_name?: string | null },
): number {
	return (
		bytesOf(email.subject) +
		bytesOf(email.sender) +
		bytesOf(email.sender_name) +
		bytesOf(email.recipient) +
		bytesOf(email.cc) +
		bytesOf(email.bcc) +
		bytesOf(email.body) +
		bytesOf(email.email_references) +
		bytesOf(email.raw_headers)
	);
}

/** Whether the database refused a value for its size. */
const tooBig = (error: unknown): boolean =>
	error instanceof Error && /too big|TOOBIG/i.test(error.message);

/**
 * Step f, in one transaction: the message's row with `raw_key` and `raw_size`, its attachment
 * rows, and the arrival's row removed. The key, the size and the time come from the arrival's
 * own row, never from the caller. The attachment rows are written before their bytes, marked
 * as on their way (`uploading_since`), so a file is never in the bucket without a row.
 *
 * `outcome` is what the mailbox's rules decided for the message (ADR-0008, decision 5): the
 * place it is filed in, whether it is read or starred, and the labels it gets. Without one it
 * is unread in the Inbox. A label is given only when it is a label of this mailbox, and never
 * to a message that is filed in Spam or Trash. `muted` marks a message that arrives in a muted
 * conversation (ADR-0010, decision 6): the conversation stays muted.
 *
 * `gone` when there is no such arrival: it was filed or removed already, and nothing is
 * written. `too_large` when the row would not fit: the caller files the message as unparsed.
 */
export function fileArrival(
	storage: Storage,
	id: string,
	filed: Filed,
	now: number,
	outcome?: Pick<Outcome, "place" | "read" | "starred" | "labels"> & { muted?: boolean },
): FiledAs {
	const { sql } = storage;
	if (filed.kind === "parsed" && rowWeight(filed.email) > MAX_ROW_BYTES) return "too_large";
	try {
		return storage.transactionSync((): FiledAs => {
			const arrival = arrivalRow(sql, id);
			if (arrival === null) return "gone";
			const email = filed.kind === "parsed" ? filed.email : null;
			const place = PLACES[outcome?.place ?? "inbox"] ?? Folders.INBOX;
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, cc, bcc, date, read, starred,
					body, in_reply_to, email_references, thread_id, message_id, raw_headers,
					raw_key, raw_size, unparsed, auth_results, muted, sender_name, delivered_to)
				 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?19, ?20, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?21, ?22, ?23)`,
				arrival.id,
				place,
				email?.subject ?? "",
				// A message that could not be read has the envelope sender as its sender.
				email === null ? arrival.envelope_from.toLowerCase() : email.sender,
				filed.kind === "parsed" ? filed.email.recipient : filed.recipient,
				email?.cc ?? null,
				email?.bcc ?? null,
				// The time it arrived, also when it is finished later.
				arrival.started_at,
				email?.body ?? "",
				email?.in_reply_to ?? null,
				email?.email_references ?? null,
				// One that could not be read joins no conversation: it is its own.
				email?.thread_id ?? arrival.id,
				email?.message_id ?? null,
				email?.raw_headers ?? null,
				arrival.raw_key,
				arrival.raw_size,
				filed.kind === "parsed" ? null : filed.why,
				filed.auth_results,
				outcome?.read === true ? 1 : 0,
				outcome?.starred === true ? 1 : 0,
				outcome?.muted === true ? 1 : 0,
				// The sender's name, as the consumer cleaned it; one that could not be read has none.
				email?.sender_name ?? null,
				// The address it came to, from the arrival's own row: never from a header.
				arrival.delivered_to ?? null,
			);
			// Its words, in the same transaction, wherever it is filed (ADR-0031, decisions 3 and 5).
			indexWritten(sql, arrival.id);
			if (place !== Folders.SPAM && place !== Folders.TRASH) {
				for (const label of outcome?.labels ?? []) {
					sql.exec(
						`INSERT OR IGNORE INTO email_labels (email_id, label_id)
						 SELECT ?1, id FROM labels WHERE id = ?2`,
						arrival.id,
						label,
					);
				}
			}
			if (filed.kind === "parsed") {
				const since = new Date(now).toISOString();
				for (const file of filed.attachments) {
					sql.exec(
						`INSERT INTO attachments (id, email_id, filename, mimetype, size, content_id, disposition, uploading_since, storage_key)
						 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
						file.id,
						arrival.id,
						file.filename,
						file.mimetype,
						file.size,
						file.content_id ?? null,
						file.disposition ?? null,
						since,
						file.storage_key ?? null,
					);
				}
			}
			sql.exec(`DELETE FROM arrivals WHERE id = ?1`, arrival.id);
			return "filed";
		});
	} catch (error) {
		// The transaction wrote nothing; the arrival is still there for the caller to file.
		if (filed.kind === "parsed" && tooBig(error)) return "too_large";
		throw error;
	}
}

/** Step g, done: the files whose bytes are stored are part of the message. */
export function filesStored(storage: Storage, emailId: string, fileIds: readonly string[]): void {
	for (const fileId of fileIds) {
		storage.sql.exec(
			`UPDATE attachments SET uploading_since = NULL WHERE id = ?1 AND email_id = ?2`,
			fileId,
			emailId,
		);
	}
}

/**
 * A consumer claims an arrival before it parses it (ADR-0030, decision 6), and the attempt is
 * counted: the count is written before the work begins, so a message that stops the parser is
 * parsed on the first attempt and filed as `interrupted` from the second on (ADR-0015, decision
 * 9). The claim holds for `CLAIM_LEASE_MS`: another delivery of the same pointer meanwhile is
 * `busy` and does nothing, and the arrival rings again after the lease is over. `null` when the
 * arrival is not there: it was filed or removed.
 */
export function claimArrival(storage: Storage, id: string, now: number): Arrival | "busy" | null {
	const { sql } = storage;
	return storage.transactionSync(() => {
		const row = arrivalRow(sql, id);
		if (row === null) return null;
		if (row.claimed_at !== null && Date.parse(row.claimed_at) > now - CLAIM_LEASE_MS) {
			return "busy";
		}
		sql.exec(
			`UPDATE arrivals SET attempts = attempts + 1, claimed_at = ?2, ring_at = ?3 WHERE id = ?1`,
			id,
			iso(now),
			iso(now + ARRIVAL_STALE_MS),
		);
		return {
			...row,
			attempts: Number(row.attempts) + 1,
			claimed_at: iso(now),
			ring_at: iso(now + ARRIVAL_STALE_MS),
		};
	});
}

/**
 * What waits (ADR-0030, decision 10): how many arrivals are older than fifteen minutes, and when
 * the oldest of them came. Nothing of their content.
 */
export function waitingArrivals(
	sql: SqlStorage,
	now: number,
): { waiting: number; oldest: string | null } {
	const row = [
		...sql.exec(
			`SELECT COUNT(*) AS n, MIN(started_at) AS oldest FROM arrivals WHERE started_at < ?1`,
			iso(now - ARRIVAL_STALE_MS),
		),
	][0];
	const waiting = Number(row?.n ?? 0);
	return { waiting, oldest: waiting > 0 && typeof row?.oldest === "string" ? row.oldest : null };
}

// ── Reading ────────────────────────────────────────────────────────

/** Where a message's original is, for the two routes that read it. Never part of an answer. */
export interface OriginalOf {
	raw_key: string | null;
	raw_size: number | null;
	date: string | null;
	auth_results: string | null;
}

/** The original of a message of this mailbox, or `null` when there is no such message. */
export function originalOf(storage: Storage, id: string): OriginalOf | null {
	const row = [
		...storage.sql.exec(
			`SELECT raw_key, raw_size, date, auth_results FROM emails WHERE id = ?1`,
			id,
		),
	][0] as unknown as OriginalOf | undefined;
	if (row === undefined) return null;
	return { ...row, raw_key: row.raw_key === "" ? null : row.raw_key };
}

/**
 * A message's row as it is answered: with `has_original`, and without the key of the original
 * and the platform's field, which stay inside the Worker (decision 4).
 */
export function shownMessage<T extends object>(
	row: T,
): Omit<T, "raw_key" | "auth_results"> & { has_original: boolean } {
	const {
		raw_key,
		auth_results: _kept,
		...rest
	} = row as T & {
		raw_key?: unknown;
		auth_results?: unknown;
	};
	return {
		...(rest as Omit<T, "raw_key" | "auth_results">),
		has_original: typeof raw_key === "string" && raw_key !== "",
	};
}

// ── Deleting (decision 22: objects go before rows) ─────────────────

/**
 * The keys of every object a message has: its files, stored or still on their way, and its
 * original. `null` when there is no such message.
 */
export function messageKeys(storage: Storage, id: string): string[] | null {
	const { sql } = storage;
	const row = [...sql.exec(`SELECT raw_key FROM emails WHERE id = ?1`, id)][0];
	if (row === undefined) return null;
	const keys = [
		...sql.exec(`SELECT ${KEY_COLUMNS} FROM attachments WHERE email_id = ?1`, id),
	].flatMap((file) => fileKeys(file as unknown as Parameters<typeof fileKeys>[0]));
	if (typeof row.raw_key === "string" && row.raw_key !== "") keys.push(row.raw_key);
	return keys;
}

/** The keys of the originals of these messages. */
export function rawKeysOf(sql: SqlStorage, ids: readonly string[]): string[] {
	if (ids.length === 0) return [];
	const marks = ids.map(() => "?").join(", ");
	return [
		...sql.exec(
			`SELECT raw_key FROM emails WHERE id IN (${marks}) AND raw_key IS NOT NULL AND raw_key != ''`,
			...ids,
		),
	].map((row) => String(row.raw_key));
}

/**
 * The keys of everything the mailbox has in the bucket: every file (under its key, and under the
 * one a move stopped half way was writing, ADR-0029), every original, and the original of every
 * arrival that is not a message yet.
 */
export function allKeys(storage: Storage): string[] {
	const { files, originals, arrivals } = keysByKind(storage);
	return [...files, ...originals, ...arrivals];
}

/** The same keys, by kind, as the report of a deleted mailbox counts them (ADR-0032). */
export function keysByKind(storage: Storage): {
	files: string[];
	originals: string[];
	arrivals: string[];
} {
	const { sql } = storage;
	return {
		files: [...sql.exec(`SELECT ${KEY_COLUMNS} FROM attachments`)].flatMap((file) =>
			fileKeys(file as unknown as Parameters<typeof fileKeys>[0]),
		),
		originals: [
			...sql.exec(`SELECT raw_key FROM emails WHERE raw_key IS NOT NULL AND raw_key != ''`),
		].map((row) => String(row.raw_key)),
		arrivals: [...sql.exec(`SELECT raw_key FROM arrivals`)].map((row) => String(row.raw_key)),
	};
}
