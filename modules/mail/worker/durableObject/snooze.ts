// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Snooze in the mailbox's own database (ADR-0010, decisions 1 to 5).
 *
 * - **Snoozing** moves each message of a conversation that is in the Inbox to Snoozed, with
 *   the time it comes back (`snoozed_until`) and the place it came from (`snoozed_from`).
 * - **Waking** is one entry of the mailbox's single alarm (`./alarm`), before outgoing mail:
 *   every message whose time has come goes back to where it was and is marked unread. It is
 *   one statement on the rows it finds, so a run that fires twice finds nothing the second
 *   time, and a run that is late wakes everything that is due. A message in Snoozed without a
 *   time (which no write makes) is due at once: nothing stays in Snoozed for ever.
 * - **Once back**, `snoozed_until` is the time the message came back (the run that woke it,
 *   which may be later than the time it was given) and `snoozed_from` is empty. The lists show
 *   a conversation by the later of its date and that time, so a conversation that comes back is
 *   at the top of the Inbox, as new mail is.
 * - **A move ends a snooze** (decision 5): every write that moves a message out of Snoozed
 *   empties both columns (`OUT_OF_SNOOZED`), so it is not woken later.
 *
 * Every query is a constant with bound values.
 */
import { Folders } from "../../shared/folders";
import * as live from "./live";

interface Storage {
	sql: SqlStorage;
	transactionSync: <T>(closure: () => T) => T;
}

const iso = (time: number) => new Date(time).toISOString();

/** The messages of the conversation `?1`, by the index of `thread_id`. */
const OF_CONVERSATION = `(thread_id = ?1 OR (thread_id IS NULL AND id = ?1))`;

/**
 * What a move writes besides the place: a message that leaves Snoozed by a person's move is
 * no longer snoozed (decision 5). Spread into every `UPDATE emails SET folder_id = …`.
 */
export const OUT_OF_SNOOZED = `snoozed_until = CASE WHEN folder_id = '${Folders.SNOOZED}' THEN NULL ELSE snoozed_until END, snoozed_from = NULL`;

/** The place a woken message goes back to: where it came from, when that can take it. */
const BACK = `COALESCE(
	(SELECT f.id FROM folders f WHERE f.id = emails.snoozed_from AND f.id NOT IN ('${Folders.SNOOZED}', '${Folders.SCHEDULED}', '${Folders.SENT}', '${Folders.DRAFT}')),
	'${Folders.INBOX}')`;

const changed = (sql: SqlStorage): number =>
	Number([...sql.exec(`SELECT changes() AS n`)][0]?.n ?? 0);

/** The conversation a message belongs to and where the message is, or `null`. */
function messageOf(sql: SqlStorage, id: string): { conversation: string; place: string } | null {
	const row = [
		...sql.exec(
			`SELECT COALESCE(thread_id, id) AS conversation, folder_id FROM emails WHERE id = ?1`,
			id,
		),
	][0];
	if (row === undefined) return null;
	return { conversation: String(row.conversation), place: String(row.folder_id) };
}

// ── The alarm's entry ──────────────────────────────────────────────

/** The earliest time a snoozed message comes back, as the alarm reads its times. */
export function wakingTimes(sql: SqlStorage, now: number): number[] {
	const row = [
		...sql.exec(
			`SELECT MIN(snoozed_until) AS at, SUM(CASE WHEN snoozed_until IS NULL THEN 1 ELSE 0 END) AS untimed
			 FROM emails WHERE folder_id = ?1`,
			Folders.SNOOZED,
		),
	][0];
	if (Number(row?.untimed ?? 0) > 0) return [now];
	const at = typeof row?.at === "string" ? Date.parse(row.at) : Number.NaN;
	return Number.isFinite(at) ? [at] : [];
}

/**
 * Wakes every message whose time has come (decision 3): back where it was, unread, and told
 * as new mail. Safe to repeat. Says how many messages woke.
 */
export function wakeDue(storage: Storage, now: number): number {
	const { sql } = storage;
	return storage.transactionSync(() => {
		sql.exec(
			`UPDATE emails SET folder_id = ${BACK}, read = 0, snoozed_from = NULL, snoozed_until = ?2
			 WHERE folder_id = ?1 AND (snoozed_until IS NULL OR snoozed_until <= ?2)`,
			Folders.SNOOZED,
			iso(now),
		);
		const woke = changed(sql);
		// Mail that comes back is new mail: the tab's count and the notifications (decision 3).
		if (woke > 0) live.move(sql, ["delivery"]);
		return woke;
	});
}

/** The alarm's run: wakes what is due. It needs nothing but the mailbox's own database. */
export async function wake(
	object: { ctx: DurableObjectState },
	clock: () => number,
): Promise<undefined> {
	wakeDue(object.ctx.storage, clock());
	return undefined;
}

// ── A person's deeds ───────────────────────────────────────────────

export type Snoozed = { conversation: string; messages: number; until: string };
export type NotSnoozed = "not_found" | "scheduled" | "not_in_inbox";

/**
 * Snoozes the conversation of a message until a time (decision 2): each of its messages that
 * is in the Inbox goes to Snoozed. The caller has refused a time that is not still to come.
 */
