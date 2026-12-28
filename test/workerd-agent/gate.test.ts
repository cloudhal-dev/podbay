/**
 * Tier 3, with the assistant and MCP switched on: the gates in front of them (rules S1 and S9).
 *
 * - the assistant's connection needs a session and the right to change mail in that mailbox;
 *   a reader, a non-member and an administrator without a membership do not get it;
 * - the connection is opened by the app's own page only: a browser sends the session cookie
 *   with a WebSocket handshake from any page of the same site, so the origin is checked;
 * - MCP does not take a session at all: without a key every role is refused (the keys
 *   themselves are covered in mcp.test.ts).
 *
 * No test here delivers mail or opens a chat, so no model is ever called.
 */
import { SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
	byId,
	createMailbox,
	migrate,
	ORIGIN,
	request,
	seedMembership,
	seedUser,
	setupOwner,
	signIn,
	testEnv,
} from "../workerd/helpers.ts";

const MAILBOX = "team@example.com";
const AGENT_PATH = `/agents/email-agent/{${MAILBOX}}`;
const cookies: Record<string, string> = {};

/** The gate answers with JSON; anything else came from behind it. */
async function gate(path: string, who?: string): Promise<{ status: number; error?: string }> {
	const res = await request(path, { cookie: who ? cookies[who] : undefined });
	const body = (await res.json().catch(() => ({}))) as { error?: string };
	return { status: res.status, error: body.error };
}

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	cookies.owner = await signIn("owner@example.com");
	expect((await createMailbox(cookies.owner ?? "", MAILBOX)).status).toBe(201);

	await seedUser("admin@example.com", "admin");
	const reader = await seedUser("reader@example.com", "member");
	const sender = await seedUser("sender@example.com", "member");
	await seedUser("outsider@example.com", "member");
	await seedMembership(MAILBOX, reader, "reader");
	await seedMembership(MAILBOX, sender, "sender");
	for (const who of ["admin", "reader", "sender", "outsider"]) {
		cookies[who] = await signIn(`${who}@example.com`);
	}
});

describe("the features are on in this suite", () => {
	it("says so in the configuration", async () => {
		const res = await request("/api/v1/config", { cookie: cookies.owner });
		const body = (await res.json()) as { features: { agent: boolean; mcp: boolean } };
		expect(body.features).toEqual({ agent: true, mcp: true });
	});
});

describe("the assistant's connection", () => {
	it("needs a session", async () => {
		expect(await gate(AGENT_PATH)).toEqual({ status: 401, error: "Unauthorized" });
	});

	it.each(["outsider", "admin"])("answers 404 to %s, who is not a member", async (who) => {
		expect(await gate(AGENT_PATH, who)).toEqual({ status: 404, error: "Not found" });
	});

	it("answers 403 to a reader: the assistant writes drafts", async () => {
		expect(await gate(AGENT_PATH, "reader")).toEqual({ status: 403, error: "Forbidden" });
	});

	it("answers 404 for a mailbox that does not exist, for an address and for a crafted name", async () => {
		expect((await gate("/agents/email-agent/{ghost@example.com}", "owner")).status).toBe(404);
		// The path names a mailbox by its id alone (ADR-0049), so its owner's own address is none.
		for (const address of [MAILBOX, encodeURIComponent(MAILBOX), "%E0%A4%A"]) {
			expect(await gate(`/agents/email-agent/${address}`, "owner"), address).toEqual({
				status: 404,
				error: "Not found",
			});
		}
		expect(
			(await gate(`/agents/email-agent/${encodeURIComponent("../team@example.com")}`, "owner"))
				.status,
		).toBe(404);
		expect((await gate("/agents/email-agent/", "owner")).status).toBe(404);
	});

	it("is opened by the app's own page only: another origin is refused before the session is looked at", async () => {
		const upgrade = async (origin: string | null, who?: string) => {
			const headers = new Headers({ upgrade: "websocket", connection: "Upgrade" });
			if (origin !== null) headers.set("origin", origin);
			if (who) headers.set("cookie", cookies[who] ?? "");
			return SELF.fetch(`${ORIGIN}${await byId(AGENT_PATH)}`, { headers });
		};
		// A page of another site, a page of a sibling host (which the browser gives the cookie
		// to), and a handshake that names no origin at all.
		for (const origin of ["https://elsewhere.test", "https://blog.podbay.test", "null", null]) {
			const refused = await upgrade(origin, "owner");
			expect(refused.status, String(origin)).toBe(403);
			expect(await refused.json(), String(origin)).toEqual({
				error: "Cross-origin request refused",
				code: "CROSS_ORIGIN",
			});
		}
		// The answer does not depend on who asks, so it says nothing about the mailbox.
		expect((await upgrade("https://elsewhere.test")).status).toBe(403);
		// A request that changes something is held to the same rule.
		const post = await SELF.fetch(`${ORIGIN}${await byId(AGENT_PATH)}`, {
			method: "POST",
			headers: { cookie: cookies.owner ?? "", origin: "https://elsewhere.test" },
		});
		expect(post.status).toBe(403);
		// From the app's own page the handshake passes the origin check and meets the gate.
		expect((await upgrade(ORIGIN)).status).toBe(401);
		expect((await upgrade(ORIGIN, "reader")).status).toBe(403);
		const own = await upgrade(ORIGIN, "owner");
		expect(own.status).not.toBe(401);
		expect(own.status).not.toBe(403);
	});

	it.each(["owner", "sender"])("lets %s past the gate", async (who) => {
		const result = await gate(AGENT_PATH, who);
		// Past the gate the request reaches the agent runtime, which does not answer with the
		// gate's JSON errors.
		expect(result.error).not.toBe("Unauthorized");
		expect(result.error).not.toBe("Forbidden");
		expect(result.error).not.toBe("Not found");
	});
});

