// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { AuthNotConfigured, authFor } from "@podbay/auth/instance";
import type { ApiContext } from "@podbay/auth/middleware";
import { MIN_PASSWORD_LENGTH } from "@podbay/auth/options";
import { PersonNameSchema, renamePerson } from "@podbay/auth/person";
import { placeAnswer, placeState } from "@podbay/auth/place";
import { LIMITED } from "@podbay/auth/public-limits";
import { recoveryOf } from "@podbay/auth/reset";
import { secondStepAnswer, secondStepState } from "@podbay/auth/second-step";
import { sameSecret, secret } from "@podbay/auth/secrets";
import { claimFirstOwner, mailboxesOf, ownerExists } from "@podbay/auth/store";
import { parsePlace } from "@podbay/contract/place";
import { bodyWithin, MAILBOX_SCHEMA, noticeSender } from "@podbay/mail/worker";
import { errorFields, log } from "@podbay/platform/log";
/** Sign-in, the guarded first-owner call, health, and the signed-in person's own view. */
import { Hono } from "hono";
import { z } from "zod";
// The version is fixed when the Worker is built: the bundler takes this one field of the
// manifest into the code, and nothing is read at runtime.
import { version } from "../../../../package.json";
import { JsonTextSchema } from "../lib/json-text";
import type { Env } from "../types";

const OwnerBody = z.object({
	token: z.string().min(1).max(512),
	name: PersonNameSchema,
	email: z.string().trim().toLowerCase().email().max(254),
	password: z.string().min(MIN_PASSWORD_LENGTH).max(256),
});

/** `{ "name": "…" }` and nothing else. */
const NameBodySchema = JsonTextSchema.pipe(z.strictObject({ name: PersonNameSchema }));
/** The longest name there is, with every character written as an escape, and room around it. */
const MAX_NAME_BODY = 2048;

export const account = new Hono<ApiContext<Env>>();

/**
 * The last D1 migration applied to this instance, by its file name, or `null` before the first.
 * Wrangler records each one it applies as a row of `d1_migrations`, numbered in the order applied
 * (the default name of that table, which `wrangler.jsonc` does not change; ledger entry
 * `tooling.d1.migrations_table`). One constant query.
 */
async function lastD1Migration(db: D1Database): Promise<string | null> {
	try {
		const row = await db
			.prepare(`select "name" from "d1_migrations" order by "id" desc limit 1`)
			.first<{ name: string }>();
		return row?.name ?? null;
	} catch (error) {
		// Before the first migration the table is not there. Any other failure is one.
		if (error instanceof Error && error.message.includes("no such table")) return null;
		throw error;
	}
}

/**
 * Health, for the person who deployed or an installer acting for them (architecture, section 5):
 * that the Worker runs, the version it was built from, whether the first owner exists (the same
 * query as the setup status) and the schemas: the last D1 migration applied, and the last mailbox
 * migration this code carries, which no mailbox is woken to say. Nothing about people, mailboxes
 * or mail, and no count: the answer is the same however many there are.
 */
account.get("/api/health", async (c) => {
	const d1 = await lastD1Migration(c.env.DB);
	const setUp = d1 !== null && (await ownerExists(c.env.DB));
	return c.json({
		ok: true,
		version,
		setUp,
		schema: { d1, mailbox: MAILBOX_SCHEMA },
		// Where the instance was set up to keep its data, `mismatch` when the configuration now
		// names another place, `unset` before the first owner (ADR-0029, decision 9). Nothing is
		// written by asking.
		place: setUp ? placeAnswer(await placeState(c.env, { record: false })) : "unset",
	});
});

account.all("/api/auth/*", async (c) => {
	try {
		return await authFor(c.env, c.req.raw).handler(c.req.raw);
	} catch (error) {
		if (error instanceof AuthNotConfigured) {
			return c.json(
				{ error: "Sign-in is not configured on this instance", code: "SIGN_IN_OFF" },
				503,
			);
		}
		throw error;
	}
});

/** Whether the instance still waits for its first owner. Says nothing else. */
account.get("/api/setup/status", async (c) =>
	c.json({ needsSetup: !(await ownerExists(c.env.DB)) }),
);

/**
 * Create the first owner. A new instance is closed: this call needs the setup token the deployer
 * set as a secret, and it works once. The page that calls it never trusts the first visitor.
 */
