// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Which mailbox this object is (ADR-0029, decision 5).
 *
 * A mailbox made since ADR-0029 is named by its id, so its object cannot learn its address
 * from its name. It keeps both in its own table instead: one row, written by the Worker when the
 * mailbox is made (`identify`). An object made before is named by its address; it learns that
 * address from its name the first time it wakes after the migration (`fromOldName`), and its id from
 * the Worker when the Worker next reaches it from the index.
 *
 * The address the object sends as (`./leaving`) and answers as (`./rules`) is read from here and
 * from nothing else. An object whose name says another mailbox than its row refuses to send and
 * logs it: that is a fault no request can cause, and nothing must leave in a wrong name.
 */
import { log } from "@podbay/platform/log";

export interface Identity {
	/** The mailbox's id in the index; `null` for an object made before until the Worker tells it. */
	readonly mailbox_id: string | null;
	readonly address: string;
}

/** The object's identity, or `null` when it has none yet. */
export function read(sql: SqlStorage): Identity | null {
	const row = [...sql.exec(`SELECT mailbox_id, address FROM identity LIMIT 1`)][0];
	if (row === undefined) return null;
	return {
		mailbox_id: typeof row.mailbox_id === "string" ? row.mailbox_id : null,
		address: String(row.address),
	};
}

/** Whether a name an object was reached by is an address: only an object made before has one. */
const isAddress = (name: string): boolean => name.includes("@") && !name.startsWith("mbx_");

/**
 * At every wake: an object made before ADR-0029, named by its address, that has no identity yet
 * learns its address from its name. Once; an object named by its id learns nothing here.
 */
export function fromOldName(ctx: DurableObjectState): void {
	const name = ctx.id.name;
	if (name === undefined || !isAddress(name)) return;
	if (read(ctx.storage.sql) !== null) return;
	ctx.storage.sql.exec(`INSERT INTO identity (mailbox_id, address) VALUES (NULL, ?1)`, name);
}

/**
 * The Worker says which mailbox this is: when the mailbox is made, and to an object made before,
 * whose id it does not know yet. An identity is never changed: a different mailbox id or address
 * than the one recorded is refused and logged. The id of an object made before is filled once.
 * `learned` when the row was written or filled now, `known` when it already said so.
 */
export function identify(
	ctx: DurableObjectState,
	mailboxId: string,
	address: string,
): "learned" | "known" | "conflict" {
	const { sql } = ctx.storage;
	const name = ctx.id.name;
	if (name !== undefined && name !== mailboxId && name !== address) {
		log.error("mailbox.identity_conflict", { mailbox: ctx.id.toString() });
		return "conflict";
	}
	return ctx.storage.transactionSync(() => {
		const known = read(sql);
		if (known === null) {
			sql.exec(`INSERT INTO identity (mailbox_id, address) VALUES (?1, ?2)`, mailboxId, address);
			return "learned";
		}
		if (
			known.address !== address ||
			(known.mailbox_id !== null && known.mailbox_id !== mailboxId)
		) {
			log.error("mailbox.identity_conflict", { mailbox: ctx.id.toString() });
			return "conflict";
		}
		if (known.mailbox_id !== null) return "known";
		sql.exec(`UPDATE identity SET mailbox_id = ?1 WHERE mailbox_id IS NULL`, mailboxId);
		return "learned";
	});
}

/**
 * The address this mailbox sends and answers as, or `null`: when it has no identity, or when
 * the name it was reached by is neither its id nor its address. The second is logged, without
 * the address.
 */
export function ownAddress(ctx: DurableObjectState): string | null {
	const known = read(ctx.storage.sql);
	if (known === null) return null;
	const name = ctx.id.name;
	// No name (an alarm set long ago, an id made from a string) is no disagreement: the row says.
	if (name !== undefined && name !== known.address && name !== known.mailbox_id) {
		log.error("mailbox.identity_conflict", { mailbox: ctx.id.toString() });
		return null;
	}
	return known.address;
}
