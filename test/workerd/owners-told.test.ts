/**
 * Tier 3: a mailbox's owners are told when someone who is not one of its owners changes its
 * members (issue #13, rules S1 and S10).
 *
 * - a change made by an administrator without a membership is in the notice of every owner;
 * - that administrator cannot read the notice, mark it seen for the owners, or take the change
 *   out of the record by any route;
 * - an owner marking it seen clears it for that owner only, and the mark never moves back or
 *   ahead of now;
 * - a change made by an owner of the mailbox raises no notice;
 * - a reader and a sender are refused, nobody is served without a session or from another
 *   origin;
 * - owners the administrator put in are told too; owners they removed are not members and are
 *   not told;
 * - the table comes with the index of the release before it;
 * - an address given to the mailbox or taken from it by such an administrator is in the notice
 *   too, and one given by an owner is not (ADR-0036).
 */
import { applyD1Migrations, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { membershipDetail } from "../../packages/auth/people.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import { Browser, json, ORIGIN, request, seedUser, setupOwner, testEnv } from "./helpers.ts";

const TEAM = "team@example.com";
const SOLO = "solo@example.com";
const base = (address: string) => `/api/v1/mailboxes/${encodeURIComponent(address)}`;
const ids: Record<string, string> = {};
const browsers: Record<string, Browser> = {};

interface Change {
	at: string;
	change: string;
	by: string | null;
	person: string | null;
	role: string | null;
	self: boolean;
	asManager: boolean;
}
interface Notice {
	changes: Change[];
	total: number;
	upTo: string | null;
}

const as = (who: string) => browsers[who] as Browser;
const notice = (who: string, address = TEAM) => as(who).fetch(`${base(address)}/manager-changes`);
const read = async (who: string, address = TEAM) => {
	const res = await notice(who, address);
	expect(res.status, `the notice of ${who}`).toBe(200);
	return json<Notice>(res);
};
const seen = (who: string, upTo: unknown, address = TEAM) =>
	as(who).post(`${base(address)}/manager-changes/seen`, { upTo });
const add = (who: string, email: string, role: string, address = TEAM) =>
	as(who).post(`${base(address)}/members`, { email, role });
const remove = (who: string, target: string, address = TEAM) =>
	as(who).fetch(`${base(address)}/members/${ids[target]}`, { method: "DELETE" });

const hasTable = async () =>
	(
		await testEnv.DB.prepare(
			`select "name" from "sqlite_master" where "type" = 'table' and "name" = 'manager_changes_seen'`,
		).all()
	).results.length === 1;

const auditRows = async () =>
	(
		await testEnv.DB.prepare(
			`select "id", "at", "actor_user_id", "action", "target", "detail" from "audit" order by "id"`,
		).all()
	).results;

async function signedIn(email: string): Promise<Browser> {
	const browser = new Browser();
	expect((await browser.signIn(email)).status).toBe(200);
	return browser;
}

const before: { table?: boolean } = {};

beforeAll(async () => {
	// The index as the release before this one left it, with its first owner; then this release.
	const earlier = testEnv.TEST_MIGRATIONS.filter((migration) => migration.name < "0010");
	expect(earlier).toHaveLength(9);
	await applyD1Migrations(testEnv.DB, earlier);
	expect((await setupOwner()).status).toBe(201);
	before.table = await hasTable();
	await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);

	ids.lead = await seedUser("lead@example.com", "member", "Lea Lead");
	ids.co = await seedUser("co@example.com", "member", "Cora Co");
	ids.admin = await seedUser("admin@example.com", "admin", "Ali Admin");
	ids.sender = await seedUser("sender@example.com", "member");
	ids.reader = await seedUser("reader@example.com", "member");
	ids.bob = await seedUser("bob@example.com", "member");
	for (const who of ["owner", "lead", "co", "admin", "sender", "reader", "bob"]) {
		browsers[who] = await signedIn(`${who}@example.com`);
	}
	ids.owner = (await as("owner").me()).id ?? "";
	for (const address of [TEAM, SOLO]) {
		const created = await as("owner").post("/api/v1/mailboxes", {
			email: address,
			name: address.split("@")[0],
			ownerUserId: ids.lead,
		});
		expect(created.status).toBe(201);
	}
});

describe("the migration", () => {
	it("adds the table to the index of the release before it, and loses nobody", async () => {
		expect(before.table).toBe(false);
		expect(await hasTable()).toBe(true);
		// The owner who was there before signed in after it and made the mailboxes.
		expect((await as("owner").me()).status).toBe(200);
	});
});

describe("a change made by an owner of the mailbox", () => {
	it("raises no notice", async () => {
		expect((await add("lead", "co@example.com", "owner")).status).toBe(201);
		expect((await add("lead", "sender@example.com", "sender")).status).toBe(201);
		expect((await add("co", "reader@example.com", "reader")).status).toBe(201);
		for (const who of ["lead", "co"]) {
			expect(await read(who)).toEqual({ changes: [], total: 0, upTo: null });
		}
	});
});

