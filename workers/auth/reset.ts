// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A recovery address outside Podbay, and links mailed there to choose a new password (ADR-0042,
 * issue #9). The rules here are pure; the store is one D1 statement or one batch for each step.
 *
 * - **The address** (decisions 6 to 8): one for an account, optional, set by the person alone
 *   (with fresh proof), never under one of the instance's domains (`DOMAINS`), and doing nothing
 *   until a code of eight digits mailed to it is typed in the app: fifteen minutes, five tries,
 *   only an HMAC of the code kept under the instance secret. A new code ends the one before.
 * - **The reset** (decisions 9 to 11): asked with the sign-in address, answered the same way
 *   whatever is asked, before anything is looked up; what follows runs after the answer. A link is
 *   256 random bits, only its digest kept, thirty minutes, once, a newer one ending the older.
 *   Using it is decided by one statement that takes the link only while it is usable; the request
 *   whose statement changed it then sets the password and ends every session of the person. The
 *   second step, the passkeys, the keys and a recovery link that waits stay.
 * - **The caps** (question 5): at most three mails of each kind for an account in a day and ten
 *   of each kind for the instance in an hour, counted from these rows by the statement that
 *   writes the new one; each mail also takes a place in the instance's own count when it leaves
 *   (`leaveNotice`).
 * - **What is recorded**: the audit rows of decision 16, by the person's id, never an address.
 */
import { z } from "zod";
import { newInvitationToken, tokenHash } from "./people";

/** How many digits the code that proves an address has. */
export const PROOF_DIGITS = 8;
/** How long a code works. */
export const PROOF_MINUTES = 15;
/** How many codes may be typed for one mailed; the last wrong one ends it. */
export const PROOF_TRIES = 5;
/** How long a link to choose a new password works. */
export const RESET_MINUTES = 30;
/** The caps of question 5, for each kind of mail apart. */
export const NOTICE_CAPS = { perAccountDay: 3, perInstanceHour: 10 } as const;

/** What the HMAC of a code signs first: this use, and no other use of the instance secret. */
export const PROOF_LABEL = "podbay/recovery-address-proof/v1";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** An address an address field takes: the schema of the sign-in address. */
export const AddressSchema = z.string().trim().toLowerCase().email().max(254);

/** The domains of the instance, from `DOMAINS`, in lower case. */
export function instanceDomains(domains: string | undefined): string[] {
	return (domains ?? "")
		.split(",")
		.map((domain) => domain.trim().toLowerCase())
		.filter(Boolean);
}

const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1).toLowerCase();

/**
 * Whether an address is inside Podbay: its domain is one the instance receives mail for. Only
 * the domain is asked, so the answer says nothing about which mailboxes exist.
 */
export function isInside(address: string, domains: readonly string[]): boolean {
	return domains.includes(domainOf(address));
}

/** A code of eight digits, each of the hundred million as likely as any other. */
export function newProofCode(): string {
	const limit = 4_200_000_000; // the largest multiple of 10^8 below 2^32
	const word = new Uint32Array(1);
	for (;;) {
		crypto.getRandomValues(word);
		const value = word[0] ?? limit;
		if (value < limit) return String(value % 100_000_000).padStart(PROOF_DIGITS, "0");
	}
}

/** The digits of a code as a person types them: spaces and dashes taken out. */
export function typedCode(text: string): string | null {
	const code = text.replace(/[\s-]/g, "");
	return new RegExp(`^\\d{${PROOF_DIGITS}}$`).test(code) ? code : null;
}

