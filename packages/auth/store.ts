// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Podbay's index in D1: instance roles, mailboxes, memberships and the audit log. Every query is
 * a prepared statement with bound values; writes that belong together go in one batch. D1 has no
 * interactive transactions.
 */
import { type InstanceRole, isInstanceRole, isMailboxRole, type MailboxRole } from "./authorize";

export interface MailboxRow {
	readonly id: string;
	/** Canonical, lower-case. */
	readonly address: string;
	/**
	 * The name the mailbox's Durable Object, and its assistant's, are reached by (ADR-0029,
	 * decision 3): its own id for a mailbox made since, `null` for one made before, whose object
	 * is named after its address. Only `mailboxStub` in mail's `lib/mailbox-rpc.ts` reads it.
	 */
	readonly objectName: string | null;
	readonly displayName: string;
	readonly settings: Record<string, unknown>;
	/** Raised by every save of the settings; a save names the one it was made on (#32). */
	readonly rev: number;
}

export interface MailboxAccess extends MailboxRow {
	readonly role: MailboxRole;
}

export interface AuditEntry {
	readonly actorUserId: string | null;
	readonly action: string;
	/** An opaque id or a mailbox address the instance itself owns. Never a correspondent. */
	readonly target?: string;
	readonly detail?: string;
}

interface RawMailbox {
	id: string;
	address: string;
	display_name: string;
	settings: string;
	rev: number;
	object_name: string | null;
	role?: string;
}

