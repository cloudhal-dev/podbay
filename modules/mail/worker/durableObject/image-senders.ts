// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The addresses whose remote images a mailbox shows without being asked (ADR-0021), in its own
 * database: rows of `rules` with the kind `images` and the address in `sender`, under the unique
 * index the table has on `(kind, sender)` (decision 10). No migration.
 *
 * The list is the mailbox's, for every member (decision 7). The caller has made the address one
 * whole address (`imageSenderOf`); every query is a constant with bound values.
 */
import { IMAGE_SENDER_LIMIT, type ImageSender } from "../../shared/image-senders";

interface Storage {
	sql: SqlStorage;
	transactionSync: <T>(closure: () => T) => T;
}

const iso = (time: number) => new Date(time).toISOString();

/** The list, in the order of the addresses. */
export function list(sql: SqlStorage): ImageSender[] {
	return [
		...sql.exec<{ sender: string; set_at: string }>(
			`SELECT sender, set_at FROM rules WHERE kind = 'images' AND sender IS NOT NULL
			 ORDER BY sender LIMIT ?1`,
			IMAGE_SENDER_LIMIT,
		),
	].map((row) => ({ sender: row.sender, created_at: row.set_at }));
}

export type Added = { added: ImageSender; made: boolean } | "limit";

/** Puts an address on the list. One that is on it already changes nothing. */
export function add(storage: Storage, sender: string, by: string, now: number): Added {
	const { sql } = storage;
	return storage.transactionSync((): Added => {
		const held = [
			...sql.exec<{ sender: string; set_at: string }>(
				`SELECT sender, set_at FROM rules WHERE kind = 'images' AND sender = ?1`,
				sender,
			),
		][0];
		if (held !== undefined) {
			return { added: { sender: held.sender, created_at: held.set_at }, made: false };
		}
		const count = Number(
			[...sql.exec(`SELECT COUNT(*) AS n FROM rules WHERE kind = 'images'`)][0]?.n ?? 0,
		);
		if (count >= IMAGE_SENDER_LIMIT) return "limit";
		const bytes = crypto.getRandomValues(new Uint8Array(12));
		const id = `img_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
		sql.exec(
			`INSERT INTO rules (id, kind, position, sender, body, set_at, set_by)
			 VALUES (?1, 'images', 0, ?2, '{}', ?3, ?4)`,
			id,
			sender,
			iso(now),
			by,
		);
		return { added: { sender, created_at: iso(now) }, made: true };
	});
}

/** Takes an address off the list. False when it was not on it. */
export function remove(sql: SqlStorage, sender: string): boolean {
	return (
		sql.exec(`DELETE FROM rules WHERE kind = 'images' AND sender = ?1`, sender).rowsWritten > 0
	);
}
