/**
 * Tier 3: a recipient's name travels beside the address and never decides where a message goes
 * (ADR-0024; boundaries B6, B1 and B4), with the send binding of the tests.
 *
 * - B6: a name that holds an address, a line break and a header, an address, a mark that changes
 *   how text reads, a comma, what only looks like an address (`＠`), a name of wide spaces, a
 *   tag character, an encoded word or a colon, is refused by each send route and by a draft's
 *   save, and nothing is stored or leaves; a name or a key too long to read is refused by the
 *   schema; a map that names someone who is not a recipient, or more than 50, is refused whole;
 * - with valid names the binding is handed exactly the addresses of To, Cc and Bcc, each name
 *   beside its own address and every other address as the plain string; names do not change the
 *   count of 50;
 * - a draft saved with names keeps them, and the message that leaves from it carries them;
 * - what the mailbox learns: the newest name given wins, and an address sent without one keeps
 *   the name it had;
 * - B1: mail that arrives with crafted names in From, Reply-To and Cc names no known address,
 *   and an answer to it carries no name;
 * - B4: the routes and rights are those of today: a reader saves no draft with names.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
	asked,
	Browser,
	createMailbox,
	inbound,
	json,
	migrate,
	mime,
	seedMembership,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";
import { receive } from "./queue-helpers.ts";
import { type FakeSender, fakeSender, inMailbox, letLeave, rowsOf } from "./sending-helpers.ts";

const DESK = "desk@example.com";
const M = `/api/v1/mailboxes/{${DESK}}`;
const JANE = "jane@example.test";
const TWO = "two@example.test";
const COPY = "copy@example.test";
const HIDDEN = "hidden@example.test";
const OTHER = "other@example.test";

/** Names that could hold, or look like, another address or a header, or read otherwise. */
const HOSTILE = [
	`Jane <${OTHER}>`,
	`Jane\r\nBcc: ${OTHER}`,
	`Jane\nBcc: ${OTHER}`,
	OTHER,
	"Jane‮Doe",
	"Jane​Doe",
	"Doe, Jane",
	"Doe; Jane",
	// What only looks like an address, and a name of nothing that is shown.
	"ceo＠example.com",
	"　",
	"　　",
	"Jane\u{e0041}Doe",
	"=?utf-8?q?ceo=40example.com?=",
	"Jane: Doe",
];

const browsers: Record<string, Browser> = {};
const as = (who: string) => browsers[who] as Browser;
let fake: FakeSender;
/** A message that arrived, to answer and to forward. */
let received = "";

async function deliver(raw: string, from: string) {
	const { message, rejections } = inbound(DESK, raw, { from });
	const ctx = createExecutionContext();
	await receive(message, env, ctx);
	await waitOnExecutionContext(ctx);
	expect(rejections).toEqual([]);
}

/** What the mailbox holds: every message and every send, so that "nothing stored" can be seen. */
const held = async () => ({
	emails: (await rowsOf(DESK, `SELECT id FROM emails`)).length,
	submissions: (await rowsOf(DESK, `SELECT email_id FROM submissions`)).length,
});

interface Known {
	address: string;
	name: string | null;
	name_key: string | null;
}
const known = () =>
	rowsOf<Known>(DESK, `SELECT address, name, name_key FROM known_addresses ORDER BY address`);

/** A message as a person sends it, on one of the three routes. */
const message = (more: Record<string, unknown>) => ({
	from: DESK,
	to: [JANE, TWO],
	cc: COPY,
	bcc: HIDDEN,
	subject: "With names",
	text: "Hello",
	...more,
});
const ROUTES = ["emails", "reply", "forward"] as const;
const routeOf = (route: (typeof ROUTES)[number]) =>
	route === "emails" ? `${M}/emails` : `${M}/emails/${received}/${route}`;

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	browsers.owner = new Browser();
	expect((await as("owner").signIn("owner@example.com")).status).toBe(200);
	expect((await createMailbox(as("owner").cookie, DESK)).status).toBe(201);
	const reader = await seedUser("reader@example.com", "member");
	await seedMembership(DESK, reader, "reader");
	browsers.reader = new Browser();
	expect((await as("reader").signIn("reader@example.com")).status).toBe(200);
	fake = await fakeSender(DESK);
	// A stranger names everyone in the headers a reply reads.
	await deliver(
		mime({
			From: '"Jane Planted" <jane@example.test>',
			"Reply-To": "Answer Here <reply-here@evil.test>",
			To: `Desk Named <${DESK}>`,
			Cc: "Copied One <copied1@evil.test>, Two Planted <two@example.test>",
			Subject: "A question",
			"Message-ID": "<question@evil.test>",
		}),
		JANE,
	);
	received = String(
		(await rowsOf(DESK, `SELECT id FROM emails WHERE subject = 'A question'`))[0]?.id ?? "",
	);
	expect(received).not.toBe("");
});

