/**
 * Tier 3: remote images can be shown always for a sender, and the mailbox keeps the answer
 * (ADR-0021; boundaries B1, B2 and B4).
 *
 * - the answer for a message carries `remote_images: "sender"` only for an exact listed
 *   address, never for another address at the domain, a name, or a message in Spam, and
 *   nothing changes for a sender who was not named;
 * - a message moved out of Spam is judged where it is then; a sender both blocked and listed
 *   shows nothing, since blocked mail is filed in Spam;
 * - the accepted cost of decision 4: a `From` written to a listed address is shown with images;
 * - seeing the list is reading, changing it is managing; someone without a membership is told
 *   nothing, whatever they manage; nobody without a session or from another origin;
 * - one whole address, at most 500, named in the body; every change on the record by mailbox,
 *   never by address;
 * - one mailbox's list shows nothing in another, and a deleted mailbox keeps none of it.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
	IMAGE_SENDER_LIMIT,
	type ImageSendersAnswer,
} from "../../modules/mail/shared/image-senders.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import { json, mime, objectAt, request } from "./helpers.ts";
import {
	as,
	audited,
	DESK,
	deliver,
	inMailbox,
	M,
	OTHER,
	path,
	people,
	rows,
	signedInAgain,
	stored,
} from "./rules-helpers.ts";

const ROUTE = (mailbox = DESK) => `${path(mailbox)}/image-senders`;
const add = (sender: string, who = "owner", mailbox = DESK) =>
	as(who).post(ROUTE(mailbox), { sender });
const remove = (sender: string, who = "owner", mailbox = DESK) =>
	as(who).fetch(ROUTE(mailbox), { method: "DELETE", body: JSON.stringify({ sender }) });
const listOf = async (who = "owner", mailbox = DESK) =>
	(await json<ImageSendersAnswer>(await as(who).fetch(ROUTE(mailbox)))).senders.map(
		(one) => one.sender,
	);
const clear = (mailbox = DESK) =>
	inMailbox((sql) => sql.exec(`DELETE FROM rules WHERE kind IN ('images', 'block')`), mailbox);

/** A message with a remote image in it, from `from`, delivered and stored. */
async function arrives(
	subject: string,
	from: string,
	options: { to?: string; envelope?: string } = {},
) {
	const to = options.to ?? DESK;
	const result = await deliver(
		mime(
			{ From: from, To: to, Subject: subject, "Content-Type": "text/html; charset=utf-8" },
			'<p>Hello</p><img src="https://pictures.example.test/pixel.png" alt="">',
		),
		{ to, from: options.envelope },
	);
	expect(result, `delivering "${subject}"`).toEqual({ rejections: [], threw: null });
	const row = await stored(subject, to);
	if (row === undefined) throw new Error(`"${subject}" was not stored`);
	return row;
}

/** What the answer for a message, and for each message of its conversation, says. */
async function answered(id: string, mailbox = DESK, who = "owner") {
	const one = await as(who).fetch(`${path(mailbox)}/emails/${id}`);
	expect(one.status).toBe(200);
	const email = await json<{ remote_images?: unknown; folder_id: string }>(one);
	const [thread] = await rows<{ thread_id: string | null }>(
		`SELECT thread_id FROM emails WHERE id = ?1`,
		mailbox,
		id,
	);
	const inThread = await json<{ id: string; remote_images?: unknown }[]>(
		await as(who).fetch(`${path(mailbox)}/threads/${thread?.thread_id ?? id}`),
	);
	const same = inThread.find((message) => message.id === id);
	expect(same, "the message is in its conversation").toBeDefined();
	// The two answers agree, and say nothing else than "sender" or nothing.
	expect(same?.remote_images).toEqual(email.remote_images);
	return email.remote_images;
}

beforeAll(() => people());

