/**
 * Tier 3: a person's templates are their own (ADR-0025; boundaries B3, B4).
 *
 * - the table comes with the accounts database of the release before it;
 * - each person, whatever their instance role, reads and changes only their own templates: no
 *   route names a person, and the list of people carries no templates;
 * - another person's template id is answered on GET, PUT and DELETE exactly as an id that does
 *   not exist, and changes nothing;
 * - a request from another origin, without a session or with a program key is refused;
 * - the limits: the 51st template, a name used twice (whatever its case, in every alphabet, also
 *   when both are asked for at once), an empty or over-long name, an over-long body and a request
 *   over 32 KiB are refused and change nothing;
 * - the rows go with the account.
 */
import { applyD1Migrations } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { TEMPLATE_LIMITS } from "../../modules/mail/shared/templates.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import { Browser, createMailbox, json, request, seedUser, setupOwner, testEnv } from "./helpers.ts";

const PATH = "/api/v1/me/templates";

interface Entry {
	id: string;
	name: string;
	updated_at: string;
}
interface Template extends Entry {
	html: string;
	created_at: string;
}

const browsers: Record<string, Browser> = {};
const ids: Record<string, string> = {};
const as = (who: string) => browsers[who] as Browser;
const send = (who: string, method: string, path: string, body?: unknown) =>
	as(who).fetch(path, {
		method,
		...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
	});
const add = (who: string, body: unknown) => send(who, "POST", PATH, body);
const list = async (who: string) =>
	(await json<{ templates: Entry[] }>(await as(who).fetch(PATH))).templates;
/** Every row of the table, as D1 holds it, so a refused request can be seen to change nothing. */
const table = async () =>
	(
		await testEnv.DB.prepare(
			`select "id", "user_id", "name", "html", "created_at", "updated_at" from "user_templates"
			 order by "id"`,
		).all()
	).results;
const countOf = async (who: string) =>
	(
		await testEnv.DB.prepare(`select count(*) as "n" from "user_templates" where "user_id" = ?1`)
			.bind(ids[who])
			.first<{ n: number }>()
	)?.n;

/** The templates made below, by who made them. */
const made: Record<string, Template> = {};

beforeAll(async () => {
	// The accounts database as the release before this one left it: everything but the table.
	const before = testEnv.TEST_MIGRATIONS.filter((migration) => migration.name < "0011");
	expect(before).toHaveLength(10);
	await applyD1Migrations(testEnv.DB, before);
	expect((await setupOwner()).status).toBe(201);
	browsers.owner = new Browser();
	expect((await as("owner").signIn("owner@example.com")).status).toBe(200);
});

describe("the migration", () => {
	it("adds the table to the accounts database of the release before it, and loses nobody", async () => {
		const tables = async () =>
			(
				await testEnv.DB.prepare(
					`select "name" from "sqlite_master" where "type" = 'table' and "name" = 'user_templates'`,
				).all()
			).results.length;
		expect(await tables()).toBe(0);
		await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
		expect(await tables()).toBe(1);

		const me = await as("owner").me();
		expect(me.status).toBe(200);
		ids.owner = me.id ?? "";
		expect(await list("owner")).toEqual([]);

		ids.admin = await seedUser("admin@example.com", "admin");
		ids.member = await seedUser("member@example.com", "member");
		for (const who of ["admin", "member"]) {
			browsers[who] = new Browser();
			expect((await as(who).signIn(`${who}@example.com`)).status).toBe(200);
		}
	});
});

