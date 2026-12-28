// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3, with the assistant and MCP switched on: an owner held for want of the authenticator
 * app (ADR-0041, decision 8). Their key for programs is refused on every call as a revoked one
 * is, keeps its row, and is served again once the app is on; their assistant's connection is
 * refused as the guard refuses them. No test here calls a model.
 */
import { SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { SECOND_STEP_REQUIRED } from "../../packages/auth/second-step.ts";
import {
	Browser,
	byId,
	createMailbox,
	enableApp,
	migrate,
	ORIGIN,
	setupOwner,
	testEnv,
} from "../workerd/helpers.ts";

const MAILBOX = "team@example.com";
const AGENT_PATH = `/agents/email-agent/{${MAILBOX}}`;
const owner = new Browser();
let ownerId = "";
let token = "";

async function tools(key: string): Promise<number> {
	const res = await SELF.fetch(`${ORIGIN}/mcp`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			authorization: `Bearer ${key}`,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
	});
	await res.body?.cancel();
	return res.status;
}

/** The app is off and no grace runs: what a recovery, or a new instance, leaves. */
const turnAppOff = (userId: string) =>
	testEnv.DB.batch([
		testEnv.DB.prepare(`update "user" set "twoFactorEnabled" = 0 where "id" = ?1`).bind(userId),
		testEnv.DB.prepare(`delete from "twoFactor" where "userId" = ?1`).bind(userId),
	]);

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	// Signed in as one who passed the app, to make the mailbox and the key.
	expect((await owner.signIn("owner@example.com")).status).toBe(200);
	expect((await createMailbox(owner.cookie, MAILBOX)).status).toBe(201);
	const made = await owner.post("/api/v1/keys", {
		name: "program",
		access: "read",
		mailboxes: [MAILBOX],
	});
	expect(made.status).toBe(201);
	token = ((await made.json()) as { token: string }).token;
	ownerId = (await owner.me()).id ?? "";
});

describe("an owner held for want of the app", () => {
	it("has a key that works while the app is on", async () => {
		expect(await tools(token)).toBe(200);
	});

	it("has the key refused as a revoked one, kept, and served again once the app is on", async () => {
		await turnAppOff(ownerId);
		const refused = await SELF.fetch(`${ORIGIN}/mcp`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
		});
		const revoked = await SELF.fetch(`${ORIGIN}/mcp`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: "Bearer pbk_unknown" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
		});
		expect(refused.status).toBe(401);
		// The same answer as a key that is not there.
		expect(await refused.text()).toBe(await revoked.text());
		const kept = await testEnv.DB.prepare(
			`select count(*) as "n" from "api_keys" where "user_id" = ?1 and "revoked_at" is null`,
		)
			.bind(ownerId)
			.first<{ n: number }>();
		expect(kept?.n).toBe(1);

		// The held owner's session can set the app up, and the key is served again.
		await enableApp(owner);
		expect(await tools(token)).toBe(200);
	});

	it("has the assistant's connection refused, before the mailbox is looked up", async () => {
		await turnAppOff(ownerId);
		for (const path of [AGENT_PATH, "/agents/email-agent/{ghost@example.com}"]) {
			const res = await SELF.fetch(`${ORIGIN}${await byId(path)}`, {
				headers: { cookie: owner.cookie, origin: ORIGIN, upgrade: "websocket" },
			});
			expect(res.status, path).toBe(403);
			expect(await res.json(), path).toEqual(SECOND_STEP_REQUIRED);
		}
	});
});