/** The HMAC of a code for a person under the instance secret, in hex. */
export async function proofHash(secret: string, userId: string, code: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = await crypto.subtle.sign(
		"HMAC",
		key,
		new TextEncoder().encode(`${PROOF_LABEL}\n${userId}\n${code}`),
	);
	return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Two digests compared in a time that does not depend on where they differ. */
function sameDigest(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let difference = 0;
	for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return difference === 0;
}

/** A new token of a link: 256 random bits. It leaves the Worker once, in the mail. */
export const newResetToken = newInvitationToken;
export { tokenHash };

// ── the address ───────────────────────────────────────────────────────────────────────────────

export interface RecoveryView {
	readonly address: string;
	readonly proven: boolean;
	/** The service refused a mail to it for a reason of the recipient (decision 15). */
	readonly unreachable: boolean;
}

/** The person's own recovery address, or null. Read by their session only. */
export async function recoveryOf(db: D1Database, userId: string): Promise<RecoveryView | null> {
	const row = await db
		.prepare(
			`select "address", "proven_at", "unreachable_at" from "recovery_addresses" where "user_id" = ?1`,
		)
		.bind(userId)
		.first<{ address: string; proven_at: string | null; unreachable_at: string | null }>();
	if (row === null) return null;
	return {
		address: row.address,
		proven: row.proven_at !== null,
		unreachable: row.unreachable_at !== null,
	};
}

/**
 * Gives a person a recovery address, unproved, and a new code for it, which ends the one before.
 * One batch: the code's row, with the address it is mailed to, is written only while the caps
 * allow one more proving mail, and only with it the address, the end of every link that waits
 * (it was mailed to an address that is no longer proved) and the audit row. Returns false,
 * changing nothing, when a cap is reached.
 */
export async function setRecoveryAddress(
	db: D1Database,
	input: {
		readonly userId: string;
		readonly address: string;
		readonly codeHash: string;
		readonly now: number;
	},
): Promise<boolean> {
	const id = `rp_${crypto.randomUUID()}`;
	const at = new Date(input.now).toISOString();
	const made = `exists (select 1 from "recovery_proofs" where "id" = ?1)`;
	const [, inserted] = await db.batch([
		// What no count reads any more: a code older than a day has long ended.
		db
			.prepare(`delete from "recovery_proofs" where "created_at" < ?1`)
			.bind(new Date(input.now - DAY_MS).toISOString()),
		db
			.prepare(
				`insert into "recovery_proofs" ("id", "user_id", "address", "code_hash", "expires_at", "tries", "created_at")
				 select ?1, ?2, ?10, ?3, ?4, 0, ?5
				 where (select count(*) from "recovery_proofs" where "user_id" = ?2 and "created_at" > ?6) < ?7
				   and (select count(*) from "recovery_proofs" where "created_at" > ?8) < ?9`,
			)
			.bind(
				id,
				input.userId,
				input.codeHash,
				new Date(input.now + PROOF_MINUTES * 60_000).toISOString(),
				at,
				new Date(input.now - DAY_MS).toISOString(),
				NOTICE_CAPS.perAccountDay,
				new Date(input.now - HOUR_MS).toISOString(),
				NOTICE_CAPS.perInstanceHour,
				input.address,
			),
		db
			.prepare(
				`update "recovery_proofs" set "tries" = ?3 where "user_id" = ?2 and "id" <> ?1 and ${made}`,
			)
			.bind(id, input.userId, PROOF_TRIES),
		db
			.prepare(
				`update "resets" set "revoked_at" = ?3
				 where "user_id" = ?2 and "used_at" is null and "revoked_at" is null and ${made}`,
			)
			.bind(id, input.userId, at),
		db
			.prepare(
				`insert into "recovery_addresses" ("user_id", "address", "proven_at", "unreachable_at")
				 select ?2, ?3, null, null where ${made}
				 on conflict ("user_id") do update set
				   "address" = excluded."address", "proven_at" = null, "unreachable_at" = null`,
			)
			.bind(id, input.userId, input.address),
		db
			.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target")
				 select ?3, ?4, ?2, 'recovery_address.set', ?2 where ${made}`,
			)
			.bind(id, input.userId, crypto.randomUUID(), at),
	]);
	return (inserted?.meta.changes ?? 0) === 1;
}

/**
 * Takes a code typed for the person's address. Every try counts, the right one too; the fifth
 * wrong one ends the code. Returns `proven`, or `wrong` for every other case alike: no address, no
 * code, a code ended, run out or replaced, or a wrong one.
 */
export async function proveRecoveryAddress(
	db: D1Database,
	input: { readonly userId: string; readonly codeHash: string; readonly now: number },
): Promise<"proven" | "wrong"> {
	const at = new Date(input.now).toISOString();
	const latest = await db
		.prepare(
			`select p."id", p."address", p."code_hash" from "recovery_proofs" p
			 join "recovery_addresses" a on a."user_id" = p."user_id"
			 where p."user_id" = ?1 order by p."created_at" desc limit 1`,
		)
		.bind(input.userId)
		.first<{ id: string; address: string; code_hash: string }>();
	if (latest === null) return "wrong";
	// The try is counted before the code is compared, in one statement, so tries at once cannot
	// pass the limit together.
	const counted = await db
		.prepare(
			`update "recovery_proofs" set "tries" = "tries" + 1
			 where "id" = ?1 and "tries" < ?2 and "expires_at" > ?3`,
		)
		.bind(latest.id, PROOF_TRIES, at)
		.run();
	if ((counted.meta.changes ?? 0) !== 1) return "wrong";
	if (!sameDigest(latest.code_hash, input.codeHash)) return "wrong";
	// The code proves the address it was mailed to, and no other the person has given since.
	const [proven] = await db.batch([
		db
			.prepare(
				`update "recovery_addresses" set "proven_at" = ?2, "unreachable_at" = null
				 where "user_id" = ?1 and "address" = ?3`,
			)
			.bind(input.userId, at, latest.address),
		db
			.prepare(`update "recovery_proofs" set "tries" = ?2 where "user_id" = ?1`)
			.bind(input.userId, PROOF_TRIES),
		db
			.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target")
				 values (?1, ?2, ?3, 'recovery_address.proven', ?3)`,
			)
			.bind(crypto.randomUUID(), at, input.userId),
	]);
	return (proven?.meta.changes ?? 0) === 1 ? "proven" : "wrong";
}

