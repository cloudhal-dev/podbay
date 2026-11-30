// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Mute in the mailbox's own database (ADR-0010, decisions 6 to 8).
 *
 * Muted is a mark on a conversation's messages, `muted`. Muting marks every message of the
 * conversation and archives what is in the Inbox; unmuting takes the mark off every message
 * that has it and moves nothing back. A message that waits to leave is changed by nothing but
 * its own way out (ADR-0016), so it is neither marked nor named.
 *
 * When a message arrives in a muted conversation (`atArrival`) it carries the mark too, and the
 * Inbox becomes Archive unless the mailbox's address is in its To: the order and the rule are
 * `placeOfArrival` in `shared/snooze.ts`, applied in `./rules`.
 */
import { Folders } from "../../shared/folders";
import { addressedDirectly } from "../../shared/snooze";

interface Storage {
	sql: SqlStorage;
	transactionSync: <T>(closure: () => T) => T;
}

/** The messages of the conversation `?1`, by the index of `thread_id`. */
const OF_CONVERSATION = `(thread_id = ?1 OR (thread_id IS NULL AND id = ?1))`;

const changed = (sql: SqlStorage): number =>
	Number([...sql.exec(`SELECT changes() AS n`)][0]?.n ?? 0);

function conversationOf(
	sql: SqlStorage,
	id: string,
): { conversation: string; place: string } | null {
	const row = [
		...sql.exec(
			`SELECT COALESCE(thread_id, id) AS conversation, folder_id FROM emails WHERE id = ?1`,
			id,
		),
	][0];
	if (row === undefined) return null;
	return { conversation: String(row.conversation), place: String(row.folder_id) };
}

export type Muted = { conversation: string; messages: number; archived: number };

/** Mutes the conversation of a message, and archives what of it is in the Inbox. */
export function mute(storage: Storage, emailId: string): Muted | "not_found" | "scheduled" {
	const { sql } = storage;
	return storage.transactionSync((): Muted | "not_found" | "scheduled" => {
		const found = conversationOf(sql, emailId);
		if (found === null) return "not_found";
		if (found.place === Folders.SCHEDULED) return "scheduled";
		sql.exec(
			`UPDATE emails SET muted = 1 WHERE ${OF_CONVERSATION} AND muted = 0 AND folder_id != ?2`,
			found.conversation,
			Folders.SCHEDULED,
		);
		const messages = changed(sql);
		sql.exec(
			`UPDATE emails SET folder_id = ?2 WHERE ${OF_CONVERSATION} AND folder_id = ?3`,
			found.conversation,
			Folders.ARCHIVE,
			Folders.INBOX,
		);
		return { conversation: found.conversation, messages, archived: changed(sql) };
	});
}

export type Unmuted = { conversation: string; messages: number };

/** Takes the mark off every message of the conversation that has it (decision 6). */
export function unmute(storage: Storage, emailId: string): Unmuted | "not_found" | "scheduled" {
	const { sql } = storage;
	return storage.transactionSync((): Unmuted | "not_found" | "scheduled" => {
		const found = conversationOf(sql, emailId);
		if (found === null) return "not_found";
		if (found.place === Folders.SCHEDULED) return "scheduled";
		sql.exec(
			`UPDATE emails SET muted = 0 WHERE ${OF_CONVERSATION} AND muted = 1`,
			found.conversation,
		);
		return { conversation: found.conversation, messages: changed(sql) };
	});
}

/**
 * What mute says about a message that arrives in a conversation: whether the conversation is
 * muted, and whether the message was sent to the mailbox directly (one of its addresses, its own
 * or an alias, in To: ADR-0036, decision 10).
 */
export function atArrival(
	sql: SqlStorage,
	conversation: string,
	to: string | null | undefined,
	mailbox: readonly string[],
): { muted: boolean; direct: boolean } {
	const muted =
		[
			...sql.exec(
				`SELECT 1 FROM emails WHERE ${OF_CONVERSATION} AND muted = 1 LIMIT 1`,
				conversation,
			),
		].length > 0;
	return { muted, direct: muted && addressedDirectly(to, mailbox) };
}