account.post("/api/setup/owner", async (c) => {
	const expected = secret(c.env, "SETUP_TOKEN") ?? "";
	if (expected.length < 24) {
		return c.json(
			{ error: "Setup is not enabled: SETUP_TOKEN is not set", code: "SETUP_OFF" },
			503,
		);
	}
	const parsed = OwnerBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return c.json(
			{
				error: "Invalid request",
				code: "INVALID",
				fields: parsed.error.issues.map((i) => i.path[0]),
			},
			400,
		);
	}
	if (!(await sameSecret(parsed.data.token, expected))) {
		return c.json({ error: "Invalid setup token", code: "SETUP_TOKEN_WRONG" }, 403);
	}
	if (await ownerExists(c.env.DB)) {
		return c.json({ error: "This instance already has an owner", code: "HAS_OWNER" }, 409);
	}
	// The place is recorded with the first owner and never changed (ADR-0029, decision 2), so a
	// value Podbay does not offer is refused before anything is made.
	const place = parsePlace(c.env.DATA_PLACE);
	if (place === null) {
		return c.json(
			{ error: "DATA_PLACE must be none, eu, us or fedramp", code: "PLACE_INVALID" },
			503,
		);
	}

	let userId: string;
	try {
		const auth = authFor(c.env, c.req.raw);
		// A server-side call: the sign-up endpoint refuses requests that arrive over HTTP.
		const created = await auth.api.signUpEmail({
			body: { name: parsed.data.name, email: parsed.data.email, password: parsed.data.password },
		});
		userId = created.user.id;
	} catch (error) {
		if (error instanceof AuthNotConfigured) {
			return c.json(
				{ error: "Sign-in is not configured on this instance", code: "SIGN_IN_OFF" },
				503,
			);
		}
		log.error("setup.owner_failed", errorFields(error));
		return c.json(
			{ error: "The owner account could not be created", code: "ACCOUNT_NOT_MADE" },
			400,
		);
	}
	if (!(await claimFirstOwner(c.env.DB, userId, place))) {
		// Another setup call won the race. This account has no role, so it cannot sign in to anything.
		return c.json({ error: "This instance already has an owner", code: "HAS_OWNER" }, 409);
	}
	return c.json({ ok: true }, 201);
});

account.get("/api/v1/me", async (c) => {
	// Asked together: the app waits for this answer before it asks for the person's choices.
	const [mailboxes, security, sender, stored] = await Promise.all([
		mailboxesOf(c.env.DB, c.var.user.id),
		c.env.DB.prepare(
			`select (select "name" from "user" where "id" = ?1) as "name",
			        (select coalesce("twoFactorEnabled", 0) from "user" where "id" = ?1) as "app",
			        (select count(*) from "passkey" where "userId" = ?1) as "passkeys",
			        (select "until" from "second_step_grace" where "user_id" = ?1) as "graceUntil"`,
		)
			.bind(c.var.user.id)
			.first<{
				name: string | null;
				app: number;
				passkeys: number;
				graceUntil: string | null;
			}>(),
		noticeSender(c.env),
		recoveryOf(c.env.DB, c.var.user.id),
	]);
	const appOn = security?.app === 1;
	const facts = {
		role: c.var.instanceRole,
		appOn,
		graceUntil: security?.graceUntil ?? null,
	};
	// A held person (ADR-0041) is answered what the app needs to lead them to set the app up:
	// who they are and how they sign in, and nothing of their mailboxes or recovery address.
	const held = secondStepState(facts) === "held";
	const recovery =
		sender === null ? null : (stored ?? { address: null, proven: false, unreachable: false });
	return c.json({
		// The name from the table: the session's copy in the cookie keeps an old one for a minute.
		user: { ...c.var.user, name: security?.name ?? c.var.user.name },
		role: c.var.instanceRole,
		// How this person signs in, for their own security page. Nothing secret. Whether they must
		// have the authenticator app, and until when they are spared, is the Worker's answer
		// (ADR-0041, decision 14): the app never decides who is held.
		security: {
			authenticatorApp: appOn,
			passkeys: security?.passkeys ?? 0,
			...secondStepAnswer(facts),
		},
		// The person's own recovery address (ADR-0042, decision 6); null while the deployer has
		// not set the address the instance's own mail comes from, and then none is offered.
		recovery: recovery !== null && held ? { ...recovery, address: null } : recovery,
		mailboxes: held
			? []
			: mailboxes.map((m) => ({ id: m.id, address: m.address, name: m.displayName, role: m.role })),
	});
});

/**
 * The signed-in person's own name. The person is the session's and no other: nothing in the path,
 * the query or the body names one. It is what others on the instance see beside the address; mail
 * leaves under the mailbox's name, never under this one.
 */
account.put("/api/v1/me/name", async (c) => {
	const text = await bodyWithin(c.req.raw, MAX_NAME_BODY);
	const body = NameBodySchema.safeParse(text);
	if (text === null) return c.json({ error: "The request is too large.", code: "TOO_LARGE" }, 413);
	if (!body.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const { name } = body.data;
	const renamed = await renamePerson(c.env.DB, { userId: c.var.user.id, name, now: Date.now() });
	return renamed ? c.json({ name }) : c.json(LIMITED, 429);
});
