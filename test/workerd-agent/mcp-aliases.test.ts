// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3, with MCP switched on: a mailbox with an alias, through a key (ADR-0036, B5). A key
 * names a mailbox by its own address; an alias names none, so a tool call that names one is
 * refused with the answer a mailbox that does not exist gets. A draft a tool makes is written
 * from the mailbox's own address. No test here calls a model.
 */
import { runInDurableObject, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
	createMailbox,
	migrate,
	ORIGIN,
	objectAt,
	request,
	seedMembership,
	seedUser,
	setupOwner,
	signIn,
} from "../workerd/helpers.ts";

const TEAM = "team@example.com";
const ALIAS = "help@example.com";
const cookies: Record<string, string> = {};

/** One tool call to the MCP endpoint, with a key. */
async function tool(token: string, name: string, args: Record<string, unknown>) {
	const res = await SELF.fetch(`${ORIGIN}/mcp`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			authorization: `Bearer ${token}`,
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name, arguments: args },
		}),
	});
	expect(res.status).toBe(200);
	const text = await res.text();
	const payload = text.startsWith("{")
		? text
		: (text
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5).trim())
				.pop() ?? "");
	const result = (
		JSON.parse(payload) as { result: { content: { text: string }[]; isError?: boolean } }
	).result;
	return { isError: result.isError === true, text: result.content[0]?.text ?? "" };
}

let key: string;

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	cookies.owner = await signIn("owner@example.com");
	expect((await createMailbox(cookies.owner ?? "", TEAM)).status).toBe(201);
	const sender = await seedUser("sender@example.com", "member");
	await seedMembership(TEAM, sender, "sender");
	cookies.sender = await signIn("sender@example.com");
	// Someone who manages the instance gives the mailbox an alias, with fresh proof.
	const given = await request(`/api/v1/registry/mailboxes/${encodeURIComponent(TEAM)}/addresses`, {
		method: "POST",
		cookie: cookies.owner,
		body: JSON.stringify({ address: ALIAS }),
	});
	expect(given.status).toBe(201);
	const made = await request("/api/v1/keys", {
		method: "POST",
		cookie: cookies.sender,
		body: JSON.stringify({ name: "client", access: "write", mailboxes: [TEAM] }),
	});
	expect(made.status).toBe(201);
	key = ((await made.json()) as { token: string }).token;
});

const draft = (mailboxId: string) => ({
	mailboxId,
	to: "someone@elsewhere.test",
	subject: `Drafted for ${mailboxId}`,
	bodyHtml: "<p>Hello</p>",
});

const drafts = async () =>
	runInDurableObject(await objectAt(TEAM), (_object, state) => [
		...state.storage.sql.exec(`SELECT subject, sender FROM emails WHERE folder_id = 'draft'`),
	]);

describe("a tool and a mailbox's alias", () => {
	it("refuses a tool call that names the alias, as for a mailbox that does not exist", async () => {
		const alias = await tool(key, "create_draft", draft(ALIAS));
		const missing = await tool(key, "create_draft", draft("ghost@example.com"));
		expect(alias.isError).toBe(true);
		expect(alias.text).toBe(missing.text);
		expect((await tool(key, "list_emails", { mailboxId: ALIAS })).isError).toBe(true);
		expect(await drafts()).toEqual([]);
	});

	it("writes a draft from the mailbox's own address, never from its alias", async () => {
		const saved = await tool(key, "create_draft", draft(TEAM));
		expect(saved.isError).toBe(false);
		expect(await drafts()).toEqual([{ subject: `Drafted for ${TEAM}`, sender: TEAM }]);
	});
});
