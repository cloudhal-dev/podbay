// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Reporting phishing in the mailbox's own database (ADR-0034, decisions 2, 3, 4 and 9).
 *
 * - **Reporting** marks one message, keeping when and by whom in `phishing_reported_at` and
 *   `phishing_reported_by`, and moves it to Spam as "Report spam" does, ending a snooze; in one
 *   transaction. A message already marked keeps its first mark. Only a message that arrived can
 *   be reported: one that was sent, a draft and one that waits to leave are not.
 * - **The mark follows the message**: no move takes it off, and it goes with the row. Only
 *   `clear` takes it off, and moves nothing.
 * - **Everyone in the mailbox sees it**: every answer about the message, and the line of its
 *   conversation in the place it is, carries `phishing: { at }`. Who reported it is never in an
 *   answer; the route puts the person in the audit log.
 *
 * Nothing here sends, fetches or calls anything outside this database (decision 10).
 */
import { Folders } from "../../shared/folders";
import { OUT_OF_SNOOZED } from "./snooze";

/** What the answer of a message and of a line says about the mark. */
export type PhishingMark = { at: string } | null;

/** The places a received message is never in: what a person wrote, sent, or is sending. */
const NOT_RECEIVED: readonly string[] = [Folders.SENT, Folders.DRAFT, Folders.SCHEDULED];

interface Storage {
	sql: SqlStorage;
	transactionSync: <T>(closure: () => T) => T;
}

export type Reported = { marked: boolean; moved: boolean };

/**
 * Marks a message as reported, unless it is already, and moves it to Spam. `not_found` when
 * there is no such message, `not_received` when it is not one that arrived.
 */
export function report(
	storage: Storage,
	emailId: string,
	by: string,
	now: number,
): Reported | "not_found" | "not_received" {
	const { sql } = storage;
	return storage.transactionSync((): Reported | "not_found" | "not_received" => {
		const row = [
			...sql.exec(`SELECT folder_id, phishing_reported_at FROM emails WHERE id = ?1`, emailId),
		][0];
		if (row === undefined) return "not_found";
		const place = String(row.folder_id);
		if (NOT_RECEIVED.includes(place)) return "not_received";
		const marked = row.phishing_reported_at === null;
		if (marked) {
			sql.exec(
				`UPDATE emails SET phishing_reported_at = ?2, phishing_reported_by = ?3 WHERE id = ?1`,
				emailId,
				new Date(now).toISOString(),
				by,
			);
		}
		const moved = place !== Folders.SPAM;
		if (moved) {
			sql.exec(
				`UPDATE emails SET folder_id = ?2, ${OUT_OF_SNOOZED} WHERE id = ?1`,
				emailId,
				Folders.SPAM,
			);
		}
		return { marked, moved };
	});
}

/** Takes the mark off a message and moves nothing. Whether there was one to take off. */
export function clear(sql: SqlStorage, emailId: string): boolean | "not_found" {
	const row = [...sql.exec(`SELECT phishing_reported_at FROM emails WHERE id = ?1`, emailId)][0];
	if (row === undefined) return "not_found";
	if (row.phishing_reported_at === null) return false;
	sql.exec(
		`UPDATE emails SET phishing_reported_at = NULL, phishing_reported_by = NULL WHERE id = ?1`,
		emailId,
	);
	return true;
}

/** A query takes at most 100 bound parameters (docs/cloudflare/ledger.json); a chunk is named twice. */
const CHUNK = 45;

function chunked<T>(list: readonly T[]): T[][] {
	const out: T[][] = [];
	for (let start = 0; start < list.length; start += CHUNK)
		out.push(list.slice(start, start + CHUNK));
	return out;
}

/** When each of these messages was reported, for the ones that were. */
function marksOf(sql: SqlStorage, ids: readonly string[]): Map<string, string> {
	const marks = new Map<string, string>();
	for (const chunk of chunked([...new Set(ids)])) {
		const holes = chunk.map((_, index) => `?${index + 1}`).join(", ");
		for (const row of sql.exec(
			`SELECT id, phishing_reported_at FROM emails
			 WHERE id IN (${holes}) AND phishing_reported_at IS NOT NULL`,
			...chunk,
		)) {
			marks.set(String(row.id), String(row.phishing_reported_at));
		}
	}
	return marks;
}

/**
 * For the lines of conversations: the newest mark of a message of each conversation in each
 * place, so a line carries the mark when a message it stands for, in its place, was reported.
 */
function linesMarked(sql: SqlStorage, conversations: readonly string[]): Map<string, string> {
	const marks = new Map<string, string>();
	for (const chunk of chunked([...new Set(conversations)])) {
		const holes = chunk.map((_, index) => `?${index + 1}`).join(", ");
		for (const row of sql.exec(
			`SELECT COALESCE(thread_id, id) AS conversation, folder_id, MAX(phishing_reported_at) AS at
			 FROM emails
			 WHERE (thread_id IN (${holes}) OR (thread_id IS NULL AND id IN (${holes})))
			 AND phishing_reported_at IS NOT NULL
			 GROUP BY conversation, folder_id`,
			...chunk,
		)) {
			marks.set(`${row.folder_id}\n${row.conversation}`, String(row.at));
		}
	}
	return marks;
}

/**
 * The same rows, each with `phishing` (`{ at }` or `null`), and without either stored column:
 * who reported a message is never answered (decision 9).
 */
export function withPhishing<T extends object>(
	sql: SqlStorage,
	list: readonly T[],
): (Omit<T, "phishing_reported_at" | "phishing_reported_by"> & { phishing: PhishingMark })[] {
	const idOf = (row: T) => String((row as { id?: unknown }).id);
	const conversationOf = (row: T) => {
		const { id, thread_id } = row as { id?: unknown; thread_id?: unknown };
		return String(thread_id ?? id);
	};
	const own = marksOf(sql, list.map(idOf));
	const lines = list.filter((row) => "participants" in row);
	const ofLines = lines.length > 0 ? linesMarked(sql, lines.map(conversationOf)) : null;
	return list.map((row) => {
		const {
			phishing_reported_at: _at,
			phishing_reported_by: _by,
			...rest
		} = row as T & { phishing_reported_at?: unknown; phishing_reported_by?: unknown };
		const place = (row as { folder_id?: unknown }).folder_id;
		const at =
			own.get(idOf(row)) ??
			(ofLines !== null && "participants" in row
				? ofLines.get(`${String(place)}\n${conversationOf(row)}`)
				: undefined);
		return {
			...(rest as Omit<T, "phishing_reported_at" | "phishing_reported_by">),
			phishing: at === undefined ? null : { at },
		};
	});
}