/**
 * Removes the person's recovery address, ends its codes and every link that waits. Returns
 * whether there was one.
 */
export async function removeRecoveryAddress(
	db: D1Database,
	userId: string,
	now: number,
): Promise<boolean> {
	const at = new Date(now).toISOString();
	const [removed] = await db.batch([
		db.prepare(`delete from "recovery_addresses" where "user_id" = ?1`).bind(userId),
		// The rows stay as a count of the day's mails; none can prove anything any more.
		db
			.prepare(`update "recovery_proofs" set "tries" = ?2 where "user_id" = ?1`)
			.bind(userId, PROOF_TRIES),
		db
			.prepare(
				`update "resets" set "revoked_at" = ?2
				 where "user_id" = ?1 and "used_at" is null and "revoked_at" is null`,
			)
			.bind(userId, at),
	]);
	if ((removed?.meta.changes ?? 0) !== 1) return false;
	await db
		.prepare(
			`insert into "audit" ("id", "at", "actor_user_id", "action", "target")
			 values (?1, ?2, ?3, 'recovery_address.removed', ?3)`,
		)
		.bind(crypto.randomUUID(), at, userId)
		.run();
	return true;
}

/** Marks an address unreachable, if it is still the person's (decision 15). */
export async function markUnreachable(
	db: D1Database,
	userId: string,
	address: string,
	now: number,
): Promise<void> {
	await db
		.prepare(
			`update "recovery_addresses" set "unreachable_at" = ?3 where "user_id" = ?1 and "address" = ?2`,
		)
		.bind(userId, address, new Date(now).toISOString())
		.run();
}

/**
 * The service's codes about the recipient (decision 15): a mail refused with one of them marks
 * the address unreachable. Every other refusal is about the instance or the moment.
 */
export const RECIPIENT_CODES: ReadonlySet<string> = new Set([
	"E_RECIPIENT_PLAN_RESTRICTED",
	"E_RECIPIENT_SUPPRESSED",
	"E_RECIPIENT_NOT_ALLOWED",
]);

// ── the reset ─────────────────────────────────────────────────────────────────────────────────

/**
 * Whom a reset asked with `email` goes to: an account admitted to the instance with that sign-in
 * address and a proved recovery address that was not found unreachable. Null for every other.
 */
export async function resetTarget(
	db: D1Database,
	email: string,
): Promise<{ readonly userId: string; readonly address: string } | null> {
	const row = await db
		.prepare(
			`select u."id", a."address" from "user" u
			 join "instance_roles" r on r."user_id" = u."id"
			 join "recovery_addresses" a on a."user_id" = u."id"
			 where u."email" = ?1 and a."proven_at" is not null and a."unreachable_at" is null`,
		)
		.bind(email)
		.first<{ id: string; address: string }>();
	return row === null ? null : { userId: row.id, address: row.address };
}

/**
 * Makes a reset for a person, ending the ones before it, or null when a cap is reached. The row
 * is written only while the account has had fewer than three resets in a day and the instance
 * fewer than ten in an hour; it is what counts the next. Only the digest of the token is kept.
 */
