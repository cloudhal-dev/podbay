// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What a mailbox's owners are told about changes to its members that were made by someone who
 * was not one of its owners (issue #13): an owner or administrator of the instance, who reaches
 * the member routes without a membership and may give themselves one or replace the owners.
 *
 * Nothing new is recorded to tell them. The notice is read from the audit rows every member
 * change already writes, those made `as: manager` (`membershipDetail` in people.ts), and the rows
 * of an address given or taken, which say the same (`addressDetail` in mail's `lib/addresses.ts`,
 * ADR-0036), and no
 * route deletes or rewrites an audit row, so the person who made a change cannot take it back
 * out of the notice. What is stored is only how far each owner has read: one time for one owner
 * of one mailbox, moved forward by that owner's own session and by no one else's (the route
 * needs an owner's membership, and the row is keyed by the session's person). A change the
 * reader made themselves is not news to them and is not shown to them; it is still shown to
 * every other owner.
 */
import { changeViews, type MemberChangeView, type MembershipRow } from "./people";

/** How many changes the notice carries; the rest are on the members page. */
export const MANAGER_CHANGES_SHOWN = 20;

/** The end of the detail of a membership row made by someone who was not an owner. */
const AS_MANAGER = ", as: manager";

export interface ManagerChanges {
	/** The changes not seen yet, newest first, at most `MANAGER_CHANGES_SHOWN`. */
	readonly changes: readonly MemberChangeView[];
	/** How many changes are not seen yet, those shown included. */
	readonly total: number;
	/** The time of the newest change shown: what "seen" is marked up to. Null when none is. */
	readonly upTo: string | null;
}

/**
 * The time a mark of "seen" is stored as: the time the owner names, but never later than now,
 * so a mark cannot be set ahead to swallow changes that have not been made yet. Null for a value
 * that is not a time.
 */
export function seenMark(upTo: unknown, now: Date): string | null {
	if (typeof upTo !== "string" || upTo.length > 40) return null;
	const at = new Date(upTo);
	if (Number.isNaN(at.getTime())) return null;
	return (at.getTime() > now.getTime() ? now : at).toISOString();
}

/** True for the detail of a membership row made by someone who was not an owner of the mailbox. */
export function madeAsManager(detail: string | null): boolean {
	return detail?.endsWith(AS_MANAGER) ?? false;
}

// The rows of one mailbox (by its address, since it was made), made as a manager, by someone
// other than the reader, later than the reader's mark. Bound values only.
const FROM = `from "audit" a
	join "mailboxes" m on m."address" = a."target" and a."at" >= m."created_at"
	left join "manager_changes_seen" s on s."mailbox_id" = m."id" and s."user_id" = ?2`;
// An address given to the mailbox or taken from it is told as well (ADR-0036): it is a way to
// receive the mailbox's mail, and its row says `as: manager` in the same way.
const UNSEEN = `where m."id" = ?1
	and a."action" in ('membership.set', 'membership.removed', 'mailbox.address_added', 'mailbox.address_removed')
	and substr(a."detail", -${AS_MANAGER.length}) = ?3
	and (a."actor_user_id" is null or a."actor_user_id" <> ?2)
	and (s."seen_up_to" is null or a."at" > s."seen_up_to")`;

/** The changes made as a manager that this owner of the mailbox has not said they saw. */
export async function managerChanges(
	db: D1Database,
	mailboxId: string,
	userId: string,
): Promise<ManagerChanges> {
	const [rows, counted] = await db.batch([
		db
			.prepare(
				`select a."at", a."action", a."detail", b."email" as "by" ${FROM}
				 left join "user" b on b."id" = a."actor_user_id"
				 ${UNSEEN} order by a."at" desc limit ${MANAGER_CHANGES_SHOWN}`,
			)
			.bind(mailboxId, userId, AS_MANAGER),
		db.prepare(`select count(*) as "n" ${FROM} ${UNSEEN}`).bind(mailboxId, userId, AS_MANAGER),
	]);
	const found = ((rows?.results ?? []) as MembershipRow[]).filter((row) =>
		madeAsManager(row.detail),
	);
	const changes = await changeViews(db, found);
	const total = ((counted?.results ?? []) as { n: number }[])[0]?.n ?? 0;
	return { changes, total, upTo: changes[0]?.at ?? null };
}

/**
 * Marks the changes up to `upTo` seen, for this owner of this mailbox only. The mark only moves
 * forward: an older time leaves it where it is.
 */
export async function markManagerChangesSeen(
	db: D1Database,
	mailboxId: string,
	userId: string,
	upTo: string,
): Promise<void> {
	await db
		.prepare(
			`insert into "manager_changes_seen" ("mailbox_id", "user_id", "seen_up_to") values (?1, ?2, ?3)
			 on conflict ("mailbox_id", "user_id")
			 do update set "seen_up_to" = max("seen_up_to", excluded."seen_up_to")`,
		)
		.bind(mailboxId, userId, upTo)
		.run();
}
