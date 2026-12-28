/**
 * Tier 3: inbound mail through the real `email` handler, a real Durable Object and local R2.
 *
 * - a message is filed by its envelope recipient, not by its `To:` header (Bcc and list mail);
 * - a subaddress reaches the base mailbox;
 * - an unknown or malformed recipient is rejected and nothing is stored;
 * - the optional features are off: no agent route, no MCP route.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createMailbox, inbound, migrate, mime, request, setupOwner, signIn } from "./helpers.ts";
import { receive } from "./queue-helpers.ts";

let cookie: string;

/**
 * Delivers as the platform does: the envelope recipient, the bytes, and the message's header
 * fields beside them, so code that read a header to route would find `To:` there.
 */
async function deliver(to: string, raw: string) {
	const { message, rejections } = inbound(to, raw, { headers: "from-raw" });
	const ctx = createExecutionContext();
	await receive(message, env, ctx);
	await waitOnExecutionContext(ctx);
	return rejections;
}

async function inbox(mailbox: string): Promise<{ subject: string; recipient: string }[]> {
	const res = await request(`/api/v1/mailboxes/{${mailbox}}/emails?folder=inbox`, {
		cookie,
	});
	expect(res.status).toBe(200);
	const body = (await res.json()) as { emails: { subject: string; recipient: string }[] };
	return body.emails;
}

describe("inbound mail", () => {
	beforeAll(async () => {
		await migrate();
		expect((await setupOwner()).status).toBe(201);
		cookie = await signIn("owner@example.com");
		expect((await createMailbox(cookie, "hello@example.com")).status).toBe(201);
		expect((await createMailbox(cookie, "orders@example.com")).status).toBe(201);
	});

	it("files a message by its envelope recipient, not by the To header", async () => {
		// Bcc: the header names somebody else entirely.
		const raw = mime({
			From: "Ada <ada@sender.test>",
			To: "Someone Else <else@elsewhere.test>",
			Subject: "Blind copy",
			"Message-ID": "<bcc-1@sender.test>",
		});
		expect(await deliver("orders@example.com", raw)).toEqual([]);

		expect((await inbox("orders@example.com")).map((m) => m.subject)).toContain("Blind copy");
		expect((await inbox("hello@example.com")).map((m) => m.subject)).not.toContain("Blind copy");
	});

	it("does not let the To header pick another mailbox", async () => {
		const raw = mime({
			From: "ada@sender.test",
			To: "hello@example.com",
			Subject: "Header says hello",
			"Message-ID": "<hdr-1@sender.test>",
		});
		expect(await deliver("orders@example.com", raw)).toEqual([]);

		expect((await inbox("orders@example.com")).map((m) => m.subject)).toContain(
			"Header says hello",
		);
		expect((await inbox("hello@example.com")).map((m) => m.subject)).not.toContain(
			"Header says hello",
		);
	});

	it("delivers a message that has no To header at all", async () => {
		const raw = mime({
			From: "ada@sender.test",
			Subject: "No To header",
			"Message-ID": "<n-1@s.test>",
		});
		expect(await deliver("hello@example.com", raw)).toEqual([]);
		const stored = (await inbox("hello@example.com")).find((m) => m.subject === "No To header");
		expect(stored?.recipient).toBe("hello@example.com");
	});

	it("delivers a subaddress to the base mailbox", async () => {
		const raw = mime({ From: "ada@sender.test", To: "hello+news@example.com", Subject: "Tagged" });
		expect(await deliver("Hello+News@example.com", raw)).toEqual([]);
		expect((await inbox("hello@example.com")).map((m) => m.subject)).toContain("Tagged");
	});

	it("rejects a recipient with no mailbox and stores nothing", async () => {
		const raw = mime({ From: "ada@sender.test", To: "hello@example.com", Subject: "For nobody" });
		expect(await deliver("nobody@example.com", raw)).toEqual(["Unknown recipient"]);
		expect((await inbox("hello@example.com")).map((m) => m.subject)).not.toContain("For nobody");
	});

	it("rejects a recipient that is not a plain address", async () => {
		const raw = mime({ From: "ada@sender.test", To: "hello@example.com", Subject: "Traversal" });
		expect(await deliver("../../hello@example.com", raw)).toEqual(["Invalid recipient address"]);
		expect((await inbox("hello@example.com")).map((m) => m.subject)).not.toContain("Traversal");
	});
});

