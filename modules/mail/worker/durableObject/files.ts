// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Whether a line's conversation carries files (#114). A person looking for "the mail with the
 * invoice" scans the list for that mark, so every list says it, from one read for the whole page
 * beside the one that gives the labels.
 *
 * A file is what the open message shows as one: a picture the text embeds (`inline`, with a
 * content id, of a kind the app shows) is part of the text and does not count, and neither does a
 * file of a draft whose bytes have not arrived (ADR-0011). Only whether: never a file's name, so
 * nothing a stranger wrote reaches the line by this.
 */
import { isShowableImage } from "../../shared/attachment-risk";

/** A query takes at most 100 bound parameters (docs/cloudflare/ledger.json); a chunk is named twice. */
const CHUNK = 45;

interface FileRow {
	conversation: string;
	mimetype: string;
	disposition: string | null;
	content_id: string | null;
}

/** Whether a file is a picture inside the text, as the open message draws it (`inlineImages`). */
function insideText(file: FileRow): boolean {
	return (
		file.disposition === "inline" && Boolean(file.content_id) && isShowableImage(file.mimetype)
	);
}

/** The conversations, among these, that carry a file. */
export function conversationsWithFiles(
	sql: SqlStorage,
	conversations: readonly string[],
): Set<string> {
	const having = new Set<string>();
	const unique = [...new Set(conversations)];
	for (let start = 0; start < unique.length; start += CHUNK) {
		const chunk = unique.slice(start, start + CHUNK);
		const marks = chunk.map((_, index) => `?${index + 1}`).join(", ");
		// By the two indexes of a conversation's messages (`thread_id`, and `id` for one without),
		// then by the index of a message's files: nothing else of the mailbox is read.
		const found = sql.exec(
			`SELECT COALESCE(e.thread_id, e.id) AS conversation, a.mimetype, a.disposition, a.content_id
			FROM emails e
			JOIN attachments a ON a.email_id = e.id
			WHERE (e.thread_id IN (${marks}) OR (e.thread_id IS NULL AND e.id IN (${marks})))
				AND a.uploading_since IS NULL`,
			...chunk,
		);
		for (const row of found as Iterable<FileRow>) {
			if (!insideText(row)) having.add(String(row.conversation));
		}
	}
	return having;
}

/** The same rows, each saying whether its conversation carries files. A row has an `id` and may have a `thread_id`. */
export function withFiles<T extends object>(
	sql: SqlStorage,
	list: readonly T[],
): (T & { has_files: boolean })[] {
	const conversation = (row: T) => {
		const { id, thread_id } = row as { id?: unknown; thread_id?: unknown };
		return String(thread_id ?? id);
	};
	const having = conversationsWithFiles(sql, list.map(conversation));
	return list.map((row) => ({ ...row, has_files: having.has(conversation(row)) }));
}
