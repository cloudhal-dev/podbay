/**
 * Tier 3: the instance's audit log, read in the app (#11; rules S1 and S7).
 *
 * - whoever manages the instance, an owner or an administrator, reads it; a member, a
 *   mailbox's own owner or reader, and nobody signed in are refused with the guard's answers,
 *   and nothing in an answer lets another origin's page read it;
 * - it is newest first, filtered by who did it, which mailbox and which kind, each an exact
 *   match: a quote or a `%` is a value, never SQL or a pattern; it pages by a cursor, also
 *   across rows written at the same instant;
 * - no row carries a session token, a key, an invitation or recovery token, the setup token,
 *   a password hash or a word of mail: real activity is made through the routes, and every
 *   answered row is searched for what that activity made. A row a writer might one day give
 *   more is answered by its kind only.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { AuditPage, AuditRow } from "../../apps/podbay/shared/audit.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import {
	asked,
	Browser,
	createMailbox,
	inbound,
	json,
	migrate,
	mime,
	PASSWORD,
	request,
	seedMembership,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";
import { receive } from "./queue-helpers.ts";

const DESK = "desk@example.com";
const GONE = "gone@example.com";
const M = `/api/v1/mailboxes/{${DESK}}`;
const ids: Record<string, string> = {};
const browsers: Record<string, Browser> = {};
/** What the activity of the test made that no row may carry. */
const secrets: string[] = [];
/** Words of mail and of rules, each written once by the test. */
const MAIL_WORDS = [
	"MARKERSUBJECT",
	"MARKERBODY",
	"MARKERSEARCH",
	"MARKERRULE",
	"grace@sender.test",
	"blocked@sender.test",
	"ada@sender.test",
	"MARKERREPLY",
];

const as = (who: string) => browsers[who] as Browser;
const log = (who: string, query = "") =>
	as(who).post("/api/v1/audit", asked(query.replace("?", "")));
const page = async (query = "", who = "owner"): Promise<AuditPage> => {
	const res = await log(who, query);
	expect(res.status, query).toBe(200);
	return json<AuditPage>(res);
};

async function signedIn(email: string, password = PASSWORD): Promise<Browser> {
	const browser = new Browser();
	expect((await browser.signIn(email, password)).status, email).toBe(200);
	return browser;
}

/** Every row of the log, page after page, `size` at a time. */
async function everything(query = "", size = 50): Promise<AuditRow[]> {
	const all: AuditRow[] = [];
	let before: string | null = null;
	for (let turn = 0; turn < 100; turn++) {
		const params = new URLSearchParams(query);
		params.set("limit", String(size));
		if (before !== null) params.set("before", before);
		const one = await page(`?${params}`);
		all.push(...one.rows);
		if (one.next === null) return all;
		before = one.next;
	}
	throw new Error("the log did not end");
}

async function deliver(subject: string, body: string) {
	const { message, rejections } = inbound(
		DESK,
		mime({ From: "Ada <ada@sender.test>", To: DESK, Subject: subject }, body),
	);
	const ctx = createExecutionContext();
	await receive(message, env, ctx);
	await waitOnExecutionContext(ctx);
	expect(rejections).toEqual([]);
}

