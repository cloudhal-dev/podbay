// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The addresses of a mailbox in the index (ADR-0036): `mailbox_addresses`, one row for every
 * address of every mailbox, its own (`own = 1`) and its aliases. Every query is a constant with
 * bound values; writes that belong together are one batch.
 *
 * - **Routing** reads `mailboxOfAddress`: the mailbox an envelope recipient is delivered to.
 *   An alias only ever picks a row; the mailbox's objects are reached from that row, by its id
 *   or its own address (ADR-0029), never by the alias (decision 4).
 * - **The sender check** reads `addressesOf` and `addressesOfOwn`, each time, at the press and
 *   when a message leaves (decision 9). The list never comes from a request.
 * - **Giving and taking** an alias are `giveAlias` and `takeAlias`, each with its audit line in
 *   the same batch (decision 7). Deleting a mailbox records its aliases as taken in the batch
 *   that deletes it (`deleteMailbox` in the shell's index store), and the rows go with it.
 * - **What the instance has seen** of an address (decision 12) is noted by `noteArrived`,
 *   `noteLeft` and `noteRefused`: a day, and a code of the sending service, never more.
 */
import { type AddressView, ALIAS_LIMITS } from "../../shared/addresses";
import type { MailboxName } from "./mailbox-rpc";

/** The audit actions of an address given and taken (decision 7). */
export const ADDRESS_ACTIONS = {
	given: "mailbox.address_added",
	taken: "mailbox.address_removed",
} as const;

/**
 * In what capacity an address was given or taken: as an owner of the mailbox, or as someone who
 * manages the instance and is not one (#13). The second is in the notice its owners are shown.
 */
export type AddressActorKind = "owner" | "manager";

/**
 * The detail of an audit row of an address: the address; for one given that was another
 * mailbox's before, that it was (question 3); and the capacity it was changed in. The other
 * mailbox is not named: the owners of this one read the line, and they are not told another
 * mailbox exists. Without a capacity, the form a mailbox's deletion writes.
 */
export const addressDetail = (
	address: string,
	wasAnothers = false,
	as?: AddressActorKind,
): string =>
	`address: ${address}${wasAnothers ? ", was: another mailbox" : ""}${as === undefined ? "" : `, as: ${as}`}`;

/** Every form the detail of an address row can take, for an exact comparison. */
const everyDetail = (address: string): string[] =>
	[false, true].flatMap((was) =>
		[undefined, "owner" as const, "manager" as const].map((as) => addressDetail(address, was, as)),
	);

/** Whether the person is an owner of the mailbox now: the capacity a change is recorded in. */
async function capacityOf(
	db: D1Database,
	mailboxId: string,
	userId: string,
): Promise<AddressActorKind> {
	const row = await db
		.prepare(
			`select 1 as "owner" from "memberships"
			 where "mailbox_id" = ?1 and "user_id" = ?2 and "role" = 'owner'`,
		)
		.bind(mailboxId, userId)
		.first<{ owner: number }>();
	return row === null ? "manager" : "owner";
}

/**
 * Whether the person is a member of the mailbox, in any role. What the instance has seen of an
 * address (when mail last arrived, when a message last left) is a fact about the mailbox's mail,
 * so it is shown to members only: managing is not reading.
 */
export async function isMemberOf(
	db: D1Database,
	mailboxId: string,
	userId: string,
): Promise<boolean> {
	const row = await db
		.prepare(`select 1 as "member" from "memberships" where "mailbox_id" = ?1 and "user_id" = ?2`)
		.bind(mailboxId, userId)
		.first<{ member: number }>();
	return row !== null;
}

/**
 * Writes the own address of a mailbox when its row is missing, as the batch that makes a mailbox
 * writes it (decision 2). A row that is there is left as it is; nothing else is changed.
 */
export async function ensureOwnAddress(
	db: D1Database,
	mailbox: { readonly id: string; readonly address: string },
): Promise<void> {
	await db
		.prepare(
			`insert or ignore into "mailbox_addresses" ("address", "mailbox_id", "own", "created_at")
			 select m."address", m."id", 1, m."created_at" from "mailboxes" m
			 where m."id" = ?1 and m."address" = ?2
			   and not exists (select 1 from "mailbox_addresses" a where a."mailbox_id" = m."id" and a."own" = 1)`,
		)
		.bind(mailbox.id, mailbox.address)
		.run();
}

/** The day of a time, as the observations keep it. */
export const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

/**
 * The mailbox an address belongs to, its own or an alias, as naming its objects needs it, or
 * `null`. Used by inbound routing (decision 4).
 */
export async function mailboxOfAddress(
	db: D1Database,
	address: string,
): Promise<MailboxName | null> {
	const row = await db
		.prepare(
			`select m."id", m."address", m."object_name" from "mailbox_addresses" a
			 join "mailboxes" m on m."id" = a."mailbox_id" where a."address" = ?1`,
		)
		.bind(address)
		.first<{ id: string; address: string; object_name: string | null }>();
	return row === null ? null : { id: row.id, address: row.address, objectName: row.object_name };
}

/** Every address of the mailbox with this id, its own first, then its aliases in order. */
export async function addressesOf(db: D1Database, mailboxId: string): Promise<string[]> {
	const rows = await db
		.prepare(
			`select "address" from "mailbox_addresses" where "mailbox_id" = ?1
			 order by "own" desc, "address" limit ${ALIAS_LIMITS.perMailbox + 1}`,
		)
		.bind(mailboxId)
		.all<{ address: string }>();
	return rows.results.map((row) => row.address);
}

/**
 * Every address of the mailbox whose own address is `own`, its own first: for the mailbox's
 * object, which knows itself by its own address (ADR-0029, decision 5). Empty when the mailbox is
 * not in the index.
 */
export async function addressesOfOwn(db: D1Database, own: string): Promise<string[]> {
	const rows = await db
		.prepare(
			`select a."address" from "mailbox_addresses" a
			 join "mailboxes" m on m."id" = a."mailbox_id" where m."address" = ?1
			 order by a."own" desc, a."address" limit ${ALIAS_LIMITS.perMailbox + 1}`,
		)
		.bind(own)
		.all<{ address: string }>();
	return rows.results.map((row) => row.address);
}

/** The addresses of several mailboxes, by their ids: for the list a person's mailboxes are in. */
export async function addressesOfMany(
	db: D1Database,
	mailboxIds: readonly string[],
): Promise<Map<string, string[]>> {
	const found = new Map<string, string[]>(mailboxIds.map((id) => [id, []]));
	if (mailboxIds.length === 0) return found;
	const rows = await db
		.prepare(
			`select "mailbox_id", "address" from "mailbox_addresses"
			 where "mailbox_id" in (select value from json_each(?1))
			 order by "mailbox_id", "own" desc, "address"`,
		)
		.bind(JSON.stringify(mailboxIds))
		.all<{ mailbox_id: string; address: string }>();
	for (const row of rows.results) found.get(row.mailbox_id)?.push(row.address);
	return found;
}

interface RawAddress {
	address: string;
	own: number;
	created_at: string;
	given_by: string | null;
	arrived_on: string | null;
	left_on: string | null;
	refused_on: string | null;
	refused_code: string | null;
}

/**
 * What someone who manages the instance is shown of a mailbox's addresses (decision 12): what
 * the instance was told (`configured`, from `DOMAINS`) and, with `observed`, what it has seen,
 * nothing more. When mail last arrived or a message last left is a fact about the mailbox's
 * mail, so a caller who is not a member is not given it (managing is not reading): the three
 * fields are `null` for them, and the columns are not read.
 */
export async function addressViews(
	db: D1Database,
	mailboxId: string,
	domains: readonly string[],
	observed: boolean,
): Promise<AddressView[]> {
	const rows = await db
		.prepare(
			observed
				? `select a."address", a."own", a."created_at", u."email" as "given_by", a."arrived_on",
				          a."left_on", a."refused_on", a."refused_code"
				   from "mailbox_addresses" a left join "user" u on u."id" = a."created_by"
				   where a."mailbox_id" = ?1 order by a."own" desc, a."address"`
				: `select a."address", a."own", a."created_at", u."email" as "given_by",
				          null as "arrived_on", null as "left_on", null as "refused_on", null as "refused_code"
				   from "mailbox_addresses" a left join "user" u on u."id" = a."created_by"
				   where a."mailbox_id" = ?1 order by a."own" desc, a."address"`,
		)
		.bind(mailboxId)
		.all<RawAddress>();
	return rows.results.map((raw) => ({
		address: raw.address,
		own: raw.own === 1,
		configured: domains.includes(raw.address.slice(raw.address.indexOf("@") + 1)),
		givenAt: raw.created_at,
		givenBy: raw.given_by,
		arrivedOn: raw.arrived_on,
		leftOn: raw.left_on,
		refused:
			raw.refused_on !== null && raw.refused_code !== null
				? { on: raw.refused_on, code: raw.refused_code }
				: null,
	}));
}

/**
 * Whether an address was another mailbox's before: an alias taken from one, or the own address
 * of one that was deleted, read from the audit record (question 3). The record is never
 * rewritten, so this cannot be taken back out of it.
 */
async function wasAnothers(db: D1Database, address: string, ownOfThis: string): Promise<boolean> {
	const row = await db
		.prepare(
			`select 1 as "was" from "audit"
			 where ("action" in (?2, ?3) and "target" <> ?4 and "detail" in (select value from json_each(?5)))
			    or ("action" = 'mailbox.deleted' and "target" = ?1)
			 limit 1`,
		)
		.bind(
			address,
			ADDRESS_ACTIONS.given,
			ADDRESS_ACTIONS.taken,
			ownOfThis,
			JSON.stringify(everyDetail(address)),
		)
		.first<{ was: number }>();
	return row !== null;
}

/**
 * Whether an address is any mailbox's: a row of `mailbox_addresses`, or the own address of a
 * mailbox, also one whose own row is missing (decision 2).
 */
async function addressInUse(db: D1Database, address: string): Promise<boolean> {
	const row = await db
		.prepare(
			`select 1 as "taken" where exists (select 1 from "mailbox_addresses" where "address" = ?1)
			    or exists (select 1 from "mailboxes" where "address" = ?1)`,
		)
		.bind(address)
		.first<{ taken: number }>();
	return row !== null;
}

export type Given = { given: true; wasAnothers: boolean } | { given: false; why: "taken" | "full" };

/**
 * Gives `alias` to the mailbox (decision 7), with its audit line, in one batch. The insert
 * happens only while the mailbox has fewer aliases than it may, in the statement that counts
 * them, so two that race cannot pass the limit; an address that is already any mailbox's, its
 * own or an alias, is refused by the primary key and nothing is written (decision 2).
 */
export async function giveAlias(
	db: D1Database,
	mailbox: { readonly id: string; readonly address: string },
	alias: string,
	actorUserId: string,
): Promise<Given> {
	const taken = await addressInUse(db, alias);
	if (taken) return { given: false, why: "taken" };
	const was = await wasAnothers(db, alias, mailbox.address);
	const as = await capacityOf(db, mailbox.id, actorUserId);
	const now = new Date().toISOString();
	let inserted: D1Result | undefined;
	try {
		[inserted] = await db.batch([
			db
				.prepare(
					`insert into "mailbox_addresses" ("address", "mailbox_id", "own", "created_at", "created_by")
					 select ?1, ?2, 0, ?3, ?4
					 where (select count(*) from "mailbox_addresses" where "mailbox_id" = ?2 and "own" = 0) < ?5
					   and not exists (select 1 from "mailboxes" where "address" = ?1)`,
				)
				.bind(alias, mailbox.id, now, actorUserId, ALIAS_LIMITS.perMailbox),
			db
				.prepare(
					`insert into "audit" ("id", "at", "actor_user_id", "action", "target", "detail")
					 select ?1, ?2, ?3, 'mailbox.address_added', ?4, ?5
					 where exists (select 1 from "mailbox_addresses"
					               where "address" = ?6 and "mailbox_id" = ?7 and "created_at" = ?2)`,
				)
				.bind(
					crypto.randomUUID(),
					now,
					actorUserId,
					mailbox.address,
					addressDetail(alias, was, as),
					alias,
					mailbox.id,
				),
		]);
	} catch (error) {
		// Two gifts of one address raced; the primary key refused the second, and its batch whole.
		if (await addressInUse(db, alias)) return { given: false, why: "taken" };
		throw error;
	}
	if ((inserted?.meta.changes ?? 0) !== 1) {
		// A mailbox was made at the address meanwhile, or the mailbox has as many as it may.
		return { given: false, why: (await addressInUse(db, alias)) ? "taken" : "full" };
	}
	return { given: true, wasAnothers: was };
}

export type Taken = "taken" | "own" | "not_alias";

/**
 * Takes `alias` from the mailbox (decision 6), with its audit line, in one batch. Only the row
 * goes: what arrived through it stays where it is. The own address is never taken (decision 4).
 */
export async function takeAlias(
	db: D1Database,
	mailbox: { readonly id: string; readonly address: string },
	alias: string,
	actorUserId: string,
): Promise<Taken> {
	const row = await db
		.prepare(`select "own" from "mailbox_addresses" where "address" = ?1 and "mailbox_id" = ?2`)
		.bind(alias, mailbox.id)
		.first<{ own: number }>();
	if (row === null) return "not_alias";
	if (row.own === 1) return "own";
	const as = await capacityOf(db, mailbox.id, actorUserId);
	const now = new Date().toISOString();
	const [, removed] = await db.batch([
		db
			.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target", "detail")
				 select ?1, ?2, ?3, 'mailbox.address_removed', ?4, ?5
				 where exists (select 1 from "mailbox_addresses"
				               where "address" = ?6 and "mailbox_id" = ?7 and "own" = 0)`,
			)
			.bind(
				crypto.randomUUID(),
				now,
				actorUserId,
				mailbox.address,
				addressDetail(alias, false, as),
				alias,
				mailbox.id,
			),
		db
			.prepare(
				`delete from "mailbox_addresses" where "address" = ?1 and "mailbox_id" = ?2 and "own" = 0`,
			)
			.bind(alias, mailbox.id),
	]);
	return (removed?.meta.changes ?? 0) === 1 ? "taken" : "not_alias";
}

/**
 * The instance saw mail arrive for `address` today. Written at most once a day for an address,
 * so the index is not written for every message.
 */
export async function noteArrived(db: D1Database, address: string, now: number): Promise<void> {
	const day = dayOf(now);
	await db
		.prepare(
			`update "mailbox_addresses" set "arrived_on" = ?2
			 where "address" = ?1 and ("arrived_on" is null or "arrived_on" <> ?2)`,
		)
		.bind(address, day)
		.run();
}

/** A message left from `address` today: once a day, as above. */
export async function noteLeft(db: D1Database, address: string, now: number): Promise<void> {
	const day = dayOf(now);
	await db
		.prepare(
			`update "mailbox_addresses" set "left_on" = ?2
			 where "address" = ?1 and ("left_on" is null or "left_on" <> ?2)`,
		)
		.bind(address, day)
		.run();
}

/** The sending service refused a message from `address` today, with `code` (an `E_…` code). */
export async function noteRefused(
	db: D1Database,
	address: string,
	code: string,
	now: number,
): Promise<void> {
	await db
		.prepare(
			`update "mailbox_addresses" set "refused_on" = ?2, "refused_code" = ?3 where "address" = ?1`,
		)
		.bind(address, dayOf(now), code.slice(0, 80))
		.run();
}