describe("conversations", () => {
	const THREADS = "threads@example.com";
	/** The lines of the inbox as conversations: the newest subject and how many messages. */
	async function conversations(): Promise<[string, number][]> {
		const res = await request(`/api/v1/mailboxes/{${THREADS}}/emails?folder=inbox&threaded=true`, {
			cookie,
		});
		const body = (await res.json()) as { emails: { subject: string; thread_count: number }[] };
		return body.emails.map((row): [string, number] => [row.subject, row.thread_count]).sort();
	}
	const send = (headers: Record<string, string>) =>
		deliver(THREADS, mime({ From: "ada@sender.test", To: THREADS, ...headers }));

	beforeAll(async () => {
		expect((await createMailbox(cookie, THREADS)).status).toBe(201);
	});

	it("puts a message and the answers to it in one conversation", async () => {
		await send({ Subject: "Budget", "Message-ID": "<budget-1@sender.test>" });
		await send({
			Subject: "Re: Budget",
			"Message-ID": "<budget-2@sender.test>",
			"In-Reply-To": "<budget-1@sender.test>",
			References: "<budget-1@sender.test>",
		});
		await send({
			Subject: "RE: Budget",
			"Message-ID": "<budget-3@sender.test>",
			"In-Reply-To": "<budget-2@sender.test>",
			References: "<budget-1@sender.test> <budget-2@sender.test>",
		});
		expect(await conversations()).toEqual([["RE: Budget", 3]]);
	});

	it("does not let a message into a conversation by naming one of its messages alone", async () => {
		// Whoever learned a Message-ID still has to know what the conversation is about.
		await send({
			Subject: "You have won",
			"Message-ID": "<intruder@evil.test>",
			"In-Reply-To": "<budget-3@sender.test>",
			References: "<budget-1@sender.test> <budget-3@sender.test>",
		});
		expect(await conversations()).toEqual([
			["RE: Budget", 3],
			["You have won", 1],
		]);
	});

	it("keeps answers to a message this mailbox never held together", async () => {
		for (const id of ["a", "b"]) {
			await send({
				Subject: "Re: Elsewhere",
				"Message-ID": `<elsewhere-${id}@sender.test>`,
				"In-Reply-To": "<never-here@sender.test>",
				References: "<never-here@sender.test>",
			});
		}
		expect((await conversations()).find(([subject]) => subject === "Re: Elsewhere")).toEqual([
			"Re: Elsewhere",
			2,
		]);
	});

	it("gives a conversation by the id of a message in it, and marks that one read", async () => {
		// Its name is a text its sender wrote, which no path carries (ADR-0049, decision 4).
		const base = `/api/v1/mailboxes/{${THREADS}}`;
		const list = await request(`${base}/emails?folder=inbox`, { cookie });
		const { emails } = (await list.json()) as {
			emails: { id: string; subject: string; thread_id: string; read: boolean }[];
		};
		const [one, other] = emails.filter((row) => row.subject === "Re: Elsewhere");
		expect(one?.thread_id).toBe("never-here@sender.test");
		const asked = (id: string) => request(`${base}/emails/${id}/thread`, { cookie });
		const thread = (await (await asked(one?.id ?? "")).json()) as { id: string }[];
		expect(thread.map((row) => row.id).sort()).toEqual([one?.id, other?.id].sort());
		// Its own name is not a message's id, and names nothing.
		expect(await (await asked(encodeURIComponent("never-here@sender.test"))).json()).toEqual([]);

		const res = await request(`${base}/emails/${other?.id}/thread/read`, {
			method: "POST",
			cookie,
		});
		expect(res.status).toBe(200);
		const after = (await (await request(`${base}/emails?folder=inbox`, { cookie })).json()) as {
			emails: { subject: string; read: boolean }[];
		};
		for (const row of after.emails)
			expect(row.read, row.subject).toBe(row.subject === "Re: Elsewhere");
	});

	it("takes a flood of references without failing", async () => {
		const many = Array.from({ length: 400 }, (_v, n) => `<flood-${n}@evil.test>`).join(" ");
		await send({ Subject: "Flood", "Message-ID": "<flood@evil.test>", References: many });
		expect((await conversations()).find(([subject]) => subject === "Flood")).toEqual(["Flood", 1]);
	});
});

describe("optional features are off by default", () => {
	it("reports both features off", async () => {
		const res = await request("/api/v1/config", { cookie });
		const body = (await res.json()) as { features: { agent: boolean; mcp: boolean } };
		expect(body.features).toEqual({ agent: false, mcp: false });
	});

	it.each(["/mcp", "/mcp/anything", "/agents/email-agent/hello@example.com"])(
		"answers 404 on %s, even to the owner",
		async (path) => {
			const res = await request(path, { method: "POST", body: "{}", cookie });
			expect(res.status).toBe(404);
		},
	);
});
