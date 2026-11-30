// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Deleting for good from Trash or Spam (ADR-0009; issue #35). What goes is a scope inside one
 * of those two places (`../../shared/emptying`): everything there, the ticked lines, or what a
 * search finds there. It goes in batches, and each batch in two steps: the mailbox names some
 * messages and the objects they have, the route deletes those objects from the bucket, and then
 * the mailbox deletes the rows of exactly those messages in one transaction. Objects go before
 * rows (ADR-0015, decision 22), so a batch that fails half way leaves rows that can be deleted
 * again and never an object without a row.
 *
 * Nothing outside the place is named, whatever the scope says: a line is the messages of its
 * conversation that are in this place (ADR-0014, decision 4), and a search is held to it.
 */

import type { BulkFilter, BulkUnit } from "../../shared/bulk";
import { Folders } from "../../shared/folders";
import { chunks, marks, rows, scopeOf } from "./deeds";
import { fileKeys, KEY_COLUMNS } from "./drafts";
import { rawKeysOf } from "./originals";

/** The only places that can be emptied. Anything else is refused before this is reached. */
export const EMPTIABLE: readonly string[] = [Folders.TRASH, Folders.SPAM];

/**
 * Messages in one batch. A query takes at most 100 bound parameters
 * (docs/cloudflare/ledger.json); a batch names its messages in one.
 */
export const EMPTY_BATCH = 50;

interface Storage {
	sql: SqlStorage;
	transactionSync: <T>(closure: () => T) => T;
}

/** What is deleted inside the place: everything when neither is given. */
export interface EmptyScope {
	/** The ticked lines, each by the id of a message of it. */
	ids?: string[];
	unit?: BulkUnit;
	/** What a search finds in the place. */
	filter?: BulkFilter;
}

export interface BatchToEmpty {
	/** The messages of this batch. */
	ids: string[];
	/** The storage keys of what those messages have: their files and their originals. */
	keys: string[];
	/** With `ids` in the scope: how many of the ticked lines are in the place. */
	lines?: number;
}

export interface EmptiedBatch {
	/** Messages deleted in this batch. */
	deleted: number;
	/** Whether the scope still holds mail that was there when deleting was asked for. */
	more: boolean;
	/**
	 * The keys of the files whose rows went, as they were when they went. An old file being moved
	 * meanwhile (ADR-0029, `./moving`) may have been written under a key the batch did not name:
	 * the caller deletes these too, so nothing is left that no row names.
	 */
	keys: string[];
}

/** The lines of the named messages that are in the place: for each conversation, its anchors. */
function linesOf(sql: SqlStorage, place: string, before: string, scope: EmptyScope) {
	const lines = new Map<string, string[]>();
	for (const chunk of chunks([...new Set(scope.ids ?? [])])) {
		const found = rows<{ id: string; conversation: string }>(
			sql.exec(
				`SELECT id, COALESCE(thread_id, id) AS conversation FROM emails
					WHERE id IN (${marks(chunk.length)}) AND folder_id = ?${chunk.length + 1}
						AND date <= ?${chunk.length + 2}`,
				...chunk,
				place,
				before,
			),
		);
		for (const { id, conversation } of found) {
			// With conversations off a line is the message alone (ADR-0014, decision 8).
			const key = scope.unit === "message" ? `${conversation}\n${id}` : conversation;
			lines.set(key, [...(lines.get(key) ?? []), id]);
		}
	}
	return lines;
}

/**
 * The next messages of a scope, at most `limit`. For lines, the named messages come last: a
 * line is found again from them, so they go only once the rest of every line has gone.
 */
function next(
	sql: SqlStorage,
	place: string,
	before: string,
	scope: EmptyScope,
	limit: number,
): { ids: string[]; lines?: number } {
	if (scope.ids !== undefined) {
		const lines = linesOf(sql, place, before, scope);
		const anchors = new Set([...lines.values()].flat());
		const rest: string[] = [];
		if (scope.unit !== "message") {
			for (const chunk of chunks([...lines.keys()])) {
				const count = chunk.length;
				for (const { id } of rows<{ id: string }>(
					sql.exec(
						`SELECT id FROM emails
							WHERE (thread_id IN (${marks(count)}) OR (thread_id IS NULL AND id IN (${marks(count)})))
								AND folder_id = ?${count + 1} AND date <= ?${count + 2}
							ORDER BY date, id`,
						...chunk,
						place,
						before,
					),
				)) {
					if (!anchors.has(id)) rest.push(id);
				}
				if (rest.length >= limit) break;
			}
		}
		return { ids: [...rest, ...anchors].slice(0, limit), lines: lines.size };
	}
	if (scope.filter !== undefined) {
		const found = scopeOf({ ...scope.filter, folder: place }, before);
		if (found === null) return { ids: [] };
		return {
			ids: rows<{ id: string }>(
				sql.exec(
					`SELECT e.id FROM emails e WHERE ${found.where} ORDER BY e.date, e.id LIMIT ${limit}`,
					...found.params,
				),
			).map((row) => row.id),
		};
	}
	return {
		ids: rows<{ id: string }>(
			sql.exec(
				`SELECT id FROM emails WHERE folder_id = ?1 AND date <= ?2 ORDER BY date LIMIT ?3`,
				place,
				before,
				limit,
			),
		).map((row) => row.id),
	};
}