const tokenIn = (link: string, part: string) => link.split(part)[1] ?? "";

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	secrets.push(testEnv.SETUP_TOKEN);
	browsers.owner = await signedIn("owner@example.com");
	ids.owner = (await as("owner").me()).id ?? "";
	ids.admin = await seedUser("admin@example.com", "admin", "Ali Admin");
	ids.member = await seedUser("member@example.com", "member", "Mo Member");
	ids.lead = await seedUser("lead@example.com", "member", "Lea Lead");
	ids.reader = await seedUser("reader@example.com", "member", "Rae Reader");
	expect((await createMailbox(as("owner").cookie, DESK)).status).toBe(201);
	for (const who of ["admin", "member", "lead", "reader"]) {
		browsers[who] = await signedIn(`${who}@example.com`);
	}

	// An invitation, accepted: a token in a link, and a password the new account chose.
	const invited = await as("owner").post("/api/v1/invitations", {
		email: "invited@example.com",
		role: "member",
	});
	expect(invited.status).toBe(201);
	const invitation = tokenIn((await json<{ link: string }>(invited)).link, "/accept/");
	secrets.push(invitation);
	const accepted = await request(`/api/invitations/${invitation}/accept`, {
		method: "POST",
		body: JSON.stringify({ name: "Ivy Invited", password: PASSWORD }),
	});
	expect(accepted.status).toBe(201);
	// One withdrawn.
	const withdrawn = await as("admin").post("/api/v1/invitations", {
		email: "later@example.com",
		role: "member",
	});
	const later = await json<{ id: string; link: string }>(withdrawn);
	secrets.push(tokenIn(later.link, "/accept/"));
	const withdrawnId = later.id;
	expect(
		(await as("admin").fetch(`/api/v1/invitations/${withdrawnId}`, { method: "DELETE" })).status,
	).toBe(204);

	// Members: an owner gives, changes and takes a membership; an administrator gives one to
	// themselves without being an owner of the mailbox.
	expect(
		(await as("owner").post(`${M}/members`, { email: "lead@example.com", role: "owner" })).status,
	).toBe(201);
	expect(
		(await as("owner").post(`${M}/members`, { email: "member@example.com", role: "sender" }))
			.status,
	).toBe(201);
	expect(
		(
			await as("owner").fetch(`${M}/members/${ids.member}`, {
				method: "PUT",
				body: JSON.stringify({ role: "reader" }),
			})
		).status,
	).toBe(200);
	expect((await as("owner").fetch(`${M}/members/${ids.member}`, { method: "DELETE" })).status).toBe(
		204,
	);
	expect(
		(await as("admin").post(`${M}/members`, { email: "admin@example.com", role: "reader" })).status,
	).toBe(201);
	await seedMembership(DESK, ids.reader, "reader");

	// A key for programs, made and revoked.
	const key = await as("owner").post("/api/v1/keys", {
		name: "Laptop client",
		access: "write",
		mailboxes: [DESK],
	});
	expect(key.status).toBe(201);
	const made = await json<{ id: string; token: string }>(key);
	secrets.push(made.token);
	expect((await as("owner").fetch(`/api/v1/keys/${made.id}`, { method: "DELETE" })).status).toBe(
		204,
	);

	// A recovery link, issued and used: a token in a link, and a new password.
	const issued = await as("owner").post(`/api/v1/users/${ids.member}/recovery`);
	expect(issued.status).toBe(201);
	const recovery = tokenIn((await json<{ link: string }>(issued)).link, "/recover/");
	secrets.push(recovery);
	const redeemed = await request(`/api/recovery/${recovery}`, {
		method: "POST",
		body: JSON.stringify({ password: "a brand new passphrase" }),
	});
	expect(redeemed.status).toBe(200);
	// One the operator issues with the setup token, for an owner.
	const operator = await request("/api/setup/recovery", {
		method: "POST",
		body: JSON.stringify({ token: testEnv.SETUP_TOKEN, email: "owner@example.com" }),
	});
	expect(operator.status).toBe(201);
	secrets.push(tokenIn((await json<{ link: string }>(operator)).link, "/recover/"));

	// Mail, and what the owners did to the mailbox as a whole.
	await deliver("Report MARKERSUBJECT MARKERSEARCH", "MARKERBODY in the text");
	const rules = await as("owner").fetch(`${M}/rules`, {
		method: "PUT",
		body: JSON.stringify({
			rules: [
				{
					conditions: { from: { match: "is", value: "grace@sender.test" }, subject: "MARKERRULE" },
					actions: { read: true },
				},
			],
		}),
	});
	expect(rules.status).toBe(200);
	expect(
		(await as("owner").post(`${M}/blocked-senders`, { sender: "blocked@sender.test" })).status,
	).toBe(201);
	expect(
		(
			await as("owner").fetch(`${M}/blocked-senders`, {
				method: "DELETE",
				body: JSON.stringify({ sender: "blocked@sender.test" }),
			})
		).status,
	).toBe(204);
	// The addresses whose remote images are shown (ADR-0021): recorded by the mailbox only.
	expect(
		(await as("owner").post(`${M}/image-senders`, { sender: "grace@sender.test" })).status,
	).toBe(201);
	expect(
		(
			await as("owner").fetch(`${M}/image-senders`, {
				method: "DELETE",
				body: JSON.stringify({ sender: "grace@sender.test" }),
			})
		).status,
	).toBe(204);
	// Trusted senders (ADR-0035): recorded in the same way.
	expect(
		(await as("owner").post(`${M}/trusted-senders`, { sender: "grace@sender.test" })).status,
	).toBe(201);
	expect(
		(
			await as("owner").fetch(`${M}/trusted-senders`, {
				method: "DELETE",
				body: JSON.stringify({ sender: "grace@sender.test" }),
			})
		).status,
	).toBe(204);
	const reply = await as("owner").fetch(`${M}/auto-reply`, {
		method: "PUT",
		body: JSON.stringify({
			isEnabled: true,
			fromDate: null,
			toDate: null,
			subject: "MARKERREPLY away",
			textBody: "MARKERREPLY I am away.",
			htmlBody: null,
		}),
	});
	expect(reply.status).toBe(200);
	const asked = await as("owner").post(`${M}/bulk`, {
		filter: { query: "MARKERSEARCH" },
		change: { move: "archive" },
	});
	expect(asked.status).toBe(200);
	const deed = (await json<{ deed: string }>(asked)).deed;
	expect((await as("owner").post(`${M}/bulk/${deed}/run`)).status).toBe(200);
	expect((await as("owner").post(`${M}/bulk/${deed}/undo`)).status).toBe(200);
	expect((await as("owner").fetch(`${M}/known-addresses`, { method: "DELETE" })).status).toBe(204);

	// A mailbox made for someone else, and one of the owner's own deleted.
	expect(
		(await createMailbox(as("owner").cookie, "theirs@example.com", { ownerUserId: ids.lead }))
			.status,
	).toBe(201);
	expect((await createMailbox(as("owner").cookie, GONE)).status).toBe(201);
	expect(
		(await as("owner").fetch(`/api/v1/mailboxes/{${GONE}}`, { method: "DELETE" })).status,
	).toBe(200);

	// Everything the database holds that is a secret: every session, every password, every digest.
	const column = async (sql: string) =>
		(await testEnv.DB.prepare(sql).all<{ v: string | null }>()).results.flatMap((r) =>
			r.v ? [r.v] : [],
		);
	secrets.push(
		...(await column(`select "token" as "v" from "session"`)),
		...(await column(`select "password" as "v" from "account"`)),
		...(await column(`select "token_hash" as "v" from "invitations"`)),
		...(await column(`select "token_hash" as "v" from "recoveries"`)),
		...(await column(`select "token_hash" as "v" from "api_keys"`)),
	);
	for (const browser of Object.values(browsers)) secrets.push(...browser.jar.values());
});

