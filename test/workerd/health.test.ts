/**
 * Tier 3: the health answer an installer reads (architecture, section 5; issue #20). Without a
 * credential it says that the Worker runs, the version, whether the first owner exists and the
 * two schemas, and nothing about people, mailboxes or mail: the answer is the same however many
 * there are. The tests run in order on one database, from before the first migration to an
 * instance with people, a mailbox and a message.
 */
import { createExecutionContext, env, SELF, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
	MAILBOX_SCHEMA,
	mailboxMigrations,
} from "../../modules/mail/worker/durableObject/migrations.ts";
import { version } from "../../package.json";
import worker from "../../workers/app.ts";
import {
	createMailbox,
	inbound,
	migrate,
	mime,
	ORIGIN,
	request,
	seedMembership,
	seedUser,
	setupOwner,
	signIn,
	testEnv,
} from "./helpers.ts";

/** As an installer asks it: no cookie, no origin, no key. */
function health(init: RequestInit = {}): Promise<Response> {
	return SELF.fetch(`${ORIGIN}/api/health`, init);
}

/** The file name of the last D1 migration, from the files of `migrations/` the run applies. */
const LAST_D1 = testEnv.TEST_MIGRATIONS.map((one) => one.name)
	.sort()
	.at(-1);

// Marked values, so the answer can be searched for anything of them.
const MARK = "q7zmark";
const PERSON = `${MARK}-person@example.com`;
const PERSON_NAME = `Pat ${MARK} Person`;
const MAILBOX = `${MARK}-box@example.com`;
const SUBJECT = `Subject ${MARK} of a message`;

describe("the health answer", () => {
	let afterOwner = "";

	it("answers without a credential before the first migration, and says no schema", async () => {
		const res = await health();
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			ok: true,
			version,
			setUp: false,
			schema: { d1: null, mailbox: MAILBOX_SCHEMA },
			place: "unset",
		});
	});

	it("has exactly its fields, of their types, and is never cached", async () => {
		await migrate();
		const res = await health();
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("no-store");
		const body = (await res.json()) as Record<string, unknown>;
		expect(Object.keys(body).sort()).toEqual(["ok", "place", "schema", "setUp", "version"]);
		expect(body.ok).toBe(true);
		expect(typeof body.version).toBe("string");
		expect(typeof body.setUp).toBe("boolean");
		const schema = body.schema as Record<string, unknown>;
		expect(Object.keys(schema).sort()).toEqual(["d1", "mailbox"]);
		expect(typeof schema.d1).toBe("string");
		expect(typeof schema.mailbox).toBe("string");
		// Where the instance keeps its data (ADR-0029, decision 9): before the first owner, unset.
		expect(body.place).toBe("unset");
	});

	it("names the version of the manifest the Worker was built from", async () => {
		expect(version).toMatch(/^\d+\.\d+\.\d+/);
		expect((await (await health()).json()) as { version: string }).toMatchObject({ version });
	});

	it("names the last D1 migration applied: the last file in migrations/", async () => {
		expect(LAST_D1).toMatch(/^\d{4}_.+\.sql$/);
		const body = (await (await health()).json()) as { schema: { d1: string } };
		expect(body.schema.d1).toBe(LAST_D1);
	});

	it("names the last mailbox migration the code carries", async () => {
		const body = (await (await health()).json()) as { schema: { mailbox: string } };
		expect(body.schema.mailbox).toBe(mailboxMigrations.at(-1)?.name);
		expect(body.schema.mailbox).not.toBe("");
	});

	it("says the instance is not set up until the first owner exists", async () => {
		const before = (await (await health()).json()) as { setUp: boolean };
		expect(before.setUp).toBe(false);
		expect((await setupOwner()).status).toBe(201);
		const res = await health();
		afterOwner = await res.clone().text();
		expect(await res.json()).toMatchObject({ setUp: true, place: "none" });
		// The setup status says the same, from the same query.
		expect(await (await request("/api/setup/status")).json()).toEqual({ needsSetup: false });
	});

	it("says nothing about people, mailboxes or mail, and counts nothing", async () => {
		const owner = await signIn("owner@example.com");
		const person = await seedUser(PERSON, "member", PERSON_NAME);
		expect((await createMailbox(owner, MAILBOX)).status).toBe(201);
		await seedMembership(MAILBOX, person, "reader");
		const { message } = inbound(
			MAILBOX,
			mime({ From: `Sender ${MARK} <${MARK}-sender@example.net>`, To: MAILBOX, Subject: SUBJECT }),
		);
		const ctx = createExecutionContext();
		await worker.email(message, env, ctx);
		await waitOnExecutionContext(ctx);

		const text = await (await health()).text();
		// The same bytes as with the owner alone: nothing in it moves with people or mail.
		expect(text).toBe(afterOwner);
		expect(text).not.toContain(MARK);
		expect(text).not.toContain("@");
		expect(text.toLowerCase()).not.toContain("owner");
		// Every value is a word or a yes or no; there is no number to be a count.
		const leaves: unknown[] = [];
		const walk = (value: unknown) => {
			if (value !== null && typeof value === "object") Object.values(value).forEach(walk);
			else leaves.push(value);
		};
		walk(JSON.parse(text));
		for (const leaf of leaves) expect(["string", "boolean"]).toContain(typeof leaf);
	});

	it("says no more to a signed-in owner than to a stranger", async () => {
		const owner = await signIn("owner@example.com");
		const res = await request("/api/health", { cookie: owner });
		expect(res.status).toBe(200);
		expect(await res.text()).toBe(afterOwner);
	});
});
