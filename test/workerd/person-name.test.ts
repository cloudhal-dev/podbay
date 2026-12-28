/**
 * Tier 3: a person changes their own name (boundary B3).
 *
 * - `PUT /api/v1/me/name` changes the name of the person signed in and of nobody else, and what
 *   others see follows it at once, whatever the copy of the session in a cookie says;
 * - a request without a session, from another origin, with a program key or by an owner held to
 *   setting up the authenticator app is refused, and so is a name that is not one, whole;
 * - a change leaves one audit row, which holds neither name, and the same name again none;
 * - ten changes a day are the most, however they arrive, and the eleventh writes nothing;
 * - Better Auth's own change of the record is refused, so there is one way.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { MAX_RENAMES_PER_DAY } from "../../packages/auth/person.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import {
	AUTH,
	asked,
	Browser,
	createMailbox,
	json,
	migrate,
	ORIGIN,
	request,
	seedMembership,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";

const PATH = "/api/v1/me/name";

const browsers: Record<string, Browser> = {};
const ids: Record<string, string> = {};
const as = (who: string) => browsers[who] as Browser;
const put = (who: string, body: unknown) =>
	as(who).fetch(PATH, {
		method: "PUT",
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
/** Everyone's name and picture, by address: what a refused request must leave as it was. */
const names = async () =>
	(
		await testEnv.DB.prepare(`select "email", "name", "image" from "user" order by "email"`).all<{
			email: string;
			name: string;
			image: string | null;
		}>()
	).results;
const nameOf = async (who: string) =>
	(
		await testEnv.DB.prepare(`select "name" from "user" where "id" = ?1`)
			.bind(ids[who])
			.first<{ name: string }>()
	)?.name;
const audit = async () =>
	(
		await testEnv.DB.prepare(
			`select "actor_user_id", "target", "detail" from "audit" where "action" = 'person.renamed' order by "at"`,
		).all<{ actor_user_id: string; target: string; detail: string | null }>()
	).results;

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	browsers.owner = new Browser();
	expect((await as("owner").signIn("owner@example.com")).status).toBe(200);
	ids.owner = (await as("owner").me()).id ?? "";
	for (const [who, role] of [
		["admin", "admin"],
		["member", "member"],
		["other", "member"],
	] as const) {
		ids[who] = await seedUser(`${who}@example.com`, role, `First ${who}`);
		browsers[who] = new Browser();
		expect((await as(who).signIn(`${who}@example.com`)).status).toBe(200);
	}
	expect((await createMailbox(as("owner").cookie, "desk@example.com")).status).toBe(201);
	await seedMembership("desk@example.com", ids.member ?? "", "reader");
});