function parseSettings(text: string): Record<string, unknown> {
	try {
		const value: unknown = JSON.parse(text);
		return value !== null && typeof value === "object" && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

function toRow(raw: Omit<RawMailbox, "role">): MailboxRow {
	return {
		id: raw.id,
		address: raw.address,
		objectName: raw.object_name,
		displayName: raw.display_name,
		settings: parseSettings(raw.settings),
		rev: raw.rev,
	};
}

export function auditStatement(
	db: D1Database,
	entry: AuditEntry,
	now: string,
): D1PreparedStatement {
	return db
		.prepare(
			`insert into "audit" ("id", "at", "actor_user_id", "action", "target", "detail") values (?1, ?2, ?3, ?4, ?5, ?6)`,
		)
		.bind(
			crypto.randomUUID(),
			now,
			entry.actorUserId,
			entry.action,
			entry.target ?? null,
			entry.detail ?? null,
		);
}

export async function writeAudit(db: D1Database, entry: AuditEntry): Promise<void> {
	await auditStatement(db, entry, new Date().toISOString()).run();
}

export async function instanceRoleOf(db: D1Database, userId: string): Promise<InstanceRole | null> {
	const row = await db
		.prepare(`select "role" from "instance_roles" where "user_id" = ?1`)
		.bind(userId)
		.first<{ role: string }>();
	return row && isInstanceRole(row.role) ? row.role : null;
}

export async function ownerExists(db: D1Database): Promise<boolean> {
	const row = await db
		.prepare(`select 1 as "present" from "instance_roles" where "role" = 'owner' limit 1`)
		.first<{ present: number }>();
	return row !== null;
}

/** Whether the index has the instance's settings table yet (migration 0012). */
async function hasSettings(db: D1Database): Promise<boolean> {
	try {
		await db.prepare(`select 1 from "instance_settings" limit 1`).first();
		return true;
	} catch (error) {
		if (error instanceof Error && error.message.includes("no such table")) return false;
		throw error;
	}
}

/**
 * Make `userId` the first owner, and record the place the instance was set up in (ADR-0029,
 * decision 2). The insert only happens while no owner exists, so two setup calls that race
 * cannot both succeed; the place is written in the same transaction, only when this call made
 * the owner, and never over a place already recorded. On an index the migration of that table
 * has not reached the owner is made without it, and the place is recorded at the first request
 * that reaches mail once it has (`packages/auth/place.ts`). Returns whether this call created the
 * owner.
 */
export async function claimFirstOwner(
	db: D1Database,
	userId: string,
	place: string,
): Promise<boolean> {
	const now = new Date().toISOString();
	const settings = await hasSettings(db);
	const [inserted] = await db.batch([
		db
			.prepare(
				`insert into "instance_roles" ("user_id", "role", "created_at")
				 select ?1, 'owner', ?2 where not exists (select 1 from "instance_roles" where "role" = 'owner')`,
			)
			.bind(userId, now),
		...(!settings
			? []
			: [
					db
						.prepare(
							`insert or ignore into "instance_settings" ("key", "value", "updated_at", "updated_by")
							 select 'data_place', ?3, ?2, ?1
							 where exists (select 1 from "instance_roles" where "user_id" = ?1 and "role" = 'owner' and "created_at" = ?2)`,
						)
						.bind(userId, now, place),
				]),
	]);
	const created = (inserted?.meta.changes ?? 0) === 1;
	if (created) {
		await writeAudit(db, { actorUserId: userId, action: "setup.owner_created", target: userId });
	}
	return created;
}

/**
 * Whether a mailbox has `address` as its own address. Used by the rules a message leaves under
 * (`standing.ts`); inbound routing reads every address of a mailbox, aliases too
 * (`mailbox_addresses`, ADR-0036).
 */
export async function mailboxExists(db: D1Database, address: string): Promise<boolean> {
	const row = await db
		.prepare(`select 1 as "present" from "mailboxes" where "address" = ?1`)
		.bind(address)
		.first<{ present: number }>();
	return row !== null;
}

/**
 * Whether `address` is an address of any mailbox, its own or an alias (ADR-0036, decision 2):
 * a mailbox is never made at an address another mailbox answers to.
 */
export async function addressTaken(db: D1Database, address: string): Promise<boolean> {
	const row = await db
		.prepare(`select 1 as "present" from "mailbox_addresses" where "address" = ?1`)
		.bind(address)
		.first<{ present: number }>();
	return row !== null;
}

/**
 * The settings of the mailbox at `address`, or null. For code that already acts for a member of
 * that mailbox (the assistant); it is not an access check.
 */
export async function mailboxSettings(
	db: D1Database,
	address: string,
): Promise<Record<string, unknown> | null> {
	const row = await db
		.prepare(`select "settings" from "mailboxes" where "address" = ?1`)
		.bind(address)
		.first<{ settings: string }>();
	return row ? parseSettings(row.settings) : null;
}

/** The mailbox at `address` together with the user's membership, or null when there is none. */
export async function mailboxAccess(
	db: D1Database,
	userId: string,
	address: string,
): Promise<MailboxAccess | null> {
	const raw = await db
		.prepare(
			`select m."id", m."address", m."display_name", m."settings", m."rev", m."object_name", s."role"
			 from "mailboxes" m join "memberships" s on s."mailbox_id" = m."id"
			 where m."address" = ?1 and s."user_id" = ?2`,
		)
		.bind(address, userId)
		.first<RawMailbox>();
	if (!raw || !isMailboxRole(raw.role)) return null;
	return { ...toRow(raw), role: raw.role };
}

/**
 * A mailbox by its id, with the user's membership or null when they have none. For the guard
 * only: what a person without a membership may do with the result is decided by `authorize`,
 * and for everything but the member list that is nothing.
 */
export async function mailboxFor(
	db: D1Database,
	userId: string,
	id: string,
): Promise<{ readonly row: MailboxRow; readonly role: MailboxRole | null } | null> {
	const raw = await db
		.prepare(
			`select m."id", m."address", m."display_name", m."settings", m."rev", m."object_name", s."role"
			 from "mailboxes" m left join "memberships" s on s."mailbox_id" = m."id" and s."user_id" = ?2
			 where m."id" = ?1`,
		)
		.bind(id, userId)
		.first<Omit<RawMailbox, "role"> & { role: string | null }>();
	if (!raw) return null;
	return { row: toRow(raw), role: isMailboxRole(raw.role) ? raw.role : null };
}

export interface RegistryEntry {
	readonly id: string;
	readonly address: string;
	readonly name: string;
	readonly members: number;
	readonly owners: string[];
	/** The asking person's own membership, or null. */
	readonly role: MailboxRole | null;
}

/**
 * Every mailbox on the instance, for owners and administrators: its id, its address, who owns it and
 * how many members it has. No settings and nothing about its mail.
 */
export async function listAllMailboxes(db: D1Database, userId: string): Promise<RegistryEntry[]> {
	const result = await db
		.prepare(
			`select m."id", m."address", m."display_name",
			        (select count(*) from "memberships" s where s."mailbox_id" = m."id") as "members",
			        (select s."role" from "memberships" s where s."mailbox_id" = m."id" and s."user_id" = ?1) as "role",
			        (select group_concat(u."email", char(10)) from "memberships" s join "user" u on u."id" = s."user_id"
			          where s."mailbox_id" = m."id" and s."role" = 'owner') as "owners"
			 from "mailboxes" m order by m."address" limit 500`,
		)
		.bind(userId)
		.all<{
			id: string;
			address: string;
			display_name: string;
			members: number;
			role: string | null;
			owners: string | null;
		}>();
	return result.results.map((raw) => ({
		id: raw.id,
		address: raw.address,
		name: raw.display_name,
		members: raw.members,
		owners: raw.owners ? raw.owners.split("\n").sort() : [],
		role: isMailboxRole(raw.role) ? raw.role : null,
	}));
}

/** The mailboxes the user is a member of. Nobody gets a list of all mailboxes from here. */
export async function mailboxesOf(db: D1Database, userId: string): Promise<MailboxAccess[]> {
	const result = await db
		.prepare(
			`select m."id", m."address", m."display_name", m."settings", m."rev", m."object_name", s."role"
			 from "mailboxes" m join "memberships" s on s."mailbox_id" = m."id"
			 where s."user_id" = ?1 order by m."address"`,
		)
		.bind(userId)
		.all<RawMailbox>();
	const out: MailboxAccess[] = [];
	for (const raw of result.results) {
		if (isMailboxRole(raw.role)) out.push({ ...toRow(raw), role: raw.role });
	}
	return out;
}

export type CreateMailboxResult =
	| { readonly ok: true; readonly mailbox: MailboxRow }
	| { readonly ok: false; readonly reason: "exists" | "no_such_user" };

/**
 * Register a mailbox, its own address and its first owner in one batch. `ownerUserId` gets the
 * membership; the creator gets none unless they are that person. An address that is already
 * any mailbox's, its own or an alias, is refused: the primary key of `mailbox_addresses` holds
 * that even when two creations race (ADR-0036, decision 2).
 */
export async function createMailbox(
	db: D1Database,
	input: {
		readonly address: string;
		readonly displayName: string;
		readonly settings: Record<string, unknown>;
		readonly ownerUserId: string;
		readonly createdBy: string;
	},
): Promise<CreateMailboxResult> {
	if (await addressTaken(db, input.address)) return { ok: false, reason: "exists" };
	const owner = await db
		.prepare(`select 1 as "present" from "user" where "id" = ?1`)
		.bind(input.ownerUserId)
		.first<{ present: number }>();
	if (owner === null) return { ok: false, reason: "no_such_user" };

	const id = `mbx_${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	const settings = JSON.stringify(input.settings);
	try {
		await db.batch([
			db
				.prepare(
					`insert into "mailboxes" ("id", "address", "display_name", "settings", "created_at", "created_by", "object_name")
					 values (?1, ?2, ?3, ?4, ?5, ?6, ?1)`,
				)
				.bind(id, input.address, input.displayName, settings, now, input.createdBy),
			// Its own address, which routing and the sender check read (ADR-0036, decision 2).
			db
				.prepare(
					`insert into "mailbox_addresses" ("address", "mailbox_id", "own", "created_at", "created_by")
					 values (?1, ?2, 1, ?3, ?4)`,
				)
				.bind(input.address, id, now, input.createdBy),
			db
				.prepare(
					`insert into "memberships" ("mailbox_id", "user_id", "role", "created_at", "created_by")
					 values (?1, ?2, 'owner', ?3, ?4)`,
				)
				.bind(id, input.ownerUserId, now, input.createdBy),
			auditStatement(
				db,
				{
					actorUserId: input.createdBy,
					action: "mailbox.created",
					target: input.address,
					detail: input.ownerUserId === input.createdBy ? "owner: creator" : "owner: another user",
				},
				now,
			),
		]);
	} catch (error) {
		// Two creations of the same address raced, or an alias was given it meanwhile; the unique
		// index or the primary key refused this batch whole.
		if (await addressTaken(db, input.address)) return { ok: false, reason: "exists" };
		throw error;
	}
	return {
		ok: true,
		mailbox: {
			id,
			address: input.address,
			// A mailbox made now is reached by its id, never by its address (ADR-0029, decision 3).
			objectName: id,
			displayName: input.displayName,
			settings: input.settings,
			// The column's default: a new mailbox's settings are at their first `rev`.
			rev: 1,
		},
	};
}

/**
 * Replaces the settings of a mailbox, if they are still at `rev`, and raises `rev`. Answers
 * whether they were replaced: false when another save came first (#32).
 *
 * The compare is in the write: both statements name `rev`, and a batch is one transaction, so
 * two saves made on the same copy cannot both be taken, and the record is written only for the
 * one that was. The record goes first, so that it is compared against what the update replaces.
 */
export async function updateMailboxSettings(
	db: D1Database,
	mailboxId: string,
	settings: Record<string, unknown>,
	rev: number,
	actorUserId: string,
	address: string,
): Promise<boolean> {
	const [, updated] = await db.batch([
		db
			.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target", "detail")
				 select ?1, ?2, ?3, 'mailbox.settings_updated', ?4, null
				 where exists (select 1 from "mailboxes" where "id" = ?5 and "rev" = ?6)`,
			)
			.bind(crypto.randomUUID(), new Date().toISOString(), actorUserId, address, mailboxId, rev),
		db
			.prepare(
				`update "mailboxes" set "settings" = ?1, "rev" = "rev" + 1 where "id" = ?2 and "rev" = ?3`,
			)
			.bind(JSON.stringify(settings), mailboxId, rev),
	]);
	return (updated?.meta.changes ?? 0) === 1;
}