beforeEach(async () => {
	fake.calls.length = 0;
	// The caps count what left; these tests are not about them.
	await inMailbox(DESK, (sql) => {
		sql.exec(`DELETE FROM send_log`);
		sql.exec(`DELETE FROM known_addresses`);
	});
	await testEnv.DB.prepare(`delete from "mail_send_log"`).run();
});

describe("B1: mail that arrives names nobody", () => {
	it("leaves every known address without a name, whatever From, Reply-To and Cc say", async () => {
		// Mail arrived in `beforeAll` with a name for each address; another arrives now.
		await deliver(
			mime({
				From: "Mallory <mallory@evil.test>",
				To: DESK,
				Cc: `"Jane Doe" <${JANE}>`,
				Subject: "Another",
				"Message-ID": "<another@evil.test>",
			}),
			"mallory@evil.test",
		);
		expect(await known()).toEqual([]);
		const rows = await rowsOf<{ recipient_names: string | null }>(
			DESK,
			`SELECT recipient_names FROM emails WHERE folder_id = 'inbox'`,
		);
		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) expect(row.recipient_names).toBeNull();
	});

	it("gives an answer no name: its draft, its row and what leaves carry the address alone", async () => {
		const draft = await as("owner").post(`${M}/drafts`, {
			to: JANE,
			subject: "Re: A question",
			body: "<p>Answer</p>",
			in_reply_to: received,
		});
		expect(draft.status).toBe(201);
		const { id } = await json<{ id: string }>(draft);
		const opened = await json<{ recipient_names: string | null }>(
			await as("owner").fetch(`${M}/emails/${id}`),
		);
		expect(opened.recipient_names).toBeNull();

		const sent = await as("owner").post(`${M}/emails/${received}/reply`, {
			from: DESK,
			to: JANE,
			subject: "Re: A question",
			text: "Answer",
			draft_id: id,
		});
		expect(sent.status).toBe(202);
		await letLeave(DESK);
		expect(fake.calls).toHaveLength(1);
		expect(fake.calls[0]?.to).toEqual([JANE]);
		expect(await known()).toEqual([{ address: JANE, name: null, name_key: null }]);
	});
});