/**
 * What a search finds in the place and was stored by `before`: the conversations and the
 * messages. The count a person is shown before anything of it is deleted.
 */
export function countToEmpty(
	storage: Storage,
	place: string,
	before: string,
	filter: BulkFilter,
): { conversations: number; messages: number } {
	if (!EMPTIABLE.includes(place)) return { conversations: 0, messages: 0 };
	const found = scopeOf({ ...filter, folder: place }, before);
	if (found === null) return { conversations: 0, messages: 0 };
	const counted = rows<{ conversations: number; messages: number }>(
		storage.sql.exec(
			`SELECT COUNT(DISTINCT COALESCE(e.thread_id, e.id)) AS conversations, COUNT(*) AS messages
				FROM emails e WHERE ${found.where}`,
			...found.params,
		),
	)[0];
	return { conversations: counted?.conversations ?? 0, messages: counted?.messages ?? 0 };
}

/**
 * Names one batch of what a scope of the place held at `before`, and the objects of those
 * messages, and changes nothing. Mail stored after `before` is left alone, so what arrives in
 * Spam while it is emptied stays. `grew` when a search now finds more messages than `expect`,
 * the number the person was shown less what went since: nothing is named then.
 */
export function batchToEmpty(
	storage: Storage,
	place: string,
	before: string,
	scope: EmptyScope = {},
	expect?: number,
): BatchToEmpty | "grew" {
	if (!EMPTIABLE.includes(place)) return { ids: [], keys: [] };
	const { sql } = storage;
	if (scope.filter !== undefined && expect !== undefined) {
		if (countToEmpty(storage, place, before, scope.filter).messages > expect) return "grew";
	}
	const { ids, lines } = next(sql, place, before, scope, EMPTY_BATCH);
	const counted = lines === undefined ? {} : { lines };
	if (ids.length === 0) return { ids: [], keys: [], ...counted };
	const keys = rows<Parameters<typeof fileKeys>[0]>(
		sql.exec(
			`SELECT ${KEY_COLUMNS} FROM attachments WHERE email_id IN (${marks(ids.length)})`,
			...ids,
		),
	).flatMap(fileKeys);
	return { ids, keys: [...keys, ...rawKeysOf(sql, ids)], ...counted };
}

/**
 * Deletes the rows of a named batch, after its objects are gone: the messages, their label
 * rows and their attachment rows, all or none. The rows go wherever the messages are by now:
 * the objects of one that was moved out of the place meanwhile are gone all the same, and no
 * row may be left that names an object that is not there.
 */
export function emptyBatch(
	storage: Storage,
	place: string,
	before: string,
	ids: readonly string[],
	scope: EmptyScope = {},
): EmptiedBatch {
	if (!EMPTIABLE.includes(place)) return { deleted: 0, more: false, keys: [] };
	const { sql } = storage;
	const batch = ids.slice(0, EMPTY_BATCH);
	return storage.transactionSync(() => {
		let deleted = 0;
		let keys: string[] = [];
		if (batch.length > 0) {
			const these = marks(batch.length);
			keys = rows<Parameters<typeof fileKeys>[0]>(
				sql.exec(`SELECT ${KEY_COLUMNS} FROM attachments WHERE email_id IN (${these})`, ...batch),
			).flatMap(fileKeys);
			sql.exec(`DELETE FROM email_labels WHERE email_id IN (${these})`, ...batch);
			// What a deed recorded about a message goes with the message (ADR-0014, decision 18).
			sql.exec(`DELETE FROM deed_changes WHERE email_id IN (${these})`, ...batch);
			sql.exec(`DELETE FROM attachments WHERE email_id IN (${these})`, ...batch);
			deleted = Number(
				rows<{ n: number }>(
					sql.exec(`SELECT COUNT(*) AS n FROM emails WHERE id IN (${these})`, ...batch),
				)[0]?.n,
			);
			sql.exec(`DELETE FROM emails WHERE id IN (${these})`, ...batch);
		}
		return { deleted, more: next(sql, place, before, scope, 1).ids.length > 0, keys };
	});
}
