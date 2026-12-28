// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: owners and administrators must have the authenticator app (ADR-0041, issue #15).
 *
 * - an owner without it, and without a grace, reaches only the way to set it up: every other
 *   route, Podbay's and Better Auth's, answers one refusal, whatever it names;
 * - the first owner of a new instance and a recovered administrator are held at once;
 * - a passkey does not count, because the password still signs the account in alone;
 * - nobody who must have the app turns it off, also with fresh proof; a member can;
 * - a member is never held;
 * - a refusal is logged once with the person's id and the route, and written to no audit row;
 * - the operator's recovery call still works for an owner without the app.
 *
 * The grace is in second-step-grace.test.ts; keys and the assistant in
 * test/workerd-agent/second-step.test.ts.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { REFUSED_AUTH_PATHS } from "../../packages/auth/fresh.ts";
import { authFor } from "../../packages/auth/instance.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import {
	HELD_AUTH_PATHS,
	HELD_ROUTES,
	SECOND_STEP_EVENT,
	SECOND_STEP_REQUIRED,
} from "../../packages/auth/second-step.ts";
import {
	AUTH,
	Browser,
	createMailbox,
	enableApp,
	json,
	migrate,
	nextCode,
	ORIGIN,
	PASSWORD,
	passkeySignIn,
	registerPasskey,
	request,
	seedMembership,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";

const MAILBOX = "team@example.com";
const NEW_PASSWORD = "a brand new password for the account";
const ids: Record<string, string> = {};
/** The first owner, who sets up the app in the first test and manages the instance after. */
const first = new Browser();

function concrete(path: string, mailbox = MAILBOX): string {
	return path
		.replace(":mailboxId", encodeURIComponent(mailbox))
		.replace(":emailId", "e-1")
		.replace(":attachmentId", "a-1")
		.replace(":threadId", "t-1")
		.replace(":userId", ids.member ?? "user-1")
		.replace(":templateId", "t-1")
		.replace(":keyId", "k-1")
		.replace(":invitationId", "i-1")
		.replace(":draftId", "d-1")
		.replace(":deedId", "d-1")
		.replace(":labelId", "l-1")
		.replace(":knownId", "k-1")
		.replace(":folderId", "trash")
		.replace(":id", "x-1");
}

function tried(entry: { method: string; upgrade?: true }): RequestInit {
	if (entry.upgrade) return { method: entry.method, headers: { upgrade: "websocket" } };
	return { method: entry.method, ...(entry.method === "GET" ? {} : { body: "{}" }) };
}

const count = async (sql: string, ...values: unknown[]) =>
	(
		await testEnv.DB.prepare(sql)
			.bind(...values)
			.first<{ n: number }>()
	)?.n ?? 0;

const setRole = (userId: string, role: string) =>
	testEnv.DB.prepare(`update "instance_roles" set "role" = ?1 where "user_id" = ?2`)
		.bind(role, userId)
		.run();

const appFlag = async (userId: string) =>
	count(`select coalesce("twoFactorEnabled", 0) as "n" from "user" where "id" = ?1`, userId);

/** Log lines written while `run` runs. */
async function linesDuring(run: () => Promise<void>): Promise<string[]> {
	const lines: string[] = [];
	const keep = (line: unknown) => {
		lines.push(String(line));
	};
	const spies = [
		vi.spyOn(console, "log").mockImplementation(keep),
		vi.spyOn(console, "warn").mockImplementation(keep),
		vi.spyOn(console, "error").mockImplementation(keep),
	];
	try {
		await run();
	} finally {
		for (const spy of spies) spy.mockRestore();
	}
	return lines;
}

/** A new owner signed in as the account is: no app, no grace. */
async function heldOwner(email: string): Promise<Browser> {
	ids[email] = await seedUser(email, "owner");
	const browser = new Browser();
	const signedIn = await browser.signInAsIs(email);
	expect(signedIn.status).toBe(200);
	// No code was asked: the password alone made a session.
	expect(await signedIn.json()).not.toHaveProperty("twoFactorRedirect", true);
	return browser;
}

beforeAll(async () => {
	await migrate();
	ids.member = await seedUser("member@example.com", "member");
});

describe("the first owner of a new instance", () => {
	it("reaches only the way to set up the app until it is on, and is then served", async () => {
		expect((await setupOwner()).status).toBe(201);
		expect((await first.signInAsIs("owner@example.com")).status).toBe(200);
		const me = await json<{ security: Record<string, unknown> }>(await first.fetch("/api/v1/me"));
		expect(me.security).toEqual({
			authenticatorApp: false,
			passkeys: 0,
			required: true,
			graceUntil: null,
		});
		expect((await first.fetch("/api/v1/config")).status).toBe(200);
		expect((await first.fetch("/api/v1/me/choices")).status).toBe(200);
		// Nothing can be made before the app is on: no mailbox, no invitation.
		const mailbox = await createMailbox(first.cookie, MAILBOX);
		expect(mailbox.status).toBe(403);
		expect(await mailbox.json()).toEqual(SECOND_STEP_REQUIRED);
		expect(await count(`select count(*) as "n" from "mailboxes"`)).toBe(0);
		expect(await count(`select count(*) as "n" from "second_step_grace"`)).toBe(0);

		await enableApp(first);
		expect((await createMailbox(first.cookie, MAILBOX)).status).toBe(201);
		const after = await json<{ security: Record<string, unknown> }>(
			await first.fetch("/api/v1/me"),
		);
		expect(after.security).toMatchObject({ authenticatorApp: true, required: true });
	});
});

describe("an owner without the app", () => {
	let held: Browser;

	beforeAll(async () => {
		held = await heldOwner("held@example.com");
		await seedMembership(MAILBOX, ids["held@example.com"] ?? "", "owner");
	});

	it("gets one answer on every route but the few that set the app up, whatever the route names", async () => {
		const refused = JSON.stringify(SECOND_STEP_REQUIRED);
		const seen: string[] = [];
		for (const entry of ROUTE_TABLE) {
			if (entry.right === "public" || HELD_ROUTES.has(`${entry.method} ${entry.path}`)) continue;
			// A mailbox the owner is a member of, and one that does not exist: the same answer.
			const mailboxes = entry.path.includes(":mailboxId") ? [MAILBOX, "ghost@example.com"] : [""];
			for (const mailbox of mailboxes) {
				const path = concrete(entry.path, mailbox || MAILBOX);
				const res = await held.fetch(path, tried(entry));
				expect(res.status, `${entry.method} ${path}`).toBe(403);
				expect(await res.text(), `${entry.method} ${path}`).toBe(refused);
				seen.push(`${entry.method} ${entry.path}`);
			}
		}
		// The routes the record names are among them.
		for (const named of [
			"GET /api/v1/mailboxes/:mailboxId/emails",
			"GET /api/v1/users",
			"POST /api/v1/users/:userId/recovery",
			"POST /api/v1/invitations",
			"GET /api/v1/keys",
			"POST /api/v1/keys",
		]) {
			expect(seen, named).toContain(named);
		}
		// Nothing was made.
		expect(
			await count(
				`select (select count(*) from "invitations") + (select count(*) from "recoveries")
				      + (select count(*) from "api_keys") as "n"`,
			),
		).toBe(0);
	});

	it("is told who they are and how they sign in, and nothing of the mailboxes they are in", async () => {
		const me = await json<{ mailboxes: unknown[]; security: Record<string, unknown> }>(
			await held.fetch("/api/v1/me"),
		);
		expect(me.mailboxes).toEqual([]);
		expect(me.security).toMatchObject({
			authenticatorApp: false,
			required: true,
			graceUntil: null,
		});
		expect(JSON.stringify(me)).not.toContain(MAILBOX);
	});

	it("reaches the four routes that set the app up", async () => {
		for (const route of HELD_ROUTES) {
			const [method = "GET", path = ""] = route.split(" ");
			const res = await held.fetch(path, {
				method,
				...(method === "PUT" ? { body: JSON.stringify({ choices: {} }) } : {}),
			});
			expect(res.status, route).not.toBe(403);
			expect(res.status, route).toBeLessThan(500);
		}
	});

	it("gets the same refusal from every Better Auth endpoint outside the list", async () => {
		const endpoints = Object.values(
			authFor(testEnv, new Request(`${ORIGIN}/`)).api as Record<
				string,
				{
					path?: string;
					options?: { method?: string | string[]; metadata?: { SERVER_ONLY?: boolean } };
				}
			>,
		);
		const bodies = new Set<string>();
		const asked: string[] = [];
		for (const endpoint of endpoints) {
			const path = endpoint.path;
			if (path === undefined || HELD_AUTH_PATHS.has(path) || REFUSED_AUTH_PATHS.has(path)) continue;
			// Refused to everyone over HTTP, before anything else; and one the router does not serve.
			if (path.startsWith("/sign-up") || endpoint.options?.metadata?.SERVER_ONLY) continue;
			const methods = endpoint.options?.method;
			const method = (Array.isArray(methods) ? methods[0] : methods) ?? "GET";
			const res = await held.fetch(`${AUTH}${path.replace(/:\w+/g, "x")}`, {
				method,
				...(method === "GET" ? {} : { body: "{}" }),
			});
			expect(res.status, path).toBe(403);
			const body = (await res.json()) as { code?: string };
			expect(body.code, path).toBe("SECOND_STEP_REQUIRED");
			bodies.add(JSON.stringify(body));
			asked.push(path);
		}
		expect(bodies.size).toBe(1);
		expect(asked).toContain("/passkey/list-user-passkeys");
		// Refused to everyone since a name has a route of its own (`person-name.test.ts`).
		expect(asked).not.toContain("/update-user");
		expect(asked).toContain("/passkey/update-passkey");
		expect(asked).toContain("/two-factor/generate-backup-codes");
		// And the endpoints of the list still answer: the session and the person's own sessions.
		expect((await held.fetch(`${AUTH}/get-session`)).status).toBe(200);
		expect((await held.fetch(`${AUTH}/list-sessions`)).status).toBe(200);
	});

	it("is logged once a refusal, with the person's id and the route, and written to no audit row", async () => {
		const before = await count(`select count(*) as "n" from "audit"`);
		const lines = await linesDuring(async () => {
			expect((await held.fetch("/api/v1/users")).status).toBe(403);
		});
		const refusals = lines.filter((line) => line.includes(SECOND_STEP_EVENT));
		expect(refusals).toHaveLength(1);
		expect(JSON.parse(refusals[0] ?? "{}")).toMatchObject({
			user: ids["held@example.com"],
			route: "/api/v1/users",
		});
		expect(refusals[0]).not.toContain("@");
		expect(await count(`select count(*) as "n" from "audit"`)).toBe(before);
	});

	it("turns the app on and is then served", async () => {
		await enableApp(held);
		expect((await held.fetch("/api/v1/users")).status).toBe(200);
		expect(
			(await held.fetch(`/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}/emails`)).status,
		).toBe(200);
	});
});

describe("what counts", () => {
	it("a passkey does not: an owner with a passkey and no app is held, also after a passkey sign-in", async () => {
		// The passkey is registered while the person is a member, then the person is made an owner.
		const id = await seedUser("keyed@example.com", "member");
		const browser = new Browser();
		expect((await browser.signInAsIs("keyed@example.com")).status).toBe(200);
		const passkey = await registerPasskey(browser);
		await setRole(id, "owner");

		// The password alone still signs the account in.
		const withPassword = new Browser();
		const signedIn = await withPassword.signInAsIs("keyed@example.com");
		expect(signedIn.status).toBe(200);
		expect(await signedIn.json()).not.toHaveProperty("twoFactorRedirect", true);
		expect((await withPassword.fetch("/api/v1/mailboxes")).status).toBe(403);

		const withPasskey = new Browser();
		expect((await passkeySignIn(withPasskey, passkey)).status).toBe(200);
		const refused = await withPasskey.fetch("/api/v1/mailboxes");
		expect(refused.status).toBe(403);
		expect(await refused.json()).toEqual(SECOND_STEP_REQUIRED);
	});

	it("a member is never held: without an app or a passkey, everything a member may do is open", async () => {
		const browser = new Browser();
		expect((await browser.signInAsIs("member@example.com")).status).toBe(200);
		const me = await json<{ security: Record<string, unknown> }>(await browser.fetch("/api/v1/me"));
		expect(me.security).toMatchObject({
			authenticatorApp: false,
			required: false,
			graceUntil: null,
		});
		expect((await browser.fetch("/api/v1/mailboxes")).status).toBe(200);
		expect((await browser.fetch("/api/v1/keys")).status).toBe(200);
		const key = await browser.post("/api/v1/keys", { name: "mine", access: "read", mailboxes: [] });
		expect(key.status).not.toBe(403);
	});
});

describe("the app stays on", () => {
	it("for an owner or administrator, also with fresh proof; a member, and one lowered to member, may turn it off", async () => {
		const id = await seedUser("keeper@example.com", "member");
		const browser = new Browser();
		expect((await browser.signInAsIs("keeper@example.com")).status).toBe(200);
		await enableApp(browser);
		for (const role of ["admin", "owner"]) {
			await setRole(id, role);
			// The session is a few seconds old: fresh proof.
			const off = await browser.post(`${AUTH}/two-factor/disable`, { password: PASSWORD });
			expect(off.status, role).toBe(403);
			expect(((await off.json()) as { code: string }).code, role).toBe("SECOND_STEP_REQUIRED");
			expect(await appFlag(id), role).toBe(1);
		}
		await setRole(id, "member");
		const off = await browser.post(`${AUTH}/two-factor/disable`, { password: PASSWORD });
		expect(off.status).toBe(200);
		expect(await appFlag(id)).toBe(0);
	});
});

describe("recovery and the operator", () => {
	it("a recovered administrator is held at once, with no grace, and the page said so", async () => {
		const id = await seedUser("lost@example.com", "member");
		const browser = new Browser();
		expect((await browser.signInAsIs("lost@example.com")).status).toBe(200);
		await enableApp(browser);
		await setRole(id, "admin");

		// The first owner, who has the app and a fresh session, issues the link.
		const issued = await first.post(`/api/v1/users/${id}/recovery`);
		expect(issued.status).toBe(201);
		const token = ((await issued.json()) as { link: string }).link.split("/").pop() ?? "";
		expect(
			(
				await request(`/api/recovery/${token}`, {
					method: "POST",
					body: JSON.stringify({ password: NEW_PASSWORD }),
				})
			).status,
		).toBe(200);

		const after = new Browser();
		const signedIn = await after.signInAsIs("lost@example.com", NEW_PASSWORD);
		expect(signedIn.status).toBe(200);
		expect(await signedIn.json()).not.toHaveProperty("twoFactorRedirect", true);
		const refused = await after.fetch("/api/v1/users");
		expect(refused.status).toBe(403);
		expect(await refused.json()).toEqual(SECOND_STEP_REQUIRED);
		expect(
			await count(`select count(*) as "n" from "second_step_grace" where "user_id" = ?1`, id),
		).toBe(0);
		// The way back is the one a held person has: the app, turned on with the new password.
		const enabled = await after.post(`${AUTH}/two-factor/enable`, { password: NEW_PASSWORD });
		expect(enabled.status).toBe(200);
		const { totpURI } = await json<{ totpURI: string }>(enabled);
		expect(
			(await after.post(`${AUTH}/two-factor/verify-totp`, { code: await nextCode(totpURI) }))
				.status,
		).toBe(200);
		expect((await after.fetch("/api/v1/users")).status).toBe(200);
	});

	it("the operator's recovery call still works for an owner without the app", async () => {
		await heldOwner("stranded@example.com");
		const res = await request("/api/setup/recovery", {
			method: "POST",
			body: JSON.stringify({ token: testEnv.SETUP_TOKEN, email: "stranded@example.com" }),
		});
		expect(res.status).toBe(201);
	});
});