describe("who may read the log", () => {
	it("is in the route table with the right to manage the instance, and only reads", () => {
		expect(ROUTE_TABLE.filter((r) => r.path === "/api/v1/audit")).toEqual([
			{ method: "POST", path: "/api/v1/audit", right: "instance.manage" },
		]);
	});

	it("an owner and an administrator of the instance read it", async () => {
		for (const who of ["owner", "admin"]) {
			const res = await log(who);
			expect(res.status, who).toBe(200);
			expect((await json<AuditPage>(res)).rows.length, who).toBeGreaterThan(0);
		}
	});

	it("a member, a mailbox's own owner and a reader are refused as the guard refuses", async () => {
		for (const who of ["member", "lead", "reader"]) {
			const res = await log(who);
			expect(res.status, who).toBe(403);
			expect(await res.json(), who).toEqual({ error: "Forbidden", code: "FORBIDDEN" });
		}
	});

	it("nobody signed in, and a forged session, are refused", async () => {
		const read = { method: "POST", body: "{}" };
		const none = await request("/api/v1/audit", read);
		expect(none.status).toBe(401);
		expect(await none.json()).toEqual({ error: "Unauthorized", code: "UNAUTHORIZED" });
		const forged = await request("/api/v1/audit", {
			...read,
			cookie: "better-auth.session_token=forged.forged",
		});
		expect(forged.status).toBe(401);
	});

	it("tells another origin's page nothing it may read, and takes no other method", async () => {
		const foreign = await request("/api/v1/audit", {
			method: "POST",
			body: "{}",
			cookie: as("owner").cookie,
			headers: { origin: "https://evil.test" },
		});
		expect(foreign.status).toBe(403);
		expect(foreign.headers.get("access-control-allow-origin")).toBeNull();
		expect(foreign.headers.get("cross-origin-resource-policy")).toBe("same-origin");
		for (const method of ["GET", "PUT", "DELETE"]) {
			const res = await as("owner").fetch("/api/v1/audit", {
				method,
				...(method === "GET" ? {} : { body: "{}" }),
			});
			expect(res.status, method).toBe(404);
		}
	});
});