describe("a person's own name", () => {
	it("is changed by each instance role for itself, and is what others see at once", async () => {
		for (const who of ["owner", "admin", "member"]) {
			const before = await names();
			const res = await put(who, { name: `  Second ${who} ` });
			expect(res.status, who).toBe(200);
			expect(await json(res), who).toEqual({ name: `Second ${who}` });
			// Nobody else's row changed.
			expect(await names(), who).toEqual(
				before.map((row) =>
					row.email === `${who}@example.com` ? { ...row, name: `Second ${who}` } : row,
				),
			);
			// The browser still sends the copy of its session made when it signed in.
			expect(as(who).cookie).toContain("session_data");
			const me = await json<{ user: { name: string } }>(await as(who).fetch("/api/v1/me"));
			expect(me.user.name, who).toBe(`Second ${who}`);
		}
		const people = await json<{ email: string; name: string }[]>(
			await as("owner").fetch("/api/v1/users"),
		);
		expect(people.find((one) => one.email === "member@example.com")?.name).toBe("Second member");
		const members = await (
			await as("owner").fetch("/api/v1/mailboxes/{desk@example.com}/members")
		).text();
		expect(members).toContain("Second member");
		// The mailbox's own name, which mail leaves under, is another thing and stays.
		const mailbox = await json<{ name: string }>(
			await as("owner").fetch("/api/v1/mailboxes/{desk@example.com}"),
		);
		expect(mailbox.name).toBe("desk");
	});

	it("leaves one audit row a change, with neither name, and none for the same name again", async () => {
		const before = await audit();
		expect(before).toHaveLength(3);
		expect((await put("other", { name: "Grace Hopper" })).status).toBe(200);
		expect((await put("other", { name: "Grace Hopper" })).status).toBe(200);
		const after = await audit();
		expect(after).toHaveLength(4);
		expect(after.at(-1)).toEqual({
			actor_user_id: ids.other,
			target: ids.other,
			detail: null,
		});
		// The log the managers read says who, by their address and their name now.
		const page = await json<{ rows: { action: string; target: unknown }[] }>(
			await as("owner").post("/api/v1/audit", asked("action=person.renamed")),
		);
		expect(page.rows[0]?.target).toEqual({
			kind: "person",
			person: { id: ids.other, name: "Grace Hopper", email: "other@example.com" },
		});
	});

	it("has one route, with nobody in its path, and takes nobody from the query or the body", async () => {
		expect(
			ROUTE_TABLE.filter((route) => route.path.endsWith("/name")).map(
				(route) => `${route.method} ${route.path} ${route.right}`,
			),
		).toEqual([`PUT ${PATH} session`]);
		const before = await names();
		for (const path of [`/api/v1/users/${ids.member}/name`, `/api/v1/me/name/${ids.member}`]) {
			const res = await as("owner").fetch(path, { method: "PUT", body: `{"name":"Taken"}` });
			expect(res.status, path).toBe(404);
		}
		for (const more of [{ userId: ids.member }, { id: ids.member }, { image: "x" }]) {
			expect((await put("owner", { name: "Taken", ...more })).status).toBe(400);
		}
		expect(await names()).toEqual(before);
		// A person named in the query is not looked at: the change is the caller's own.
		const res = await as("owner").fetch(`${PATH}?userId=${ids.member}`, {
			method: "PUT",
			body: `{"name":"Olivia Owner"}`,
		});
		expect(res.status).toBe(200);
		expect(await nameOf("member")).toBe("Second member");
		expect(await nameOf("owner")).toBe("Olivia Owner");
	});
});

describe("a change that is refused", () => {
	it("without a session, from another origin or with a program key changes nothing", async () => {
		const before = await names();
		const body = `{"name":"Mallory"}`;
		expect((await request(PATH, { method: "PUT", body })).status).toBe(401);
		for (const origin of ["https://evil.test", "null", `${ORIGIN}.evil.test`]) {
			const res = await as("owner").fetch(PATH, { method: "PUT", headers: { origin }, body });
			expect(res.status, origin).toBe(403);
			expect((await json<{ code: string }>(res)).code, origin).toBe("CROSS_ORIGIN");
		}
		const made = await as("owner").post("/api/v1/keys", {
			name: "A program",
			access: "write",
			mailboxes: ["desk@example.com"],
		});
		expect(made.status).toBe(201);
		const { token } = await json<{ token: string }>(made);
		const headers = { authorization: `Bearer ${token}` };
		expect((await request(PATH, { method: "PUT", headers, body })).status).toBe(401);
		expect(await names()).toEqual(before);
	});

	it("by an owner held to setting up the authenticator app changes nothing", async () => {
		await seedUser("held@example.com", "owner", "Held Owner");
		const held = new Browser();
		expect((await held.signInAsIs("held@example.com")).status).toBe(200);
		const before = await names();
		const res = await held.fetch(PATH, { method: "PUT", body: `{"name":"Free Owner"}` });
		expect(res.status).toBe(403);
		expect((await json<{ code: string }>(res)).code).toBe("SECOND_STEP_REQUIRED");
		expect(await names()).toEqual(before);
	});

	it("because it is not a name changes nothing and leaves no audit row", async () => {
		const before = await names();
		const rows = await audit();
		const refused: [unknown, number][] = [
			[{ name: "" }, 400],
			[{ name: "   " }, 400],
			[{ name: "\u200d" }, 400],
			[{ name: "a".repeat(121) }, 400],
			[{ name: "Ada\nLovelace" }, 400],
			[{ name: "Ada\u202eecalevoL" }, 400],
			[{ name: "Ada\u200bLovelace" }, 400],
			[{ name: null }, 400],
			[{ name: 7 }, 400],
			[{ name: ["Ada"] }, 400],
			[{}, 400],
			[["Ada"], 400],
			["null", 400],
			["{not json", 400],
			["", 400],
			[{ name: "a".repeat(5000) }, 413],
		];
		for (const [body, status] of refused) {
			const res = await put("member", body);
			expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(status);
			expect(((await res.json()) as { code: string }).code).toBe(
				status === 413 ? "TOO_LARGE" : "INVALID",
			);
		}
		expect(await names()).toEqual(before);
		expect(await audit()).toEqual(rows);
	});
});