export function snooze(storage: Storage, emailId: string, until: number): Snoozed | NotSnoozed {
	const { sql } = storage;
	return storage.transactionSync((): Snoozed | NotSnoozed => {
		const message = messageOf(sql, emailId);
		if (message === null) return "not_found";
		// A message that waits to leave is changed by nothing but its own way out (ADR-0016).
		if (message.place === Folders.SCHEDULED) return "scheduled";
		sql.exec(
			`UPDATE emails SET folder_id = ?2, snoozed_until = ?3, snoozed_from = folder_id
			 WHERE ${OF_CONVERSATION} AND folder_id = ?4`,
			message.conversation,
			Folders.SNOOZED,
			iso(until),
			Folders.INBOX,
		);
		const messages = changed(sql);
		if (messages === 0) return "not_in_inbox";
		return { conversation: message.conversation, messages, until: iso(until) };
	});
}

/**
 * Brings the snoozed messages of a conversation back now, to where each came from. `unread`
 * marks them unread, as the alarm does; a person who unsnoozes does not. Says how many.
 */
function back(sql: SqlStorage, conversation: string, now: number, unread: boolean): number {
	sql.exec(
		`UPDATE emails SET folder_id = ${BACK}, snoozed_from = NULL, snoozed_until = ?3
			${unread ? ", read = 0" : ""}
		 WHERE ${OF_CONVERSATION} AND folder_id = ?2`,
		conversation,
		Folders.SNOOZED,
		iso(now),
	);
	return changed(sql);
}

export type Unsnoozed = { conversation: string; messages: number };

/** "Unsnooze" (decision 5): the conversation of a message comes back now. */
export function unsnooze(
	storage: Storage,
	emailId: string,
	now: number,
): Unsnoozed | "not_found" | "scheduled" | "not_snoozed" {
	const { sql } = storage;
	return storage.transactionSync(() => {
		const message = messageOf(sql, emailId);
		if (message === null) return "not_found";
		if (message.place === Folders.SCHEDULED) return "scheduled";
		const messages = back(sql, message.conversation, now, false);
		if (messages === 0) return "not_snoozed";
		return { conversation: message.conversation, messages };
	});
}

/**
 * A snoozed conversation that gets an answer wakes at once (decision 4). Called when a message
 * that arrived was filed in the Inbox of that conversation. Says how many messages woke.
 */
export function wakeConversation(storage: Storage, conversation: string, now: number): number {
	return storage.transactionSync(() => back(storage.sql, conversation, now, true));
}

// ── What a line says ───────────────────────────────────────────────

/** A query takes at most 100 bound parameters (docs/cloudflare/ledger.json); a chunk is named twice. */
const CHUNK = 45;

function chunked<T>(list: readonly T[]): T[][] {
	const out: T[][] = [];
	for (let start = 0; start < list.length; start += CHUNK)
		out.push(list.slice(start, start + CHUNK));
	return out;
}

/** The conversations, among these, that are muted: one of their messages carries the mark. */
export function mutedConversations(sql: SqlStorage, conversations: readonly string[]): Set<string> {
	const muted = new Set<string>();
	for (const chunk of chunked([...new Set(conversations)])) {
		const marks = chunk.map((_, index) => `?${index + 1}`).join(", ");
		for (const row of sql.exec(
			`SELECT DISTINCT COALESCE(thread_id, id) AS conversation FROM emails
			 WHERE (thread_id IN (${marks}) OR (thread_id IS NULL AND id IN (${marks}))) AND muted = 1`,
			...chunk,
		)) {
			muted.add(String(row.conversation));
		}
	}
	return muted;
}

/** When each of these messages comes back, for the ones that are in Snoozed. */
function snoozedTimes(sql: SqlStorage, ids: readonly string[]): Map<string, string> {
	const times = new Map<string, string>();
	for (const chunk of chunked([...new Set(ids)])) {
		const marks = chunk.map((_, index) => `?${index + 2}`).join(", ");
		for (const row of sql.exec(
			`SELECT id, snoozed_until FROM emails WHERE folder_id = ?1 AND id IN (${marks})`,
			Folders.SNOOZED,
			...chunk,
		)) {
			if (typeof row.snoozed_until === "string") times.set(String(row.id), row.snoozed_until);
		}
	}
	return times;
}

/**
 * The same rows, each saying whether its conversation is muted (decision 7) and, for a message
 * in Snoozed, when it comes back; `null` for every other. The place a snoozed message came from
 * is the mailbox's own and is not part of an answer.
 */
export function withQuiet<T extends object>(
	sql: SqlStorage,
	list: readonly T[],
): (Omit<T, "snoozed_from" | "snoozed_until" | "muted"> & {
	muted: boolean;
	snoozed_until: string | null;
})[] {
	const idOf = (row: T) => String((row as { id?: unknown }).id);
	const conversation = (row: T) => {
		const { id, thread_id } = row as { id?: unknown; thread_id?: unknown };
		return String(thread_id ?? id);
	};
	const muted = mutedConversations(sql, list.map(conversation));
	const times = snoozedTimes(sql, list.map(idOf));
	return list.map((row) => {
		const {
			snoozed_from: _from,
			snoozed_until: _until,
			muted: _muted,
			...rest
		} = row as T & {
			snoozed_from?: unknown;
			snoozed_until?: unknown;
			muted?: unknown;
		};
		return {
			...(rest as Omit<T, "snoozed_from" | "snoozed_until" | "muted">),
			muted: muted.has(conversation(row)),
			snoozed_until: times.get(idOf(row)) ?? null,
		};
	});
}