describe("a person's templates are their own", () => {
	it("lets each instance role keep, read, rename and replace its own templates, and only those", async () => {
		for (const who of ["owner", "admin", "member"]) {
			const res = await add(who, { name: `  Thanks from ${who}  `, html: `<p>Thanks, ${who}</p>` });
			expect(res.status, who).toBe(201);
			const template = await json<Template>(res);
			// The name is kept without the spaces around it; the id is the Worker's.
			expect(template, who).toMatchObject({
				name: `Thanks from ${who}`,
				html: `<p>Thanks, ${who}</p>`,
			});
			expect(template.id, who).toMatch(/^[0-9a-f]{32}$/);
			made[who] = template;
		}
		for (const who of ["owner", "admin", "member"]) {
			const mine = made[who] as Template;
			expect(await list(who), who).toEqual([
				{ id: mine.id, name: mine.name, updated_at: mine.updated_at },
			]);
			const one = await as(who).fetch(`${PATH}/${mine.id}`);
			expect(one.status, who).toBe(200);
			expect(await json<Template>(one), who).toEqual(mine);

			const renamed = await send(who, "PUT", `${PATH}/${mine.id}`, { name: `Renamed by ${who}` });
			expect(renamed.status, who).toBe(200);
			expect(await json<Template>(renamed), who).toMatchObject({
				name: `Renamed by ${who}`,
				html: mine.html,
			});
			const replaced = await send(who, "PUT", `${PATH}/${mine.id}`, { html: `<p>New, ${who}</p>` });
			expect(replaced.status, who).toBe(200);
			made[who] = await json<Template>(replaced);
			expect(made[who], who).toMatchObject({
				id: mine.id,
				name: `Renamed by ${who}`,
				html: `<p>New, ${who}</p>`,
				created_at: mine.created_at,
			});
		}
		expect(await countOf("owner")).toBe(1);
		expect(await countOf("admin")).toBe(1);
		expect(await countOf("member")).toBe(1);
	});

	it("lists a person's templates by name, without their bodies", async () => {
		for (const name of ["bravo", "Alpha", "charlie"]) {
			expect((await add("member", { name, html: `<p>${name}</p>` })).status).toBe(201);
		}
		const names = (await list("member")).map((entry) => entry.name);
		expect(names).toEqual(["Alpha", "bravo", "charlie", "Renamed by member"]);
		for (const entry of await list("member")) {
			expect(Object.keys(entry).sort()).toEqual(["id", "name", "updated_at"]);
		}
	});

	it("answers another person's template exactly as one that does not exist, and changes nothing", async () => {
		const before = await table();
		const theirs = (made.member as Template).id;
		const nobodys = "0123456789abcdef0123456789abcdef";
		for (const who of ["owner", "admin"]) {
			for (const [method, body] of [
				["GET", undefined],
				["PUT", { name: "Taken over" }],
				["PUT", { html: "<p>Taken over</p>" }],
				["DELETE", undefined],
			] as const) {
				const foreign = await send(who, method, `${PATH}/${theirs}`, body);
				const unknown = await send(who, method, `${PATH}/${nobodys}`, body);
				expect(foreign.status, `${who} ${method}`).toBe(404);
				expect(unknown.status, `${who} ${method}`).toBe(404);
				expect(await foreign.text(), `${who} ${method}`).toBe(await unknown.text());
			}
		}
		// A rename to a name the caller uses already says nothing more of someone else's id.
		const clash = await send("owner", "PUT", `${PATH}/${theirs}`, {
			name: (made.owner as Template).name,
		});
		expect(clash.status).toBe(404);
		// An id of another shape is not looked up.
		for (const path of [`${PATH}/x-1`, `${PATH}/${theirs.toUpperCase()}`]) {
			expect((await as("member").fetch(path)).status, path).toBe(404);
		}
		expect(await table()).toEqual(before);
	});

	it("has no route that names a person, and takes none from the query or the body", async () => {
		// The table has the five routes, each `session`, and the only parameter is the template's.
		expect(
			ROUTE_TABLE.filter((route) => route.path.includes("templates")).map(
				(route) =>
					`${route.method} ${route.path} ${route.right}${route.fresh ? " fresh" : ""}${route.upgrade ? " upgrade" : ""}${route.sensitive ? " sensitive" : ""}`,
			),
		).toEqual([
			`GET ${PATH} session`,
			`GET ${PATH}/:templateId session`,
			`POST ${PATH} session`,
			`PUT ${PATH}/:templateId session`,
			`DELETE ${PATH}/:templateId session`,
		]);

		const before = await table();
		for (const who of ["owner", "admin"]) {
			for (const path of [
				`/api/v1/users/${ids.member}/templates`,
				`/api/v1/templates/${ids.member}`,
				`/api/v1/templates`,
			]) {
				expect((await as(who).fetch(path)).status, path).toBe(404);
			}
			// A person named in the query is not looked at: the answer is the caller's own.
			const asked = await json<{ templates: Entry[] }>(
				await as(who).fetch(`${PATH}?userId=${ids.member}`),
			);
			expect(asked.templates).toEqual(await list(who));
			// A person named in the body is a key the schema does not know.
			for (const body of [
				{ name: "Mine now", html: "<p>x</p>", userId: ids.member },
				{ name: "Mine now", html: "<p>x</p>", user_id: ids.member },
			]) {
				expect((await add(who, body)).status).toBe(400);
			}
			const mine = (made[who] as Template).id;
			expect((await send(who, "PUT", `${PATH}/${mine}`, { user_id: ids.member })).status).toBe(400);
		}
		expect(await table()).toEqual(before);
	});

	it("is not in the list of people, in a person's own account, or in the registry", async () => {
		for (const path of ["/api/v1/users", "/api/v1/me", "/api/v1/registry/mailboxes"]) {
			const res = await as("owner").fetch(path);
			expect(res.status, path).toBe(200);
			const text = await res.text();
			for (const word of ["template", "Renamed by", "Thanks"]) {
				expect(text, `${path} ${word}`).not.toContain(word);
			}
		}
	});

	it("refuses a request without a session, from another origin, or with a program key", async () => {
		const before = await table();
		const mine = (made.owner as Template).id;
		const routes = [
			["GET", PATH, undefined],
			["GET", `${PATH}/${mine}`, undefined],
			["POST", PATH, `{"name":"Sneaked","html":"<p>x</p>"}`],
			["PUT", `${PATH}/${mine}`, `{"name":"Sneaked"}`],
			["DELETE", `${PATH}/${mine}`, undefined],
		] as const;
		for (const [method, path, body] of routes) {
			const init = { method, ...(body === undefined ? {} : { body }) };
			expect((await request(path, init)).status, `${method} ${path}`).toBe(401);
			if (method !== "GET") {
				const foreign = await as("owner").fetch(path, {
					...init,
					headers: { origin: "https://evil.test" },
				});
				expect(foreign.status, `${method} ${path} from another origin`).toBe(403);
			}
		}

		// A key for programs opens the MCP endpoint and nothing of the API.
		expect((await createMailbox(as("owner").cookie, "keys@example.com")).status).toBe(201);
		const key = await as("owner").post("/api/v1/keys", {
			name: "A program",
			access: "write",
			mailboxes: ["keys@example.com"],
		});
		expect(key.status).toBe(201);
		const { token } = await json<{ token: string }>(key);
		for (const [method, path, body] of routes) {
			const res = await request(path, {
				method,
				headers: { authorization: `Bearer ${token}` },
				...(body === undefined ? {} : { body }),
			});
			expect(res.status, `${method} ${path} with a key`).toBe(401);
		}
		expect(await table()).toEqual(before);
	});
});

