// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The trusted senders of a mailbox (ADR-0035) in its own database: rows of `rules` with the kind
 * `trusted` and the address in `sender`, under the unique index the table has on
 * `(kind, sender)` (decision 9). No migration.
 *
 * The list is the mailbox's, for every member. The caller has made the address one whole address
 * (`trustedSenderOf`); every query is a constant with bound values. An address is never trusted
 * and blocked (decision 4): each list asks the other in the transaction that writes.
 */
import {
	isProven,
	TRUSTED_SENDER_LIMIT,
	type TrustedSender,
	trustedSenderOf,
} from "../../shared/trusted-senders";
import { provenDomainOf } from "../lib/original";

interface Storage {
	sql: SqlStorage;
	transactionSync: <T>(closure: () => T) => T;
}

const iso = (time: number) => new Date(time).toISOString();

/** The list, in the order of the addresses. */
export function list(sql: SqlStorage): TrustedSender[] {
	return [
		...sql.exec<{ sender: string; set_at: string }>(
			`SELECT sender, set_at FROM rules WHERE kind = 'trusted' AND sender IS NOT NULL
			 ORDER BY sender LIMIT ?1`,
			TRUSTED_SENDER_LIMIT,
		),
	].map((row) => ({ sender: row.sender, created_at: row.set_at }));
}

/** Whether an address is on the list, exactly. */
export function holds(sql: SqlStorage, sender: string): boolean {
	return (
		[...sql.exec(`SELECT 1 FROM rules WHERE kind = 'trusted' AND sender = ?1`, sender)].length > 0
	);
}

export type Trusted = { added: TrustedSender; made: boolean } | "limit" | "blocked";

/**
 * Puts an address on the list. One that is on it already changes nothing; one that is blocked by
 * its whole address is refused. A block of its domain is what the list is an exception to.
 */
export function add(storage: Storage, sender: string, by: string, now: number): Trusted {
	const { sql } = storage;
	return storage.transactionSync((): Trusted => {
		const held = [
			...sql.exec<{ sender: string; set_at: string }>(
				`SELECT sender, set_at FROM rules WHERE kind = 'trusted' AND sender = ?1`,
				sender,
			),
		][0];
		if (held !== undefined) {
			return { added: { sender: held.sender, created_at: held.set_at }, made: false };
		}
		// The limit first: a full list is not answered with "blocked", which the app takes as the
		// offer to unblock the address and try again.
		const count = Number(
			[...sql.exec(`SELECT COUNT(*) AS n FROM rules WHERE kind = 'trusted'`)][0]?.n ?? 0,
		);
		if (count >= TRUSTED_SENDER_LIMIT) return "limit";
		const blocked = [
			...sql.exec(`SELECT 1 FROM rules WHERE kind = 'block' AND sender = ?1`, sender),
		];
		if (blocked.length > 0) return "blocked";
		const bytes = crypto.getRandomValues(new Uint8Array(12));
		const id = `tru_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
		sql.exec(
			`INSERT INTO rules (id, kind, position, sender, body, set_at, set_by)
			 VALUES (?1, 'trusted', 0, ?2, '{}', ?3, ?4)`,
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
		sql.exec(`DELETE FROM rules WHERE kind = 'trusted' AND sender = ?1`, sender).rowsWritten > 0
	);
}

/**
 * The sender of a stored message, when trusting it would mean something (decision 6): the
 * platform proved the domain of its address, and it is not on the list yet. `null` otherwise:
 * for a message Podbay could not read, whose sender is only its envelope's, and for one reported
 * as phishing, which nothing here vouches for (decision 4).
 */
export function provenSender(sql: SqlStorage, emailId: string): string | null {
	const row = [
		...sql.exec(
			`SELECT sender, auth_results, raw_headers FROM emails
			 WHERE id = ?1 AND unparsed IS NULL AND phishing_reported_at IS NULL`,
			emailId,
		),
	][0];
	if (row === undefined) return null;
	const address = trustedSenderOf(row.sender);
	if (address === null || !isProven(address, provenDomainOf(row.auth_results, row.raw_headers))) {
		return null;
	}
	return holds(sql, address) ? null : address;
}