describe("what a row says", () => {
	it("holds no secret and no word of mail, on any page", async () => {
		const rows = await everything("", 7);
		const kinds = new Set(rows.map((row) => row.action));
		// Every kind the activity above made is in what was searched.
		for (const kind of [
			"setup.owner_created",
			"invitation.created",
			"invitation.accepted",
			"invitation.revoked",
			"membership.set",
			"membership.removed",
			"key.created",
			"key.revoked",
			"recovery.issued",
			"recovery.used",
			"mailbox.created",
			"mailbox.deleted",
			"mailbox.rules_changed",
			"mailbox.sender_blocked",
			"mailbox.sender_unblocked",
			"mailbox.auto_reply_changed",
			"mailbox.image_sender_added",
			"mailbox.image_sender_removed",
			"mailbox.trusted_sender_added",
			"mailbox.trusted_sender_removed",
			"mailbox.bulk",
			"mailbox.bulk_undone",
			"mailbox.known_addresses_forgotten",
		]) {
			expect(kinds, kind).toContain(kind);
		}
		const text = JSON.stringify(rows);
		expect(secrets.length).toBeGreaterThan(20);
		for (const secret of secrets) {
			expect(secret.length).toBeGreaterThan(8);
			expect(text.includes(secret), "a secret the activity made").toBe(false);
			expect(text.includes(encodeURIComponent(secret)), "a secret, encoded").toBe(false);
		}
		for (const word of MAIL_WORDS) expect(text, word).not.toContain(word);
		// The key's name and the invited person's name are not in it either.
		expect(text).not.toContain("Laptop client");
		for (const row of rows) {
			expect(Object.keys(row).sort()).toEqual(["action", "actor", "at", "detail", "id", "target"]);
		}
	});

	it("names who did it, whom and which mailbox, in the fields of its kind", async () => {
		const rows = (await page()).rows;
		const self = rows.find((row) => row.action === "membership.set" && row.actor?.id === ids.admin);
		expect(self).toMatchObject({
			actor: { id: ids.admin, name: "Ali Admin", email: "admin@example.com" },
			target: { kind: "mailbox", address: DESK },
			detail: {
				person: { id: ids.admin, email: "admin@example.com" },
				role: "reader",
				self: true,
				asManager: true,
			},
		});
		const operator = rows.find((row) => row.action === "recovery.issued" && row.actor === null);
		expect(operator).toMatchObject({
			target: { kind: "person", person: { id: ids.owner, email: "owner@example.com" } },
			detail: { byOperator: true },
		});
		const invited = rows.find(
			(row) => row.action === "invitation.created" && row.actor?.id === ids.owner,
		);
		expect(invited).toMatchObject({
			target: { kind: "invitation", email: "invited@example.com" },
			detail: { role: "member" },
		});
		expect(rows.find((row) => row.action === "key.created")).toMatchObject({
			target: { kind: "key" },
			detail: { access: "write" },
		});
		expect(rows.find((row) => row.action === "mailbox.bulk")?.detail).toEqual({ conversations: 1 });
		expect(rows.find((row) => row.action === "mailbox.auto_reply_changed")?.detail).toEqual({
			enabled: true,
			knownOnly: false,
		});
		expect(rows.find((row) => row.action === "mailbox.sender_blocked")?.detail).toEqual({
			sender: "address",
		});
	});

	it("gives a row only the fields of its kind, whatever a writer put in its detail", async () => {
		const at = "2001-01-01T00:00:00.000Z";
		const planted = [
			[
				"mailbox.bulk",
				JSON.stringify({ conversations: 2, filter: "PLANTEDSEARCH", token: "PLANTEDTOKEN" }),
			],
			["membership.set", `user: ${ids.reader}, role: reader, as: owner, token: PLANTEDTOKEN`],
			["key.created", "access: write, mailboxes: 1, token: PLANTEDTOKEN"],
			["mailbox.settings_updated", "PLANTEDTOKEN"],
			["recovery.used", "PLANTEDTOKEN"],
		];
		for (const [action, detail] of planted) {
			await testEnv.DB.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target", "detail") values (?1, ?2, ?3, ?4, ?5, ?6)`,
			)
				.bind(crypto.randomUUID(), at, ids.owner, action, DESK, detail)
				.run();
		}
		// A kind no writer has is not answered at all.
		await testEnv.DB.prepare(
			`insert into "audit" ("id", "at", "actor_user_id", "action", "target", "detail") values (?1, ?2, ?3, 'mailbox.secret_kind', ?4, 'PLANTEDTOKEN')`,
		)
			.bind(crypto.randomUUID(), at, ids.owner, DESK)
			.run();
		const rows = (await everything()).filter((row) => row.at === at);
		expect(rows.map((row) => row.action).sort()).toEqual(planted.map(([a]) => a).sort());
		const text = JSON.stringify(rows);
		expect(text).not.toContain("PLANTED");
		expect(rows.find((row) => row.action === "mailbox.bulk")?.detail).toEqual({ conversations: 2 });
		// A detail that is not of its writer's form says nothing.
		expect(rows.find((row) => row.action === "membership.set")?.detail).toEqual({});
		expect(rows.find((row) => row.action === "key.created")?.detail).toEqual({});
		await testEnv.DB.prepare(`delete from "audit" where "at" = ?1`).bind(at).run();
	});
});

