// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Owners and administrators must have a second step (ADR-0041).
 *
 * **What counts** is the authenticator app, `user.twoFactorEnabled`, the flag Better Auth reads
 * to ask a code after a password. A passkey does not count: it is a complete sign-in by itself,
 * but it does not close the password, which still signs the account in alone while the app is off
 * (decision 2). **Who must** is a person whose instance role is `owner` or `admin` (decision 1).
 *
 * A person who must and does not is **held**, unless a grace of theirs has not ended. A grace is
 * a row of `second_step_grace` (migrations/0013_second_step_grace.sql), written only by that
 * migration, for the owners and administrators of the day it ran, seven days long; nobody else
 * ever has one (decision 10). The row goes when the person turns the app on.
 *
 * - A held person reaches only the way to set the app up (decision 6): `GET /api/v1/me`,
 *   `GET /api/v1/config`, their own choices, and of Better Auth's endpoints those that sign in,
 *   sign out, show and end their own sessions and turn the app on. Everything else is 403
 *   `SECOND_STEP_REQUIRED`, asked by the guard before a mailbox is looked up, so nothing about a
 *   mailbox is told, and by the before-hook of Better Auth's endpoints.
 * - In the grace (decision 7), every route marked `fresh` or `sensitive` is refused the same way,
 *   and so are the Better Auth endpoints that would change how the person signs in, but turning
 *   the app on. Everything else works: the grace is for reading mail while the app is set up.
 * - A person who must have the app cannot turn it off (decision 9), also with fresh proof.
 * - Keys for programs and the assistant's connection of a held person are refused (decision 8):
 *   `packages/auth/keys.ts` and `mailboxDecision` in `packages/auth/middleware.ts`.
 *
 * The rule is one pure function of the role, the flag and the grace (`secondStepState`), and the
 * app is told its answer (`security.required` and `security.graceUntil` of `GET /api/v1/me`), so
 * it never decides who is held. This module imports nothing of Cloudflare's: the Better Auth
 * configuration (packages/auth/options.ts) loads it in Node too.
 */
import { COMMON_REFUSALS } from "@podbay/contract/refusals";
import { INSTANCE_ROLES, type InstanceRole } from "@podbay/contract/rights";

/** The code of every refusal of this rule. */
export const SECOND_STEP_REQUIRED_CODE = COMMON_REFUSALS.secondStep;

/** The answer of a route a held person may not reach, or one refused in the grace. */
export const SECOND_STEP_REQUIRED = {
	error: "Set up an authenticator app to continue.",
	code: SECOND_STEP_REQUIRED_CODE,
} as const;

/** How long the grace of the people who held the role when this was deployed is (question 3). */
export const GRACE_DAYS = 7;

/** The roles that must have the authenticator app (question 1). */
export const MUST_HAVE_APP: ReadonlySet<InstanceRole> = new Set(["owner", "admin"]);

/** The event of the log line of a refusal: one line a request, never an audit row (decision 15). */
export const SECOND_STEP_EVENT = "auth.second_step_required";

/** What the rule is decided on. */
export interface SecondStepFacts {
	readonly role: InstanceRole;
	/** `user.twoFactorEnabled`: the authenticator app is on. */
	readonly appOn: boolean;
	/** The end of the person's grace (ISO 8601), or null when they have none. */
	readonly graceUntil: string | null;
}

/**
 * - `free`: the rule does not apply (a member).
 * - `has`: it applies and the app is on.
 * - `grace`: it applies, the app is off, and the grace has not ended.
 * - `held`: it applies, the app is off, and there is no grace.
 */
export type SecondStepState = "free" | "has" | "grace" | "held";

/** The state of a person's second step at `now`. */
export function secondStepState(facts: SecondStepFacts, now: number = Date.now()): SecondStepState {
	if (!MUST_HAVE_APP.has(facts.role)) return "free";
	if (facts.appOn) return "has";
	const until = facts.graceUntil === null ? Number.NaN : Date.parse(facts.graceUntil);
	// A time that cannot be read is no grace.
	return Number.isFinite(until) && until > now ? "grace" : "held";
}

