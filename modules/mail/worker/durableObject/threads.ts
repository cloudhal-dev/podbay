// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

/**
 * Which conversation an incoming message belongs to.
 *
 * A message names the messages it answers by their `Message-ID`, in `In-Reply-To` and
 * `References`. Those are written by the sender, so they are a claim, not a fact: the message
 * joins a conversation only when a message with one of those ids is in this mailbox **and** has
 * the same subject, reply prefixes aside. Without the second half, anyone who learned a
 * `Message-ID` could put their mail into someone else's conversation.
 */

import { shownMessage } from "./originals";

const REPLY_PREFIXES = /^(?:(?:re|fwd?|fw|aw|wg|r[eé]f|sv)\s*:\s*)+/i;
/** A query takes at most 100 bound parameters (docs/cloudflare/ledger.json). */
const MOST_IDS = 50;

/** A subject without its reply and forward prefixes, for comparing two messages. */
export function normalizeSubject(subject: string): string {
	return subject.replace(REPLY_PREFIXES, "").trim().toLowerCase();
}

/**
 * The conversation of the nearest message this one says it answers, or null when none of them
 * is here with the same subject. `messageIds` is oldest first, the message answered last.
 */
export function threadOfReferences(
	sql: SqlStorage,
	messageIds: readonly string[],
	subject: string,
): string | null {
	const ids = [...new Set(messageIds.filter((id) => id !== ""))].slice(-MOST_IDS);
	if (ids.length === 0) return null;
	const marks = ids.map(() => "?").join(", ");
	const found = [
		...sql.exec(
			`SELECT id, message_id, thread_id, subject FROM emails WHERE message_id IN (${marks})`,
			...ids,
		),
	];
	const wanted = normalizeSubject(subject);
	for (const id of ids.reverse()) {
		const answered = found.find(
			(row) => row.message_id === id && normalizeSubject(String(row.subject ?? "")) === wanted,
		);
		if (answered) return String(answered.thread_id ?? answered.id);
	}
	return null;
}

/**
 * The conversation of a recent message with the same subject that this sender took part in, for
 * a message that names nothing it answers. Moved out of the mailbox object's file unchanged.
 */
export function threadOfSubject(
	sql: SqlStorage,
	subject: string,
	senderAddress?: string,
): string | null {
	const normalized = normalizeSubject(subject);
	if (!normalized) return null;

	const result = sql.exec(
		`SELECT thread_id, subject,
		        GROUP_CONCAT(DISTINCT LOWER(sender)) as senders,
		        GROUP_CONCAT(DISTINCT LOWER(recipient)) as recipients
		 FROM emails
		 WHERE thread_id IS NOT NULL
		   AND thread_id != id
		   AND date >= datetime('now', '-7 days')
		 GROUP BY thread_id
		 ORDER BY MAX(date) DESC
		 LIMIT 50`,
	);

	const normalizedSender = senderAddress?.toLowerCase().trim();

	for (const row of result) {
		if (normalizeSubject(String(row.subject || "")) !== normalized) continue;

		if (normalizedSender) {
			const threadSenders = String(row.senders || "");
			const threadRecipients = String(row.recipients || "");
			const allParticipants = `${threadSenders},${threadRecipients}`;
			if (!allParticipants.includes(normalizedSender)) {
				continue;
			}
		}

		return String(row.thread_id);
	}
	return null;
}

/** The conversation a message is in, or `null` for no such message or one without a name. */
export function threadOf(sql: SqlStorage, emailId: string): string | null {
	const name = [...sql.exec(`SELECT thread_id FROM emails WHERE id = ?1`, emailId)][0]?.thread_id;
	return name == null ? null : String(name);
}

/**
 * A conversation's messages as they are answered, oldest first, with their bodies and files, in
 * two queries rather than one a message. A file whose bytes have not arrived is left out
 * (ADR-0011).
 */
export function messagesOf(sql: SqlStorage, threadId: string) {
	const messages = [
		...sql.exec(`SELECT * FROM emails WHERE thread_id = ?1 ORDER BY date ASC`, threadId),
	];
	if (messages.length === 0) return [];
	const ids = messages.map((email) => email.id as string);
	const placeholders = ids.map((_, i) => `?${i + 1}`).join(",");
	const files = new Map<string, Record<string, SqlStorageValue>[]>();
	for (const file of sql.exec(
		`SELECT * FROM attachments WHERE email_id IN (${placeholders}) AND uploading_since IS NULL`,
		...ids,
	)) {
		const emailId = String(file.email_id);
		files.set(emailId, [...(files.get(emailId) ?? []), file]);
	}
	return messages.map((email) => ({
		...shownMessage(email),
		read: !!email.read,
		starred: !!email.starred,
		attachments: files.get(String(email.id)) ?? [],
	}));
}