describe("B6: a name that is not taken is refused, and nothing is stored or leaves", () => {
	for (const route of ROUTES) {
		it(`by ${route === "emails" ? "a send" : `a ${route}`}`, async () => {
			const before = await held();
			for (const name of HOSTILE) {
				const res = await as("owner").post(
					routeOf(route),
					message({ recipient_names: { [JANE]: name } }),
				);
				expect(res.status, JSON.stringify(name)).toBe(400);
				expect((await json<{ code: string }>(res)).code).toBe("RECIPIENT_NAME");
			}
			expect(await held()).toEqual(before);
			await letLeave(DESK);
			expect(fake.calls).toEqual([]);
		});
	}

	it("by a draft's save, new or again", async () => {
		const made = await as("owner").post(`${M}/drafts`, { to: JANE, body: "<p>x</p>" });
		const { id } = await json<{ id: string }>(made);
		const before = await held();
		for (const name of HOSTILE) {
			const body = { to: JANE, body: "<p>y</p>", recipient_names: { [JANE]: name } };
			for (const res of [
				await as("owner").post(`${M}/drafts`, body),
				await as("owner").fetch(`${M}/drafts/${id}`, { method: "PUT", body: JSON.stringify(body) }),
			]) {
				expect(res.status, JSON.stringify(name)).toBe(400);
				expect((await json<{ code: string }>(res)).code).toBe("RECIPIENT_NAME");
			}
		}
		expect(await held()).toEqual(before);
		const row = await rowsOf<{ body: string; recipient_names: string | null }>(
			DESK,
			`SELECT body, recipient_names FROM emails WHERE id = '${id}'`,
		);
		expect(row).toEqual([{ body: "<p>x</p>", recipient_names: null }]);
	});

	it("as is a name or an address too long to read, by the schema, before it is read", async () => {
		const before = await held();
		for (const names of [
			{ [JANE]: "J".repeat(1001) },
			{ [JANE]: "J".repeat(200_000) },
			{ [`${"j".repeat(255)}@example.test`]: "Jane" },
		]) {
			for (const route of ROUTES) {
				const res = await as("owner").post(routeOf(route), message({ recipient_names: names }));
				expect(res.status, route).toBe(400);
				expect((await json<{ code: string }>(res)).code).toBe("INVALID");
			}
			const draft = await as("owner").post(`${M}/drafts`, {
				to: JANE,
				body: "<p>x</p>",
				recipient_names: names,
			});
			expect(draft.status).toBe(400);
			expect((await json<{ code: string }>(draft)).code).toBe("INVALID");
		}
		expect(await held()).toEqual(before);
	});

	it("as is a map that names someone who is not a recipient, or more than 50", async () => {
		const before = await held();
		const fiftyOne = Object.fromEntries(
			Array.from({ length: 51 }, (_, i) => [`r${i}@example.test`, "R"]),
		);
		for (const names of [
			{ [JANE]: "Jane", [OTHER]: "Other" },
			{ [JANE.toUpperCase()]: "Jane" },
			{ ...fiftyOne, [JANE]: "Jane" },
		]) {
			for (const route of ROUTES) {
				const res = await as("owner").post(routeOf(route), message({ recipient_names: names }));
				expect(res.status, route).toBe(400);
			}
			const draft = await as("owner").post(`${M}/drafts`, {
				to: JANE,
				body: "<p>x</p>",
				recipient_names: names,
			});
			expect(draft.status).toBe(400);
		}
		expect(await held()).toEqual(before);
	});
});