describe("the limits", () => {
	it("refuses an empty or over-long name, an over-long body and a request over 32 KiB, and changes nothing", async () => {
		const before = await table();
		const mine = (made.owner as Template).id;
		const long = "n".repeat(TEMPLATE_LIMITS.name + 1);
		const refused: [unknown, number][] = [
			[{ name: "", html: "<p>x</p>" }, 400],
			[{ name: "   ", html: "<p>x</p>" }, 400],
			[{ name: long, html: "<p>x</p>" }, 400],
			// Counted in characters, not in code units: 101 letters outside the first plane.
			[{ name: "𝒜".repeat(TEMPLATE_LIMITS.name + 1), html: "<p>x</p>" }, 400],
			[{ name: "Long", html: "h".repeat(TEMPLATE_LIMITS.html + 1) }, 400],
			[{ name: "No body" }, 400],
			[{ html: "<p>No name</p>" }, 400],
			[{ name: 7, html: "<p>x</p>" }, 400],
			[{ name: "Files", html: "<p>x</p>", files: [] }, 400],
			[{ name: "Subject", html: "<p>x</p>", subject: "Hello" }, 400],
			[[{ name: "A list", html: "<p>x</p>" }], 400],
			["{not json", 400],
			["", 400],
		];
		for (const [body, status] of refused) {
			const res = await add("owner", body);
			expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(status);
		}
		for (const [body, status] of [
			[{}, 400],
			[{ name: "" }, 400],
			[{ name: long }, 400],
			[{ html: "h".repeat(TEMPLATE_LIMITS.html + 1) }, 400],
			[{ name: "Ok", other: true }, 400],
		] as const) {
			const res = await send("owner", "PUT", `${PATH}/${mine}`, body);
			expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(status);
		}

		// A request over 32 KiB is refused before it is read, though its body has few characters.
		const heavy = JSON.stringify({ name: "Heavy", html: "é".repeat(17_000) });
		expect(new TextEncoder().encode(heavy).length).toBeGreaterThan(TEMPLATE_LIMITS.requestBytes);
		expect([...JSON.parse(heavy).html].length).toBeLessThan(TEMPLATE_LIMITS.html);
		expect((await add("owner", heavy)).status).toBe(413);
		expect((await send("owner", "PUT", `${PATH}/${mine}`, heavy)).status).toBe(413);
		const over = `{"name":"Over","html":"<p>x</p>"${" ".repeat(TEMPLATE_LIMITS.requestBytes)}}`;
		expect((await add("owner", over)).status).toBe(413);
		expect(await table()).toEqual(before);

		// At the limits they are taken, so it was the limits that refused them.
		const fits = `{"name":"Fits","html":"<p>x</p>"`;
		const exact = `${fits}${" ".repeat(TEMPLATE_LIMITS.requestBytes - fits.length - 1)}}`;
		expect(new TextEncoder().encode(exact).length).toBe(TEMPLATE_LIMITS.requestBytes);
		expect((await add("owner", exact)).status).toBe(201);
		const largest = await add("owner", {
			name: "𝒜".repeat(TEMPLATE_LIMITS.name),
			html: "h".repeat(TEMPLATE_LIMITS.html),
		});
		expect(largest.status).toBe(201);
	});

	it("refuses a name the person uses already, whatever its case, and lets another person use it", async () => {
		expect((await add("admin", { name: "Ärger über Kosten", html: "<p>1</p>" })).status).toBe(201);
		expect((await add("admin", { name: "Iced", html: "<p>2</p>" })).status).toBe(201);
		const before = await table();
		for (const name of ["ärger ÜBER kosten", "ÄRGER über Kosten", "iced", " ICED "]) {
			const res = await add("admin", { name, html: "<p>again</p>" });
			expect(res.status, name).toBe(409);
			expect(await json<{ code: string }>(res), name).toMatchObject({ code: "TEMPLATE_EXISTS" });
		}
		// Renaming one to the other's name is refused too; to its own name in another case is not.
		const iced = (await list("admin")).find((entry) => entry.name === "Iced") as Entry;
		const clash = await send("admin", "PUT", `${PATH}/${iced.id}`, { name: "ärger über kosten" });
		expect(clash.status).toBe(409);
		expect(await json<{ code: string }>(clash)).toMatchObject({ code: "TEMPLATE_EXISTS" });
		expect(await table()).toEqual(before);
		expect((await send("admin", "PUT", `${PATH}/${iced.id}`, { name: "ICED" })).status).toBe(200);
		// Names are unique for one person, not for the instance.
		expect((await add("member", { name: "iced", html: "<p>mine</p>" })).status).toBe(201);
	});

	it("keeps one of two names asked for at once that differ only in the case of a letter outside English", async () => {
		const before = await countOf("owner");
		const both = await Promise.all(
			["Ärger", "ärger"].map((name) => add("owner", { name, html: `<p>${name}</p>` })),
		);
		expect(both.map((res) => res.status).sort()).toEqual([201, 409]);
		const refused = both.find((res) => res.status === 409) as Response;
		expect(await json<{ code: string }>(refused)).toMatchObject({ code: "TEMPLATE_EXISTS" });
		expect(await countOf("owner")).toBe((before ?? 0) + 1);
		// The key stored beside the name is the Worker's form of it, and the index is on it.
		const stored = await testEnv.DB.prepare(
			`select "name_key" from "user_templates" where "user_id" = ?1 and "name" in ('Ärger', 'ärger')`,
		)
			.bind(ids.owner)
			.all<{ name_key: string }>();
		expect(stored.results).toEqual([{ name_key: "ärger" }]);
	});

	it("keeps at most 50 templates for a person, also when the 51st are asked for at once", async () => {
		ids.many = await seedUser("many@example.com", "member");
		browsers.many = new Browser();
		expect((await as("many").signIn("many@example.com")).status).toBe(200);
		for (let n = 1; n < TEMPLATE_LIMITS.count; n++) {
			expect((await add("many", { name: `Template ${n}`, html: `<p>${n}</p>` })).status).toBe(201);
		}
		// The 50th and two more at once: one is kept.
		const at = await Promise.all(
			["A", "B", "C"].map((letter) => add("many", { name: `Last ${letter}`, html: "<p>x</p>" })),
		);
		expect(at.map((res) => res.status).sort()).toEqual([201, 409, 409]);
		expect(await countOf("many")).toBe(TEMPLATE_LIMITS.count);

		const before = await table();
		const res = await add("many", { name: "One too many", html: "<p>51</p>" });
		expect(res.status).toBe(409);
		expect(await json<{ code: string }>(res)).toMatchObject({ code: "TOO_MANY_TEMPLATES" });
		expect(await table()).toEqual(before);
		// Someone else is not counted with them.
		expect((await add("owner", { name: "Not counted", html: "<p>x</p>" })).status).toBe(201);
		// One deleted makes room for one.
		const first = (await list("many"))[0] as Entry;
		expect((await send("many", "DELETE", `${PATH}/${first.id}`)).status).toBe(204);
		expect((await as("many").fetch(`${PATH}/${first.id}`)).status).toBe(404);
		expect((await send("many", "DELETE", `${PATH}/${first.id}`)).status).toBe(404);
		expect((await add("many", { name: "Room again", html: "<p>x</p>" })).status).toBe(201);
	});
});

describe("the rows go with the account", () => {
	it("are removed when the account is, and nobody else's is touched", async () => {
		expect(await countOf("member")).toBeGreaterThan(0);
		const others = async () =>
			(await table()).filter((row) => (row as { user_id: string }).user_id !== ids.member);
		const kept = await others();
		await testEnv.DB.prepare(`delete from "user" where "id" = ?1`).bind(ids.member).run();
		expect(await countOf("member")).toBe(0);
		expect(await others()).toEqual(kept);
		expect(kept.length).toBeGreaterThan(0);
	});
});