describe("MCP", () => {
	it("needs a key", async () => {
		expect(await gate("/mcp")).toEqual({ status: 401, error: "Unauthorized" });
	});

	it.each(["owner", "admin", "sender", "reader", "outsider"])(
		"does not take the session of %s instead of a key",
		async (who) => {
			expect(await gate("/mcp", who)).toEqual({ status: 401, error: "Unauthorized" });
		},
	);
});

describe("the assistant's path names the assistant and nothing else", () => {
	it("takes only the assistant's own binding in the path", async () => {
		// The owner's own mailbox, by every other name the path could give a binding, with the
		// headers the mailbox object takes from the Worker alone.
		for (const part of ["mailbox", "MAILBOX", "email_agent", "emailAgent"]) {
			const res = await SELF.fetch(`${ORIGIN}${await byId(`/agents/${part}/{${MAILBOX}}/live`)}`, {
				headers: {
					upgrade: "websocket",
					connection: "Upgrade",
					origin: ORIGIN,
					cookie: cookies.owner ?? "",
					"x-podbay-person": "someone",
					"x-podbay-allowed-at": String(Date.now()),
				},
			});
			expect(res.status, part).toBe(404);
			expect(res.webSocket, part).toBeNull();
			expect(await res.json(), part).toEqual({ error: "Not found", code: "NOT_FOUND" });
		}
	});
});

describe("a place that disagrees (ADR-0029)", () => {
	const record = (value: string) =>
		testEnv.DB.prepare(`update "instance_settings" set "value" = ?1 where "key" = 'data_place'`)
			.bind(value)
			.run();

	it("refuses the assistant's handshake and every MCP call with one answer, and serves them again after", async () => {
		const made = await request("/api/v1/keys", {
			method: "POST",
			cookie: cookies.owner,
			body: JSON.stringify({ name: "place", access: "read", mailboxes: [MAILBOX] }),
		});
		expect(made.status).toBe(201);
		const { token } = (await made.json()) as { token: string };
		const call = () =>
			SELF.fetch(`${ORIGIN}/mcp`, {
				method: "POST",
				headers: {
					authorization: `Bearer ${token}`,
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "tools/call",
					params: { name: "list_emails", arguments: { mailboxId: MAILBOX } },
				}),
			});
		const handshake = async () =>
			SELF.fetch(`${ORIGIN}${await byId(AGENT_PATH)}`, {
				headers: {
					upgrade: "websocket",
					connection: "Upgrade",
					origin: ORIGIN,
					cookie: cookies.owner ?? "",
				},
			});
		await record("eu");
		for (const res of [await call(), await handshake()]) {
			expect(res.status).toBe(503);
			expect(((await res.json()) as { code: string }).code).toBe("PLACE_MISMATCH");
		}
		await record("none");
		expect((await call()).status).toBe(200);
		expect((await handshake()).status).not.toBe(503);
	});
});