describe("B6: with valid names", () => {
	for (const route of ROUTES) {
		it(`${route === "emails" ? "a send" : `a ${route}`} hands the binding exactly the addresses, each name beside its own`, async () => {
			const res = await as("owner").post(
				routeOf(route),
				message({ recipient_names: { [JANE]: "  Jane Doe ", [HIDDEN]: "Zoë Ünal" } }),
			);
			expect(res.status).toBe(202);
			const { id } = await json<{ id: string }>(res);
			const row = await rowsOf<{ recipient: string; cc: string; bcc: string; names: string }>(
				DESK,
				`SELECT recipient, cc, bcc, recipient_names AS names FROM emails WHERE id = '${id}'`,
			);
			expect(row[0]).toMatchObject({ recipient: `${JANE}, ${TWO}`, cc: COPY, bcc: HIDDEN });
			expect(JSON.parse(row[0]?.names ?? "")).toEqual({ [JANE]: "Jane Doe", [HIDDEN]: "Zoë Ünal" });

			await letLeave(DESK);
			expect(fake.calls).toHaveLength(1);
			const handed = fake.calls[0];
			expect(handed?.to).toEqual([{ email: JANE, name: "Jane Doe" }, TWO]);
			expect(handed?.cc).toEqual([COPY]);
			expect(handed?.bcc).toEqual([{ email: HIDDEN, name: "Zoë Ünal" }]);
			// An address without a name is always the plain string, never an object.
			expect(JSON.stringify(handed)).not.toContain('"name":""');
		});
	}

	it("go to at most 50 recipients, as without names: a name adds none", async () => {
		const many = Array.from({ length: 50 }, (_, i) => `r${i}@example.test`);
		const names = Object.fromEntries(many.map((address) => [address, "Named"]));
		const fifty = await as("owner").post(
			`${M}/emails`,
			message({ to: many, cc: undefined, bcc: undefined, recipient_names: names }),
		);
		expect(fifty.status).toBe(202);
		const fiftyOne = await as("owner").post(
			`${M}/emails`,
			message({ to: many, cc: "one-more@example.test", bcc: undefined, recipient_names: names }),
		);
		expect(fiftyOne.status).toBe(400);
		expect((await json<{ code: string }>(fiftyOne)).code).toBe("INVALID");
		await letLeave(DESK);
		expect(fake.calls).toHaveLength(1);
		expect(fake.calls[0]?.to).toHaveLength(50);
	});

	it("a draft keeps them, and the message that leaves from it carries them", async () => {
		const made = await as("owner").post(`${M}/drafts`, {
			to: `${JANE}, ${TWO}`,
			cc: COPY,
			body: "<p>Draft</p>",
			subject: "A draft with names",
			recipient_names: { [JANE]: "Jane", [COPY]: "Copy" },
		});
		expect(made.status).toBe(201);
		const { id } = await json<{ id: string }>(made);
		// Saved again: the names are the save's.
		const saved = await as("owner").fetch(`${M}/drafts/${id}`, {
			method: "PUT",
			body: JSON.stringify({
				to: `${JANE}, ${TWO}`,
				cc: COPY,
				body: "<p>Draft again</p>",
				subject: "A draft with names",
				recipient_names: { [JANE]: "Jane Doe", [COPY]: "Copy" },
			}),
		});
		expect(saved.status).toBe(200);
		const opened = await json<{ recipient_names: string }>(
			await as("owner").fetch(`${M}/emails/${id}`),
		);
		expect(JSON.parse(opened.recipient_names)).toEqual({ [JANE]: "Jane Doe", [COPY]: "Copy" });

		const sent = await as("owner").post(`${M}/emails`, {
			from: DESK,
			to: [JANE, TWO],
			cc: [COPY],
			subject: "A draft with names",
			html: "<p>Draft again</p>",
			draft_id: id,
			recipient_names: JSON.parse(opened.recipient_names),
		});
		expect(sent.status).toBe(202);
		await letLeave(DESK);
		expect(fake.calls[0]?.to).toEqual([{ email: JANE, name: "Jane Doe" }, TWO]);
		expect(fake.calls[0]?.cc).toEqual([{ email: COPY, name: "Copy" }]);
	});

	it("are learned: the newest name wins, and an address sent without one keeps its name", async () => {
		const send = async (names?: Record<string, string>) => {
			const res = await as("owner").post(
				`${M}/emails`,
				message({ to: JANE, cc: undefined, bcc: undefined, recipient_names: names }),
			);
			expect(res.status).toBe(202);
			await letLeave(DESK);
		};
		await send({ [JANE]: "Jane" });
		expect(await known()).toEqual([{ address: JANE, name: "Jane", name_key: "jane" }]);
		await send({ [JANE]: "Jane Doe" });
		expect(await known()).toEqual([{ address: JANE, name: "Jane Doe", name_key: "jane doe" }]);
		await send();
		await send({});
		expect(await known()).toEqual([{ address: JANE, name: "Jane Doe", name_key: "jane doe" }]);
		// The completion finds it by its name, and shows the whole address beside it.
		const res = await as("owner").post(
			`${M}/known-addresses`,
			asked(`q=${encodeURIComponent("jane d")}`),
		);
		const { addresses } = await json<{ addresses: { address: string; name: string }[] }>(res);
		expect(addresses).toMatchObject([{ address: JANE, name: "Jane Doe" }]);
	});
});

describe("B4: the rights of today", () => {
	it("a reader saves no draft and sends nothing, with names or without", async () => {
		const before = await held();
		const draft = await as("reader").post(`${M}/drafts`, {
			to: JANE,
			body: "<p>x</p>",
			recipient_names: { [JANE]: "Jane" },
		});
		expect(draft.status).toBe(403);
		const sent = await as("reader").post(
			`${M}/emails`,
			message({ recipient_names: { [JANE]: "Jane" } }),
		);
		expect(sent.status).toBe(403);
		expect(await held()).toEqual(before);
	});
});