describe("the answer for a message (decisions 3, 5 and 6)", () => {
	it("nothing changes for a sender who was not named: no field, the images stay out", async () => {
		await clear();
		const row = await arrives("Not named", "Ada <ada@sender.test>");
		expect(await answered(row.id)).toBeUndefined();
		// Another sender on the list changes nothing for this one.
		expect((await add("grace@sender.test")).status).toBe(201);
		expect(await answered(row.id)).toBeUndefined();
		// A reader is told the same.
		expect(await answered(row.id, DESK, "reader")).toBeUndefined();
	});

	it("a listed exact address is answered with the field, in another case too", async () => {
		await clear();
		const row = await arrives("Listed", "Ada <Ada@Sender.TEST>");
		expect(await answered(row.id)).toBeUndefined();
		expect((await add("ADA@sender.test")).status).toBe(201);
		expect(await listOf()).toEqual(["ada@sender.test"]);
		expect(await answered(row.id)).toBe("sender");
		// Every member shares the answer (decision 7).
		expect(await answered(row.id, DESK, "reader")).toBe("sender");
		// The mailbox's own reads, which the tools of the assistant and MCP use, say nothing of
		// the list (decision 12): only the routes a person reads a message by carry the field.
		const stub = (await objectAt(DESK)) as unknown as {
			getEmail(id: string): Promise<unknown>;
			getThreadEmails(threadId: string): Promise<unknown[]>;
		};
		expect(await stub.getEmail(row.id)).not.toHaveProperty("remote_images");
		const [thread] = await rows<{ thread_id: string }>(
			`SELECT thread_id FROM emails WHERE id = ?1`,
			DESK,
			row.id,
		);
		const own = await stub.getThreadEmails(thread?.thread_id ?? row.id);
		expect(own).toHaveLength(1);
		expect(own[0]).not.toHaveProperty("remote_images");
		expect((await remove("ada@sender.test")).status).toBe(204);
		expect(await answered(row.id)).toBeUndefined();
	});

	it("never for another address at the domain, nor for a name equal to a listed address", async () => {
		await clear();
		expect((await add("ada@sender.test")).status).toBe(201);
		const neighbour = await arrives("A neighbour", "Bob <bob@sender.test>");
		const named = await arrives("Only the name", '"ada@sender.test" <evil@other.test>');
		const longer = await arrives("A longer domain", "Ada <ada@sender.test.other.test>");
		for (const row of [neighbour, named, longer]) {
			expect(await answered(row.id), row.subject).toBeUndefined();
		}
		// The row keeps the address, not the name: what the block list matches too.
		expect(named.sender).toBe("evil@other.test");
	});

	it("never in Spam, whatever was remembered; out of Spam it is judged where it is", async () => {
		await clear();
		expect((await add("ada@sender.test")).status).toBe(201);
		const row = await arrives("Into Spam", "Ada <ada@sender.test>");
		expect(await answered(row.id)).toBe("sender");
		const move = (folderId: string) => as("owner").post(`${M}/emails/${row.id}/move`, { folderId });
		expect((await move("spam")).status).toBe(200);
		expect(await answered(row.id)).toBeUndefined();
		expect((await move("inbox")).status).toBe(200);
		expect(await answered(row.id)).toBe("sender");
	});

	it("a sender both blocked and listed shows nothing: blocked mail is filed in Spam", async () => {
		await clear();
		expect((await add("ada@sender.test")).status).toBe(201);
		expect(
			(await as("owner").post(`${M}/blocked-senders`, { sender: "ada@sender.test" })).status,
		).toBe(201);
		const row = await arrives("Blocked and listed", "Ada <ada@sender.test>");
		expect(row.folder_id).toBe("spam");
		expect(await answered(row.id)).toBeUndefined();
		await clear();
	});

	it("accepted cost (decision 4): a From written to a listed address is shown with images", async () => {
		// The envelope is a stranger's; only the From says the listed address. This test states
		// what was accepted, so it is seen to change when decision 3 is narrowed by DMARC.
		await clear();
		expect((await add("ada@sender.test")).status).toBe(201);
		const forged = await arrives("Written as Ada", "Ada <ada@sender.test>", {
			envelope: "bounce-7f3a@stranger.test",
		});
		expect(await answered(forged.id)).toBe("sender");
		await clear();
	});

	it("an address listed in one mailbox shows nothing in another", async () => {
		await clear();
		await clear(OTHER);
		expect((await add("ada@sender.test")).status).toBe(201);
		const elsewhere = await arrives("Elsewhere", "Ada <ada@sender.test>", { to: OTHER });
		expect(await answered(elsewhere.id, OTHER)).toBeUndefined();
		expect(await listOf("owner", OTHER)).toEqual([]);
		await clear();
	});
});

