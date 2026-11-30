// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: the grace of ADR-0041 (decision 10, question 3), on the accounts database of the
 * release before it. The migration gives seven days to each owner and administrator without the
 * authenticator app on the day it runs, and to nobody else; nothing else ever writes a grace.
 * The days are not waited for: the row is aged.
 */
import { applyD1Migrations } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { GRACE_DAYS } from "../../packages/auth/second-step.ts";
import {
	Browser,
	createMailbox,
	enableApp,
	json,
	PASSWORD,
	seedMembership,
	seedUser,
	testEnv,
} from "./helpers.ts";

const DAY_MS = 86_400_000;
const MAILBOX = "team@example.com";
const ids: Record<string, string> = {};

const graceOf = async (userId: string) =>
	(
		await testEnv.DB.prepare(`select "until" from "second_step_grace" where "user_id" = ?1`)
			.bind(userId)
			.first<{ until: string }>()
	)?.until ?? null;

const setFlag = (userId: string, on: boolean) =>
	testEnv.DB.prepare(`update "user" set "twoFactorEnabled" = ?1 where "id" = ?2`)
		.bind(on ? 1 : 0, userId)
		.run();

beforeAll(async () => {
	// The accounts database as the release before this one left it.
	const before = testEnv.TEST_MIGRATIONS.filter((migration) => migration.name < "0013");
	await applyD1Migrations(testEnv.DB, before);
	ids.owner = await seedUser("owner@example.com", "owner");
	ids.admin = await seedUser("admin@example.com", "admin");
	ids.keeper = await seedUser("keeper@example.com", "admin");
	ids.member = await seedUser("member@example.com", "member");
	// An administrator whose app is on already.
	await setFlag(ids.keeper, true);
});

describe("the migration", () => {
	it("gives each owner and administrator without the app seven days, and nobody else a grace", async () => {
		const ran = Date.now();
		await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
		const rows = await testEnv.DB.prepare(
			`select "user_id" as "id", "until" from "second_step_grace" order by "user_id"`,
		).all<{ id: string; until: string }>();
		expect(rows.results.map((row) => row.id).sort()).toEqual([ids.owner, ids.admin].sort());
		for (const row of rows.results) {
			const until = Date.parse(row.until);
			expect(GRACE_DAYS).toBe(7);
			expect(until).toBeGreaterThanOrEqual(ran + GRACE_DAYS * DAY_MS - 60_000);
			expect(until).toBeLessThanOrEqual(Date.now() + GRACE_DAYS * DAY_MS + 60_000);
			// The form the Worker writes and compares.
			expect(row.until).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
		}
	});
});

describe("an owner in the grace", () => {
	const owner = new Browser();

	beforeAll(async () => {
		// Signed in as the account is: no code is asked, and the app is off.
		expect((await owner.signInAsIs("owner@example.com")).status).toBe(200);
		expect((await createMailbox(owner.cookie, MAILBOX)).status).toBe(201);
		await seedMembership(MAILBOX, ids.member ?? "", "sender");
	});

	it("is told until when, and reads mail and the people as before", async () => {
		const me = await json<{ security: { required: boolean; graceUntil: string | null } }>(
			await owner.fetch("/api/v1/me"),
		);
		expect(me.security).toMatchObject({ required: true, graceUntil: await graceOf(ids.owner) });
		expect((await owner.fetch("/api/v1/mailboxes")).status).toBe(200);
		expect(
			(await owner.fetch(`/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}/emails`)).status,
		).toBe(200);
		expect((await owner.fetch("/api/v1/users")).status).toBe(200);
	});

	it("is refused every sensitive change, with fresh proof, and nothing changes", async () => {
		const answers = [
			await owner.post("/api/v1/invitations", { email: "new@example.com", role: "member" }),
			await owner.post(`/api/v1/users/${ids.member}/recovery`),
			await owner.post("/api/v1/keys", { name: "k", access: "read", mailboxes: [MAILBOX] }),
			await owner.post(`/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}/members`, {
				email: "admin@example.com",
				role: "reader",
			}),
			// Marked `sensitive`: refused whatever the change.
			await owner.fetch(`/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`, {
				method: "PUT",
				body: JSON.stringify({}),
			}),
			// Better Auth's own: what would change how the owner signs in, but turning the app on.
			await owner.fetch("/api/auth/passkey/generate-register-options"),
			await owner.post("/api/auth/change-password", {
				currentPassword: PASSWORD,
				newPassword: "another long password",
			}),
			await owner.post("/api/auth/change-email", { newEmail: "moved@example.com" }),
			await owner.post("/api/auth/two-factor/disable", { password: PASSWORD }),
		];
		for (const answer of answers) {
			expect(answer.status, answer.url).toBe(403);
			const body = (await answer.json()) as { code: string };
			expect(body.code, answer.url).toBe("SECOND_STEP_REQUIRED");
		}
		const made = await testEnv.DB.prepare(
			`select (select count(*) from "invitations") + (select count(*) from "recoveries")
			      + (select count(*) from "api_keys") as "n"`,
		).first<{ n: number }>();
		expect(made?.n).toBe(0);
		// The password stays the old one.
		expect((await new Browser().signInAsIs("owner@example.com")).status).toBe(200);
	});

	it("is held once the grace has ended", async () => {
		await testEnv.DB.prepare(`update "second_step_grace" set "until" = ?1 where "user_id" = ?2`)
			.bind(new Date(Date.now() - 1000).toISOString(), ids.owner)
			.run();
		const refused = await owner.fetch("/api/v1/mailboxes");
		expect(refused.status).toBe(403);
		expect(await refused.json()).toEqual({
			error: "Set up an authenticator app to continue.",
			code: "SECOND_STEP_REQUIRED",
		});
		const me = await json<{ security: { required: boolean; graceUntil: string | null } }>(
			await owner.fetch("/api/v1/me"),
		);
		expect(me.security).toMatchObject({ required: true, graceUntil: null });
	});

	it("loses the grace when the app is turned on, and is served", async () => {
		const admin = new Browser();
		expect((await admin.signInAsIs("admin@example.com")).status).toBe(200);
		expect(await graceOf(ids.admin ?? "")).not.toBeNull();
		await enableApp(admin);
		expect(await graceOf(ids.admin ?? "")).toBeNull();
		expect((await admin.fetch("/api/v1/users")).status).toBe(200);
		const me = await json<{ security: { graceUntil: string | null } }>(
			await admin.fetch("/api/v1/me"),
		);
		expect(me.security.graceUntil).toBeNull();
	});
});