describe("a change made by an administrator without a membership", () => {
	it("is in the notice of every owner: who changed whose membership, and how", async () => {
		expect((await add("admin", "admin@example.com", "reader")).status).toBe(201);
		expect((await remove("admin", "admin")).status).toBe(204);
		for (const who of ["lead", "co"]) {
			const told = await read(who);
			expect(told.total).toBe(2);
			expect(
				told.changes.map((c) => [c.change, c.by, c.person, c.role, c.self, c.asManager]),
			).toEqual([
				["removed", "admin@example.com", "admin@example.com", null, true, true],
				["set", "admin@example.com", "admin@example.com", "reader", true, true],
			]);
			expect(told.upTo).toBe(told.changes[0]?.at);
		}
	});

	it("cannot be read or marked seen by whoever made it: managing is not reading", async () => {
		const upTo = (await read("lead")).upTo;
		for (const who of ["admin", "owner"]) {
			const looked = await notice(who);
			const marked = await seen(who, upTo);
			expect([looked.status, marked.status], who).toEqual([404, 404]);
			// The same answer as for a mailbox that does not exist.
			expect(await looked.text()).toBe(await (await notice(who, "ghost@example.com")).text());
		}
		for (const who of ["lead", "co"]) expect((await read(who)).total).toBe(2);
	});

	it("stays in the record and in the notice whatever route the administrator calls", async () => {
		const rows = await auditRows();
		// Every route that changes something, as the administrator, with a fresh session.
		const changing = ROUTE_TABLE.filter(
			(r) => r.method !== "GET" && !r.path.startsWith("/api/auth"),
		);
		expect(changing.length).toBeGreaterThan(40);
		for (const route of changing) {
			const path = route.path
				.replace(":mailboxId", encodeURIComponent(TEAM))
				.replace(/:[a-zA-Z]+/g, "x-1");
			const method = route.method === "ALL" ? "POST" : route.method;
			await as("admin").fetch(path, { method, body: "{}" });
		}
		const after = await auditRows();
		// Rows may be added; none is gone or changed.
		for (const row of rows) expect(after).toContainEqual(row);
		for (const who of ["lead", "co"]) expect((await read(who)).total).toBe(2);
	});
});

describe("an owner who marks it seen", () => {
	it("clears it for that owner only", async () => {
		const told = await read("lead");
		const marked = await seen("lead", told.upTo);
		expect(marked.status).toBe(200);
		expect(await json<Notice>(marked)).toEqual({ changes: [], total: 0, upTo: null });
		expect((await read("lead")).total).toBe(0);
		expect((await read("co")).total).toBe(2);
	});

	it("sees the next change made by an administrator, and never moves the mark back", async () => {
		expect((await add("admin", "admin@example.com", "sender")).status).toBe(201);
		expect((await read("lead")).changes.map((c) => [c.change, c.role])).toEqual([
			["set", "sender"],
		]);
		expect((await seen("lead", "2001-01-01T00:00:00.000Z")).status).toBe(200);
		expect((await read("lead")).total).toBe(1);
		expect((await read("co")).total).toBe(3);
	});

	it("cannot set the mark ahead of now to swallow a change still to come", async () => {
		expect((await seen("lead", "2999-01-01T00:00:00.000Z")).status).toBe(200);
		expect((await read("lead")).total).toBe(0);
		expect((await remove("admin", "admin")).status).toBe(204);
		expect((await read("lead")).changes.map((c) => c.change)).toEqual(["removed"]);
	});

	it("is refused a mark that is not a time, and nothing changes", async () => {
		for (const upTo of [undefined, null, 5, "yesterday", "x".repeat(41), { at: "now" }]) {
			expect((await seen("lead", upTo)).status, JSON.stringify(upTo)).toBe(400);
		}
		const raw = await as("lead").fetch(`${base(TEAM)}/manager-changes/seen`, {
			method: "POST",
			body: "not json",
		});
		expect(raw.status).toBe(400);
		expect((await read("lead")).total).toBe(1);
	});
});

describe("an administrator who made themselves an owner", () => {
	it("is not shown their own changes, and marks only their own notice", async () => {
		expect((await add("admin", "admin@example.com", "owner")).status).toBe(201);
		const lead = await read("lead");
		expect(lead.changes[0]).toEqual(
			expect.objectContaining({ change: "set", role: "owner", self: true, asManager: true }),
		);
		// Now an owner, they read a notice: their own, without the changes they made.
		expect(await read("admin")).toEqual({ changes: [], total: 0, upTo: null });
		expect((await seen("admin", new Date().toISOString())).status).toBe(200);
		expect(await read("lead")).toEqual(lead);
		expect((await read("co")).total).toBe(5);
		const marks = await testEnv.DB.prepare(
			`select "user_id" from "manager_changes_seen" order by "user_id"`,
		).all<{ user_id: string }>();
		expect(marks.results.map((r) => r.user_id).sort()).toEqual([ids.admin, ids.lead].sort());
		// They leave again as an owner; that change is not made as a manager.
		expect((await remove("admin", "admin")).status).toBe(204);
		expect((await read("co")).total).toBe(5);
	});
});