describe("who may see and change the list (decision 8)", () => {
	it("names the three routes of the record with their rights", () => {
		const rights = Object.fromEntries(
			ROUTE_TABLE.filter((route) => route.path.endsWith("/image-senders")).map((route) => [
				`${route.method} ${route.path.replace("/api/v1/mailboxes/:mailboxId", "…")}`,
				`${route.right}${route.fresh === true ? " fresh" : ""}`,
			]),
		);
		expect(rights).toEqual({
			"GET …/image-senders": "mailbox.read",
			"POST …/image-senders": "mailbox.manage",
			"DELETE …/image-senders": "mailbox.manage",
		});
	});

	it("lets a reader and a sender see it and change nothing", async () => {
		await clear();
		expect((await add("ada@sender.test")).status).toBe(201);
		for (const who of ["reader", "sender"]) {
			expect((await as(who).fetch(ROUTE())).status, who).toBe(200);
			expect(await listOf(who), who).toEqual(["ada@sender.test"]);
			expect((await add("tracker@sender.test", who)).status, who).toBe(403);
			expect((await remove("ada@sender.test", who)).status, who).toBe(403);
		}
		expect(await listOf()).toEqual(["ada@sender.test"]);
		await clear();
	});

	it("tells someone without a membership nothing, whatever they manage", async () => {
		expect((await add("ada@sender.test")).status).toBe(201);
		for (const who of ["outsider", "admin"]) {
			expect((await as(who).fetch(ROUTE())).status, who).toBe(404);
			expect((await add("tracker@sender.test", who)).status, who).toBe(404);
			expect((await remove("ada@sender.test", who)).status, who).toBe(404);
		}
		expect(await listOf()).toEqual(["ada@sender.test"]);
		await clear();
	});

	it("serves nobody without a session or from another origin", async () => {
		expect((await request(ROUTE())).status).toBe(401);
		expect(
			(await request(ROUTE(), { method: "POST", body: JSON.stringify({ sender: "a@b.test" }) }))
				.status,
		).toBe(401);
		for (const method of ["POST", "DELETE"]) {
			const foreign = await as("owner").fetch(ROUTE(), {
				method,
				body: JSON.stringify({ sender: "tracker@sender.test" }),
				headers: { origin: "https://elsewhere.test" },
			});
			expect(foreign.status, method).toBe(403);
		}
		expect(await listOf()).toEqual([]);
	});
});