/** The rows of the index that go with a mailbox, counted before they go (ADR-0032, decision 15). */
export interface IndexRemoved {
	mailbox: number;
	memberships: number;
	keyGrants: number;
	ownerMarks: number;
}

/** The index's rows of a mailbox, counted as one JSON object. `?1` is the mailbox's id. */
const INDEX_COUNTS = `json_object(
	'mailbox', (select count(*) from "mailboxes" where "id" = ?1),
	'memberships', (select count(*) from "memberships" where "mailbox_id" = ?1),
	'keyGrants', (select count(*) from "api_key_mailboxes" where "mailbox_id" = ?1),
	'ownerMarks', (select count(*) from "manager_changes_seen" where "mailbox_id" = ?1))`;

/**
 * Remove the mailbox row; its memberships, its addresses, the keys' grants for it and its
 * owners' marks go with it (foreign keys). Each of its aliases is recorded as taken, so a later
 * gift of one says it was another mailbox's (ADR-0036, question 3). One batch, one transaction:
 * the rows that go are counted, the audit record of the deletion is written with those counts
 * and `removed` (what the mailbox's own storage gave up, counts only) in its `detail`, and then
 * the row goes. The audit records stay (ADR-0032, decision 15).
 */
export async function deleteMailbox(
	db: D1Database,
	mailboxId: string,
	actorUserId: string,
	address: string,
	removed: Record<string, unknown> = {},
): Promise<IndexRemoved> {
	const now = new Date().toISOString();
	const aliases = await db
		.prepare(`select "address" from "mailbox_addresses" where "mailbox_id" = ?1 and "own" = 0`)
		.bind(mailboxId)
		.all<{ address: string }>();
	const [counted] = await db.batch<{ counts: string }>([
		db.prepare(`select ${INDEX_COUNTS} as "counts"`).bind(mailboxId),
		...aliases.results.map((alias) =>
			auditStatement(
				db,
				{
					actorUserId,
					// The form mail's `lib/addresses.ts` writes, which the audit log reads back.
					action: "mailbox.address_removed",
					target: address,
					detail: `address: ${alias.address}`,
				},
				now,
			),
		),
		db
			.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target", "detail")
				 values (?2, ?3, ?4, 'mailbox.deleted', ?5, json_set(?6, '$.index', json(${INDEX_COUNTS})))`,
			)
			.bind(mailboxId, crypto.randomUUID(), now, actorUserId, address, JSON.stringify(removed)),
		db.prepare(`delete from "mailboxes" where "id" = ?1`).bind(mailboxId),
	]);
	const text = counted?.results[0]?.counts;
	const parsed = (typeof text === "string" ? JSON.parse(text) : {}) as Partial<IndexRemoved>;
	return {
		mailbox: Number(parsed.mailbox ?? 0),
		memberships: Number(parsed.memberships ?? 0),
		keyGrants: Number(parsed.keyGrants ?? 0),
		ownerMarks: Number(parsed.ownerMarks ?? 0),
	};
}