describe("everyone else", () => {
	it("a sender and a reader of the mailbox are refused both routes", async () => {
		for (const who of ["sender", "reader"]) {
			expect((await notice(who)).status, who).toBe(403);
			expect((await seen(who, new Date().toISOString())).status, who).toBe(403);
		}
		expect((await read("co")).total).toBe(5);
	});

	it("nobody is served without a session", async () => {
		expect((await request(`${base(TEAM)}/manager-changes`)).status).toBe(401);
		const marked = await request(`${base(TEAM)}/manager-changes/seen`, {
			method: "POST",
			body: JSON.stringify({ upTo: new Date().toISOString() }),
		});
		expect(marked.status).toBe(401);
	});

	it("an owner's mark is refused from another origin, and without an origin", async () => {
		const upTo = (await read("co")).upTo;
		const path = `${base(TEAM)}/manager-changes/seen`;
		for (const origin of ["https://evil.test", "https://podbay.test.evil.test", "null"]) {
			const res = await as("co").fetch(path, {
				method: "POST",
				headers: { origin },
				body: JSON.stringify({ upTo }),
			});
			expect(res.status, origin).toBe(403);
		}
		const bare = await SELF.fetch(`${ORIGIN}${path}`, {
			method: "POST",
			headers: { cookie: as("co").cookie, "content-type": "application/json" },
			body: JSON.stringify({ upTo }),
		});
		expect(bare.status).toBe(403);
		expect((await read("co")).total).toBe(5);
	});
});

describe("owners replaced by an administrator", () => {
	it("the new owners are told; the owners removed are no longer members and are not", async () => {
		expect((await add("admin", "bob@example.com", "owner", SOLO)).status).toBe(201);
		expect((await remove("admin", "lead", SOLO)).status).toBe(204);
		const bob = await read("bob", SOLO);
		expect(bob.changes.map((c) => [c.change, c.person, c.by, c.asManager])).toEqual([
			["removed", "lead@example.com", "admin@example.com", true],
			["set", "bob@example.com", "admin@example.com", true],
		]);
		expect((await notice("lead", SOLO)).status).toBe(404);
	});
});

describe("a long run of changes", () => {
	it("carries the newest twenty and counts the rest", async () => {
		// Since the mailbox was made: the record of a mailbox starts with it.
		const made = await testEnv.DB.prepare(
			`select "created_at" from "mailboxes" where "address" = ?1`,
		)
			.bind(SOLO)
			.first<{ created_at: string }>();
		const start = new Date(made?.created_at ?? "").getTime() + 1;
		const statements = Array.from({ length: 25 }, (_, i) =>
			testEnv.DB.prepare(
				`insert into "audit" ("id", "at", "actor_user_id", "action", "target", "detail") values (?1, ?2, ?3, 'membership.set', ?4, ?5)`,
			).bind(
				crypto.randomUUID(),
				new Date(start + i).toISOString(),
				ids.owner,
				SOLO,
				membershipDetail({
					userId: ids.bob ?? "",
					actorUserId: ids.owner ?? "",
					role: "reader",
					as: "manager",
				}),
			),
		);
		await testEnv.DB.batch(statements);
		const bob = await read("bob", SOLO);
		expect(bob.changes).toHaveLength(20);
		expect(bob.total).toBe(27);
		expect(bob.changes.map((c) => c.by)).toContain("owner@example.com");
		await seen("bob", bob.upTo, SOLO);
		expect((await read("bob", SOLO)).total).toBe(0);
	});
});

describe("an address given or taken by an administrator without a membership (ADR-0036)", () => {
	it("is in the notice of every owner, and one given by an owner is not", async () => {
		const box = "aliased@example.com";
		const addresses = `/api/v1/registry/mailboxes/${encodeURIComponent(box)}/addresses`;
		const made = await as("admin").post("/api/v1/mailboxes", {
			email: box,
			name: "aliased",
			ownerUserId: ids.lead,
		});
		expect(made.status).toBe(201);
		// The instance's owner, made an owner of the mailbox: a change of theirs is an owner's.
		expect((await add("lead", "owner@example.com", "owner", box)).status).toBe(201);
		const byOwner = await as("owner").post(addresses, { address: "by-owner@example.com" });
		expect(byOwner.status).toBe(201);
		expect((await read("lead", box)).total).toBe(0);

		const given = await as("admin").post(addresses, { address: "moved@example.com" });
		expect(given.status).toBe(201);
		const taken = await as("admin").fetch(
			`${addresses}/${encodeURIComponent("moved@example.com")}`,
			{
				method: "DELETE",
			},
		);
		expect(taken.status).toBe(204);
		for (const who of ["lead", "owner"]) {
			const told = await read(who, box);
			expect(told.total, who).toBe(2);
			expect(
				told.changes.map((c) => [
					c.change,
					c.by,
					(c as Change & { address?: string }).address,
					c.asManager,
				]),
			).toEqual(
				// Newest first; two made in the same millisecond may come in either order.
				expect.arrayContaining([
					["address_removed", "admin@example.com", "moved@example.com", true],
					["address_added", "admin@example.com", "moved@example.com", true],
				]),
			);
		}
		// Whoever made them cannot read the notice: they are not a member.
		expect((await notice("admin", box)).status).toBe(404);
	});
});
