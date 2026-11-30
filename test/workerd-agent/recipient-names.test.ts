/**
 * Tier 3, with MCP switched on: the MCP tools give no recipient a name (ADR-0024, decision 11;
 * boundary B5). A model that reads a stranger's message must not be able to name a known
 * address, so:
 *
 * - no tool's input schema has `recipient_names`;
 * - a draft tool called with one is refused, and no draft is saved or changed;
 * - a tool that changes a person's draft keeps a name only beside the address it was given to,
 *   and never moves it to another.
 *
 * No test here calls a model.
 */
import { SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createMailbox, migrate, ORIGIN, request, setupOwner, signIn } from "../workerd/helpers.ts";

const TEAM = "team@example.com";
const M = `/api/v1/mailboxes/${encodeURIComponent(TEAM)}`;
const JANE = "jane@example.test";
const OTHER = "other@example.test";
let cookie = "";
let token = "";

/** One JSON-RPC call to the MCP endpoint, and its answer. */
async function rpc(method: string, params: Record<string, unknown> = {}) {
	const res = await SELF.fetch(`${ORIGIN}/mcp`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			authorization: `Bearer ${token}`,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
	expect(res.status, method).toBe(200);
	const text = await res.text();
	const payload = text.startsWith("{")
		? text
		: (text
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5).trim())
				.pop() ?? "");
	return JSON.parse(payload) as {
		result?: { content?: { text: string }[]; isError?: boolean; tools?: unknown[] };
		error?: unknown;
	};
}

/** Whether a tool call was refused: an error answer, or a result marked as one. */
const refused = (answer: Awaited<ReturnType<typeof rpc>>) =>
	answer.error !== undefined || answer.result?.isError === true;

async function drafts(): Promise<{ id: string; subject: string; recipient: string }[]> {
	const res = await request(`${M}/emails?folder=draft`, { cookie });
	return ((await res.json()) as { emails: { id: string; subject: string; recipient: string }[] })
		.emails;
}

async function namesOf(id: string): Promise<string | null> {
	const res = await request(`${M}/emails/${id}`, { cookie });
	return ((await res.json()) as { recipient_names: string | null }).recipient_names;
}

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	cookie = await signIn("owner@example.com");
	expect((await createMailbox(cookie, TEAM)).status).toBe(201);
	const key = await request("/api/v1/keys", {
		method: "POST",
		cookie,
		body: JSON.stringify({ name: "owner write", access: "write", mailboxes: [TEAM] }),
	});
	expect(key.status).toBe(201);
	token = ((await key.json()) as { token: string }).token;
});

describe("B5: the MCP tools give no recipient a name", () => {
	it("no tool's input schema has a field for one", async () => {
		const listed = await rpc("tools/list");
		const tools = (listed.result?.tools ?? []) as { name: string; inputSchema?: unknown }[];
		expect(tools.map((one) => one.name)).toContain("create_draft");
		for (const tool of tools) {
			expect(JSON.stringify(tool.inputSchema ?? {}), tool.name).not.toContain("recipient_names");
		}
	});

	it("a draft tool called with one is refused, and no draft is saved", async () => {
		const names = { recipient_names: { [JANE]: "Jane <other@example.test>" } };
		const base = { mailboxId: TEAM, to: JANE, subject: "From a model", bodyHtml: "<p>Hi</p>" };
		for (const [name, args] of [
			["create_draft", { ...base, ...names }],
			["draft_reply", { ...base, originalEmailId: "none", ...names }],
		] as const) {
			expect(refused(await rpc("tools/call", { name, arguments: args })), name).toBe(true);
		}
		expect(await drafts()).toEqual([]);
	});

	it("changing a person's draft keeps a name beside its own address, and never moves it", async () => {
		const made = await request(`${M}/drafts`, {
			method: "POST",
			cookie,
			body: JSON.stringify({
				to: JANE,
				subject: "A person's draft",
				body: "<p>x</p>",
				recipient_names: { [JANE]: "Jane Doe" },
			}),
		});
		expect(made.status).toBe(201);
		const { id } = (await made.json()) as { id: string };

		const withNames = await rpc("tools/call", {
			name: "update_draft",
			arguments: { mailboxId: TEAM, draftId: id, subject: "Changed", ...{ recipient_names: {} } },
		});
		expect(refused(withNames)).toBe(true);
		expect((await drafts()).find((one) => one.id === id)?.subject).toBe("A person's draft");

		const subject = await rpc("tools/call", {
			name: "update_draft",
			arguments: { mailboxId: TEAM, draftId: id, subject: "Changed" },
		});
		expect(refused(subject)).toBe(false);
		expect(JSON.parse((await namesOf(id)) ?? "{}")).toEqual({ [JANE]: "Jane Doe" });

		const moved = await rpc("tools/call", {
			name: "update_draft",
			arguments: { mailboxId: TEAM, draftId: id, to: OTHER },
		});
		expect(refused(moved)).toBe(false);
		expect(await namesOf(id)).toBeNull();
	});
});