describe("what the list takes (decisions 10 and 11)", () => {
	it.each([
		"",
		"ada",
		"ada@",
		"@",
		"sender.test",
		"@sender.test",
		"two@addresses.test, more@addresses.test",
		"a b@c.test",
		"Ada <ada@sender.test>",
	])("refuses %j, to add and to remove", async (sender) => {
		const added = await add(sender);
		expect(added.status).toBe(400);
		expect(await json(added)).toMatchObject({ code: "INVALID" });
		expect((await remove(sender)).status).toBe(400);
		expect(await listOf()).toEqual([]);
	});

	it("refuses a body with any other key, and never reads the address of the request", async () => {
		const withKind = await as("owner").post(ROUTE(), {
			sender: "ada@sender.test",
			kind: "address",
		});
		expect(withKind.status).toBe(400);
		const byQuery = await as("owner").fetch(
			`${ROUTE()}?sender=${encodeURIComponent("ada@sender.test")}`,
			{ method: "POST", body: "{}" },
		);
		expect(byQuery.status).toBe(400);
		expect((await as("owner").fetch(ROUTE(), { method: "POST", body: "not json" })).status).toBe(
			400,
		);
		expect(await listOf()).toEqual([]);
	});

	it("adds once, answers one already listed as it is, and removes only what is listed", async () => {
		const first = await add("ada@sender.test");
		expect(first.status).toBe(201);
		expect(await json(first)).toMatchObject({ sender: "ada@sender.test" });
		expect((await add("ada@sender.test")).status).toBe(200);
		expect(await rows(`SELECT kind, sender FROM rules WHERE kind = 'images'`)).toEqual([
			{ kind: "images", sender: "ada@sender.test" },
		]);
		expect((await remove("ada@sender.test")).status).toBe(204);
		const again = await remove("ada@sender.test");
		expect(again.status).toBe(404);
		expect(await json(again)).toMatchObject({ code: "NOT_AN_IMAGE_SENDER" });
	});

	it("is one list beside the blocked senders: blocking an address does not list it", async () => {
		expect(
			(await as("owner").post(`${M}/blocked-senders`, { sender: "ada@sender.test" })).status,
		).toBe(201);
		expect(await listOf()).toEqual([]);
		expect((await add("ada@sender.test")).status).toBe(201);
		const rules = await json<{ blocked: { sender: string }[] }>(
			await as("owner").fetch(`${M}/rules`),
		);
		expect(rules.blocked.map((one) => one.sender)).toEqual(["ada@sender.test"]);
		await clear();
	});

	it(`holds at most ${IMAGE_SENDER_LIMIT} addresses, and refuses the next`, async () => {
		await inMailbox((sql) => {
			for (let n = 0; n < IMAGE_SENDER_LIMIT - 1; n++) {
				sql.exec(
					`INSERT INTO rules (id, kind, position, sender, body, set_at, set_by)
					 VALUES (?1, 'images', 0, ?2, '{}', '2026-11-29T00:00:00.000Z', 'test')`,
					`img_test_${n}`,
					`n${n}@many.test`,
				);
			}
		});
		expect((await add("last@many.test")).status).toBe(201);
		const over = await add("one-more@many.test");
		expect(over.status).toBe(409);
		expect(await json(over)).toMatchObject({ code: "IMAGE_SENDERS_LIMIT" });
		// One listed already is still answered: it is no further address.
		expect((await add("last@many.test")).status).toBe(200);
		expect(await listOf()).toHaveLength(IMAGE_SENDER_LIMIT);
		await clear();
	});

	it("records every change by mailbox, never by address", async () => {
		expect((await add("secret-correspondent@private.test")).status).toBe(201);
		expect((await remove("secret-correspondent@private.test")).status).toBe(204);
		for (const action of ["mailbox.image_sender_added", "mailbox.image_sender_removed"]) {
			const rows = await audited(action);
			expect(rows.at(-1), action).toMatchObject({ target: DESK, detail: null });
			expect(JSON.stringify(rows), action).not.toContain("secret-correspondent");
			expect(JSON.stringify(rows), action).not.toContain("private.test");
		}
	});
});

describe("the mailbox's database", () => {
	it("holds no address after the mailbox is deleted", async () => {
		const GONE = "gone-images@example.com";
		const { createMailbox } = await import("./helpers.ts");
		expect((await createMailbox(as("owner").cookie, GONE)).status).toBe(201);
		expect((await add("left@behind.test", "owner", GONE)).status).toBe(201);
		// Its object is reached from the row it had: the row goes with the mailbox (ADR-0029).
		expect(await rows(`SELECT sender FROM rules`, GONE)).toHaveLength(1);
		const fresh = await signedInAgain("owner");
		expect((await fresh.fetch(path(GONE), { method: "DELETE" })).status).toBe(200);
		expect(await rows(`SELECT * FROM rules`, GONE)).toEqual([]);
		expect((await as("owner").fetch(ROUTE(GONE))).status).toBe(404);
	});
});