describe("reading it", () => {
	it("is newest first, by time and then by id", async () => {
		const rows = await everything();
		const keys = rows.map((row) => `${row.at}_${row.id}`);
		expect(keys).toEqual([...keys].sort().reverse());
		expect(new Set(keys).size).toBe(keys.length);
	});

	it("filters by who did it, which mailbox and which kind, each exactly", async () => {
		const byAdmin = await everything(`actor=${ids.admin}`);
		expect(byAdmin.length).toBeGreaterThan(0);
		expect(byAdmin.every((row) => row.actor?.id === ids.admin)).toBe(true);

		const desk = await everything(`mailbox=${encodeURIComponent(DESK)}`);
		expect(desk.length).toBeGreaterThan(5);
		expect(desk.every((row) => row.target?.kind === "mailbox" && row.target.address === DESK)).toBe(
			true,
		);
		// The address is compared as the index keeps it, in lower case.
		expect(await everything(`mailbox=${encodeURIComponent("DESK@Example.com")}`)).toEqual(desk);
		// Not a part of an address.
		expect((await page(`?mailbox=${encodeURIComponent("desk")}`)).rows).toEqual([]);

		const keys = await everything("action=key.created");
		expect(keys.map((row) => row.action)).toEqual(["key.created"]);
		const together = await everything(`actor=${ids.owner}&action=membership.removed`);
		expect(together.map((row) => [row.action, row.actor?.id])).toEqual([
			["membership.removed", ids.owner],
		]);
	});

	it("takes a quote and a percent sign as values, never as SQL or a pattern", async () => {
		for (const value of ["%", "_", "' or '1'='1", `${DESK}' or 1=1 --`, "%@example.com", "\\"]) {
			for (const name of ["actor", "mailbox"]) {
				const one = await page(`?${name}=${encodeURIComponent(value)}`);
				expect(one, `${name}=${value}`).toEqual({ rows: [], next: null });
			}
		}
		// A kind is one of the kinds there are.
		expect(
			(await log("owner", `?action=${encodeURIComponent("key.created' or '1'='1")}`)).status,
		).toBe(400);
		expect((await log("owner", "?action=key.%")).status).toBe(400);
	});

	it("pages by a cursor, also across rows of the same instant", async () => {
		const all = await everything();
		for (const size of [1, 3, 50]) {
			expect(
				(await everything("", size)).map((row) => row.id),
				String(size),
			).toEqual(all.map((row) => row.id));
		}
		const at = "2000-01-01T00:00:00.000Z";
		for (let i = 0; i < 3; i++) {
			await testEnv.DB.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target") values (?1, ?2, ?3, 'mailbox.settings_updated', ?4)`,
			)
				.bind(crypto.randomUUID(), at, ids.owner, DESK)
				.run();
		}
		const tied = (await everything("action=mailbox.settings_updated", 1)).filter(
			(row) => row.at === at,
		);
		expect(tied.length).toBe(3);
		expect(new Set(tied.map((row) => row.id)).size).toBe(3);
		await testEnv.DB.prepare(`delete from "audit" where "at" = ?1`).bind(at).run();

		const first = await page("?limit=2");
		expect(first.rows.length).toBe(2);
		expect(first.next).toBe(`${first.rows[1]?.at}_${first.rows[1]?.id}`);
	});

	it("answers at most 50 rows, and refuses what is not a query of it", async () => {
		expect((await page()).rows.length).toBeLessThanOrEqual(50);
		for (const query of [
			"limit=0",
			"limit=51",
			"limit=1000",
			"limit=-1",
			"limit=abc",
			"limit=",
			"before=yesterday",
			"before=2026-01-01T00:00:00.000Z_not-an-id",
			"before=2026-01-01T00:00:00.000Z",
			"action=",
			"action=mailbox.secret_kind",
			"actor=",
			`actor=${"x".repeat(101)}`,
			"mailbox=",
			"subject=MARKERSUBJECT",
		]) {
			const res = await log("owner", `?${query}`);
			expect(res.status, query).toBe(400);
			expect(await res.json(), query).toEqual({ error: "Invalid request.", code: "INVALID" });
		}
	});
});