describe("changing it again and again", () => {
	it("stops at ten a day, also for requests at once, for this person alone, until a day has passed", async () => {
		const mine = async () => (await audit()).filter((row) => row.actor_user_id === ids.often);
		ids.often = await seedUser("often@example.com", "member", "First often");
		browsers.often = new Browser();
		expect((await as("often").signIn("often@example.com")).status).toBe(200);
		const answers = await Promise.all(
			Array.from({ length: 14 }, (_, n) => put("often", { name: `Often ${n}` })),
		);
		const said = answers.map((res) => res.status);
		expect(said.filter((status) => status === 200)).toHaveLength(MAX_RENAMES_PER_DAY);
		expect(said.filter((status) => status === 429)).toHaveLength(14 - MAX_RENAMES_PER_DAY);
		expect(await mine()).toHaveLength(MAX_RENAMES_PER_DAY);

		const kept = await nameOf("often");
		const refused = await put("often", { name: "Once more" });
		expect(refused.status).toBe(429);
		expect((await json<{ code: string }>(refused)).code).toBe("LIMITED");
		expect(await nameOf("often")).toBe(kept);
		expect(await mine()).toHaveLength(MAX_RENAMES_PER_DAY);
		// The name they have is no change, so it is not refused; and nobody else is held back.
		expect((await put("often", { name: kept })).status).toBe(200);
		expect((await put("other", { name: "Grace B. Hopper" })).status).toBe(200);

		const old = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
		await testEnv.DB.prepare(`update "audit" set "at" = ?1 where "actor_user_id" = ?2`)
			.bind(old, ids.often)
			.run();
		expect((await put("often", { name: "Once more" })).status).toBe(200);
		expect(await nameOf("often")).toBe("Once more");
	});
});

describe("Better Auth's own change of a person's record", () => {
	it("is refused to everyone over HTTP, and writes nothing", async () => {
		const before = await names();
		for (const body of [{ name: "Mallory" }, { image: "https://evil.test/x.png" }]) {
			for (const who of ["owner", "member"]) {
				expect((await as(who).post(`${AUTH}/update-user`, body)).status, who).toBe(404);
			}
			const nobody = await request(`${AUTH}/update-user`, {
				method: "POST",
				body: JSON.stringify(body),
			});
			expect(nobody.status).toBe(404);
		}
		expect(await names()).toEqual(before);
	});
});

describe("the name an account starts with", () => {
	it("is held to the same rule by the invitation", async () => {
		const invited = await as("owner").post("/api/v1/invitations", {
			email: "new@example.com",
			role: "member",
		});
		expect(invited.status).toBe(201);
		const { link } = await json<{ link: string }>(invited);
		const accept = (name: string) =>
			request(`/api/invitations/${link.split("/").pop()}/accept`, {
				method: "POST",
				body: JSON.stringify({ name, password: "correct horse battery staple" }),
			});
		const res = await accept("Ada\u202eecalevoL");
		expect(res.status).toBe(400);
		expect(await json(res)).toMatchObject({ code: "INVALID", fields: ["name"] });
		// The link was not used up.
		expect((await accept(" Ada Lovelace ")).status).toBe(201);
		expect((await names()).find((row) => row.email === "new@example.com")?.name).toBe(
			"Ada Lovelace",
		);
	});
});
