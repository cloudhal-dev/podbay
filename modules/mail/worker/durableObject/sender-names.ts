// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A sender's name in the answers of the mailbox (ADR-0033, decisions 4 and 5). The column
 * `sender_name` is written once, when a received message is filed (`./originals`), and read
 * here: every message and every line the mailbox answers goes through `withSenderNames`, which
 * takes the stored column out of the row and puts back what may be shown.
 *
 * - `sender_name`: the stored name, only when `senderName` gives it back unchanged, else `null`.
 * - `sender_names`, on a conversation's line (a row with `participants`): each participant's
 *   address, in lower case, to the name of the newest message from it that has one.
 *
 * A name never reaches `known_addresses`, a draft's `recipient_names`, or a tool (decisions 8
 * and 10): nothing here writes, and the tools answer named fields only (`lib/tools.ts`).
 */
import { type SenderNames, senderNamesOf, shownSenderName } from "../../shared/sender-names";

/** A query takes at most 100 bound parameters (docs/cloudflare/ledger.json); a chunk is named twice. */
const CHUNK = 45;

function chunked<T>(list: readonly T[]): T[][] {
	const out: T[][] = [];
	for (let start = 0; start < list.length; start += CHUNK)
		out.push(list.slice(start, start + CHUNK));
	return out;
}

const idOf = (row: object) => String((row as { id?: unknown }).id);
const conversationOf = (row: object) => {
	const { id, thread_id } = row as { id?: unknown; thread_id?: unknown };
	return String(thread_id ?? id);
};

/** The stored name of each of these messages that has one, with the sender its row keeps. */
function storedNames(
	sql: SqlStorage,
	ids: readonly string[],
): Map<string, { name: unknown; sender: unknown }> {
	const names = new Map<string, { name: unknown; sender: unknown }>();
	for (const chunk of chunked([...new Set(ids)])) {
		const marks = chunk.map((_, index) => `?${index + 1}`).join(", ");
		for (const row of sql.exec(
			`SELECT id, sender, sender_name FROM emails WHERE id IN (${marks}) AND sender_name IS NOT NULL`,
			...chunk,
		)) {
			names.set(String(row.id), { name: row.sender_name, sender: row.sender });
		}
	}
	return names;
}

/**
 * Every message of these conversations that keeps a name, with its sender and date, outside Spam
 * and Trash: a name from mail filed away there does not name a participant on the line.
 */
function namedInConversations(
	sql: SqlStorage,
	conversations: readonly string[],
): Map<string, { sender: unknown; name: unknown; date: unknown }[]> {
	const named = new Map<string, { sender: unknown; name: unknown; date: unknown }[]>();
	for (const chunk of chunked([...new Set(conversations)])) {
		const marks = chunk.map((_, index) => `?${index + 1}`).join(", ");
		for (const row of sql.exec(
			`SELECT COALESCE(thread_id, id) AS conversation, sender, sender_name, date FROM emails
			 WHERE (thread_id IN (${marks}) OR (thread_id IS NULL AND id IN (${marks})))
			 AND sender_name IS NOT NULL AND folder_id NOT IN ('spam', 'trash')`,
			...chunk,
		)) {
			const key = String(row.conversation);
			const list = named.get(key) ?? [];
			list.push({ sender: row.sender, name: row.sender_name, date: row.date });
			named.set(key, list);
		}
	}
	return named;
}

/**
 * The same rows, each with `sender_name` as it may be shown, and a conversation's line with
 * `sender_names` too. The stored column of a row read whole is replaced, never passed on.
 */
export function withSenderNames<T extends object>(
	sql: SqlStorage,
	list: readonly T[],
): (Omit<T, "sender_name"> & { sender_name: string | null; sender_names?: SenderNames })[] {
	const stored = storedNames(sql, list.map(idOf));
	const lines = list.filter((row) => "participants" in row);
	const named = lines.length > 0 ? namedInConversations(sql, lines.map(conversationOf)) : null;
	return list.map((row) => {
		const { sender_name: _stored, ...rest } = row as T & { sender_name?: unknown };
		const shown = {
			...(rest as Omit<T, "sender_name">),
			sender_name: shownSenderName(stored.get(idOf(row))?.name, stored.get(idOf(row))?.sender),
		};
		if (named === null || !("participants" in row)) return shown;
		const participants = (row as { participants?: unknown }).participants;
		return {
			...shown,
			sender_names: senderNamesOf(
				typeof participants === "string" ? participants : null,
				named.get(conversationOf(row)) ?? [],
			),
		};
	});
}