export async function makeReset(
	db: D1Database,
	input: {
		readonly userId: string;
		/** The proved recovery address the link is mailed to. */
		readonly address: string;
		readonly tokenHash: string;
		readonly now: number;
	},
): Promise<{ readonly id: string; readonly expiresAt: Date } | null> {
	const id = `rst_${crypto.randomUUID()}`;
	const at = new Date(input.now).toISOString();
	const expiresAt = new Date(input.now + RESET_MINUTES * 60_000);
	const [, inserted] = await db.batch([
		db
			.prepare(`delete from "resets" where "created_at" < ?1`)
			.bind(new Date(input.now - DAY_MS).toISOString()),
		db
			.prepare(
				`insert into "resets" ("id", "user_id", "address", "token_hash", "created_at", "expires_at")
				 select ?1, ?2, ?10, ?3, ?4, ?5
				 where (select count(*) from "resets" where "user_id" = ?2 and "created_at" > ?6) < ?7
				   and (select count(*) from "resets" where "created_at" > ?8) < ?9`,
			)
			.bind(
				id,
				input.userId,
				input.tokenHash,
				at,
				expiresAt.toISOString(),
				new Date(input.now - DAY_MS).toISOString(),
				NOTICE_CAPS.perAccountDay,
				new Date(input.now - HOUR_MS).toISOString(),
				NOTICE_CAPS.perInstanceHour,
				input.address,
			),
		db
			.prepare(
				`update "resets" set "revoked_at" = ?3
				 where "user_id" = ?2 and "id" <> ?1 and "used_at" is null and "revoked_at" is null
				   and exists (select 1 from "resets" where "id" = ?1)`,
			)
			.bind(id, input.userId, at),
	]);
	return (inserted?.meta.changes ?? 0) === 1 ? { id, expiresAt } : null;
}

/** The reset's mail left: recorded, by the person's id. */
export async function resetMailed(db: D1Database, userId: string, now: number): Promise<void> {
	await db
		.prepare(
			`insert into "audit" ("id", "at", "actor_user_id", "action", "target")
			 values (?1, ?2, null, 'reset.sent', ?3)`,
		)
		.bind(crypto.randomUUID(), new Date(now).toISOString(), userId)
		.run();
}

/** The reset's mail did not leave: its link can never be used. It still counts in the caps. */
export async function resetNotMailed(db: D1Database, id: string, now: number): Promise<void> {
	await db
		.prepare(`update "resets" set "revoked_at" = ?2 where "id" = ?1 and "revoked_at" is null`)
		.bind(id, new Date(now).toISOString())
		.run();
}

/**
 * A link works only while the address it was mailed to is still the person's proved recovery
 * address: changing or removing it, or a recovery link, ends it too.
 */
const STILL_PROVED = `exists (select 1 from "recovery_addresses" a
				 where a."user_id" = s."user_id" and a."address" = s."address" and a."proven_at" is not null)`;

/** The usable reset a token belongs to, or null. Says nothing about why there is none. */
export async function pendingReset(
	db: D1Database,
	token: string,
	now: number,
): Promise<{ readonly id: string; readonly userId: string } | null> {
	const row = await db
		.prepare(
			`select s."id", s."user_id" from "resets" s
			 join "instance_roles" r on r."user_id" = s."user_id"
			 where s."token_hash" = ?1 and s."used_at" is null and s."revoked_at" is null and s."expires_at" > ?2
			   and ${STILL_PROVED}`,
		)
		.bind(await tokenHash(token), new Date(now).toISOString())
		.first<{ id: string; user_id: string }>();
	return row === null ? null : { id: row.id, userId: row.user_id };
}

/**
 * Uses a reset. It is taken by one statement that changes it only while it is usable and the
 * address it was mailed to is still the person's proved one, and whether
 * that statement changed a row decides: of two requests at once, in whatever isolate, one takes it
 * and the other is told it is gone, whatever the clock says. Only the request that took it then
 * sets the password, ends every session of the person and writes an audit row, in one batch; the
 * second step, the passkeys, the keys and any recovery link stay (question 2). Returns whether
 * this call used it.
 */
export async function redeemReset(
	db: D1Database,
	input: {
		readonly id: string;
		readonly userId: string;
		readonly passwordHash: string;
		readonly now: number;
	},
): Promise<boolean> {
	const at = new Date(input.now).toISOString();
	const taken = await db
		.prepare(
			`update "resets" as s set "used_at" = ?2
			 where s."id" = ?1 and s."used_at" is null and s."revoked_at" is null and s."expires_at" > ?2
			   and ${STILL_PROVED}`,
		)
		.bind(input.id, at)
		.run();
	if ((taken.meta.changes ?? 0) !== 1) return false;
	const [password] = await db.batch([
		db
			.prepare(
				`update "account" set "password" = ?3, "updatedAt" = ?2
				 where "userId" = ?1 and "providerId" = 'credential'`,
			)
			.bind(input.userId, at, input.passwordHash),
		db.prepare(`delete from "session" where "userId" = ?1`).bind(input.userId),
		db
			.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target")
				 values (?3, ?2, ?1, 'reset.used', ?1)`,
			)
			.bind(input.userId, at, crypto.randomUUID()),
	]);
	return (password?.meta.changes ?? 0) === 1;
}