/** What `GET /api/v1/me` says of the rule: whether it applies, and the end of a running grace. */
export function secondStepAnswer(
	facts: SecondStepFacts,
	now: number = Date.now(),
): { readonly required: boolean; readonly graceUntil: string | null } {
	const state = secondStepState(facts, now);
	return {
		required: state !== "free",
		graceUntil: state === "grace" ? facts.graceUntil : null,
	};
}

/** The routes of Podbay's own a held person reaches, as `METHOD pattern` (decision 6). */
export const HELD_ROUTES: ReadonlySet<string> = new Set([
	"GET /api/v1/me",
	"GET /api/v1/config",
	"GET /api/v1/me/choices",
	"PUT /api/v1/me/choices",
]);

/**
 * The Better Auth endpoints a held person reaches (decision 6): signing in (the password, the
 * passkey, the second step), signing out, the session and their own sessions, and turning the
 * app on. Each is still held to fresh proof where it is (`FRESH_AUTH_PATHS`). Nothing here
 * changes how anyone signs in but turning the app on, so every state reaches them.
 */
export const HELD_AUTH_PATHS: ReadonlySet<string> = new Set([
	"/sign-in/email",
	"/passkey/generate-authenticate-options",
	"/passkey/verify-authentication",
	"/two-factor/verify-totp",
	"/two-factor/verify-backup-code",
	"/two-factor/enable",
	"/two-factor/get-totp-uri",
	"/get-session",
	"/sign-out",
	"/list-sessions",
	"/revoke-session",
]);

/**
 * The Better Auth endpoints refused in the grace (decision 7): they change how the person signs
 * in, and fresh proof for someone without the app is the password again.
 */
export const GRACE_REFUSED_AUTH_PATHS: ReadonlySet<string> = new Set([
	"/two-factor/disable",
	"/passkey/generate-register-options",
	"/passkey/verify-registration",
	"/change-password",
	"/change-email",
]);

/** Turning the app off: refused to everyone who must have it (decision 9). */
export const APP_OFF_PATH = "/two-factor/disable";

/** Whether a Podbay route is served to a person in `state`. */
export function routeServed(
	state: SecondStepState,
	method: string,
	pattern: string,
	entry: { readonly fresh?: true; readonly sensitive?: true },
): boolean {
	if (state === "free" || state === "has") return true;
	if (state === "held") return HELD_ROUTES.has(`${method} ${pattern}`);
	return entry.fresh !== true && entry.sensitive !== true;
}

/** Whether a Better Auth endpoint is served to a signed-in person in `state`. */
export function authEndpointServed(state: SecondStepState, path: string): boolean {
	if (HELD_AUTH_PATHS.has(path)) return true;
	if (state === "free") return true;
	if (state === "has") return path !== APP_OFF_PATH;
	if (state === "held") return false;
	return !GRACE_REFUSED_AUTH_PATHS.has(path);
}

/** The facts of a person admitted to the instance, in one query; null for anyone else. */
export async function secondStepFacts(
	db: D1Database,
	userId: string,
): Promise<SecondStepFacts | null> {
	const row = await db
		.prepare(
			`select r."role", coalesce(u."twoFactorEnabled", 0) as "app", g."until"
			 from "instance_roles" r
			 join "user" u on u."id" = r."user_id"
			 left join "second_step_grace" g on g."user_id" = r."user_id"
			 where r."user_id" = ?1`,
		)
		.bind(userId)
		.first<{ role: string; app: number; until: string | null }>();
	const role = INSTANCE_ROLES.find((known) => known === row?.role);
	if (row === null || role === undefined) return null;
	return { role, appOn: row.app === 1, graceUntil: row.until };
}

/** The state of a person now, or null when they are not admitted to the instance. */
export async function secondStepOf(
	db: D1Database,
	userId: string,
	now: number = Date.now(),
): Promise<SecondStepState | null> {
	const facts = await secondStepFacts(db, userId);
	return facts === null ? null : secondStepState(facts, now);
}

/** Ends a person's grace once their app is on. Nothing happens while it is off. */
export async function endGrace(db: D1Database, userId: string): Promise<void> {
	await db
		.prepare(
			`delete from "second_step_grace" where "user_id" = ?1
			 and exists (select 1 from "user" where "id" = ?1 and "twoFactorEnabled" = 1)`,
		)
		.bind(userId)
		.run();
}
