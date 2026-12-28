// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: an instance chooses once where its mail rests, and storage is named by ids that say
 * nothing (ADR-0029; boundaries B1, B4, B6 and B7).
 *
 * - the place is recorded with the first owner; a configuration that names another place is a
 *   refusal on every route that reaches mail, at every arrival and in health, never an empty
 *   mailbox; an instance set up before is recorded as `none`;
 * - a mailbox made now is named by its id, in the place; one made before still reaches its old
 *   object; a mailbox made again at an old address is a new object;
 * - a key begins with the mailbox's id and holds nothing a stranger wrote, and no answer holds one;
 * - old files are moved fifty at a run, readable throughout, and a move cut short leaves nothing
 *   behind; deleting a mailbox finds nothing under its prefix;
 * - the object sends as the address in its own identity, never as its name.
 *
 * The tests run in order on one database.
 */
import {
	createExecutionContext,
	env,
	evictDurableObject,
	runDurableObjectAlarm,
	runInDurableObject,
	waitOnExecutionContext,
} from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../../apps/podbay/workers/app.ts";
import type { Env } from "../../apps/podbay/workers/types.ts";
import { fileKey, fileKeys } from "../../modules/mail/worker/durableObject/drafts.ts";
import { moveFiles } from "../../modules/mail/worker/durableObject/moving.ts";
import { agentRoute, type MailboxName } from "../../modules/mail/worker/lib/mailbox-rpc.ts";
import { deleteMessage } from "../../modules/mail/worker/lib/messages.ts";
import {
	FILE_KEY,
	MAILBOX_ID,
	newFileKey,
	RAW_KEY,
} from "../../modules/mail/worker/lib/storage-keys.ts";
import {
	Browser,
	byId,
	createMailbox,
	inbound,
	indexStraight,
	json,
	mailboxName,
	makeOld,
	migrate,
	mime,
	ORIGIN,
	objectAt,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";
import { receive } from "./queue-helpers.ts";
import { age, fakeSender, HOUR, letLeave, submissionOf, wakeNow } from "./sending-helpers.ts";

const real = env as unknown as Env;
const bucket = real.BUCKET;
/** The Worker's environment with another configured place, as a deployer's changed setting. */
const placed = (place: string) => ({ ...real, DATA_PLACE: place }) as unknown as Env;

const browsers: Record<string, Browser> = {};
const as = (who: string) => browsers[who] as Browser;
const path = (address: string) => `/api/v1/mailboxes/{${address}}`;

/** A request to the Worker with a configuration of the test's choosing, as `who` sends it. */
async function withPlace(place: string, route: string, init: RequestInit = {}, who = "owner") {
	const headers = new Headers(init.headers);
	headers.set("origin", ORIGIN);
	headers.set("cf-connecting-ip", as(who).address);
	headers.set("cookie", as(who).cookie);
	if (init.body !== undefined) headers.set("content-type", "application/json");
	const ctx = createExecutionContext();
	const res = await worker.fetch(
		new Request(`${ORIGIN}${await byId(route)}`, { ...init, headers }),
		placed(place),
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

/** Delivers a message as the platform hands it over, and says whether the handler threw. */
async function deliver(to: string, raw: string, place?: string) {
	const { message, rejections } = inbound(to, raw);
	const ctx = createExecutionContext();
	let threw: unknown = null;
	try {
		await receive(message, place === undefined ? real : placed(place), ctx);
	} catch (error) {
		threw = error;
	}
	await waitOnExecutionContext(ctx);
	return { threw, rejections };
}

const plain = (to: string, subject: string) =>
	mime({ From: "ada@sender.test", To: to, Subject: subject });
function withFile(to: string, subject: string, filename: string, content = "the file") {
	return [
		"From: ada@sender.test",
		`To: ${to}`,
		`Subject: ${subject}`,
		"MIME-Version: 1.0",
		'Content-Type: multipart/mixed; boundary="b-1"',
		"",
		"--b-1",
		"Content-Type: text/plain; charset=utf-8",
		"",
		"See attached.",
		"--b-1",
		`Content-Type: text/plain; name="${filename}"`,
		`Content-Disposition: attachment; filename="${filename}"`,
		"",
		content,
		"--b-1--",
		"",
	].join("\r\n");
}

/** Every key in the bucket. */
async function allKeys(): Promise<string[]> {
	const found: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await bucket.list({ cursor });
		found.push(...page.objects.map((object) => object.key));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor !== undefined);
	return found.sort();
}

/** Runs something in the database of a mailbox's object, reached from a row. */
async function inObject<T>(mailbox: string | MailboxName, run: (sql: SqlStorage) => T) {
	return runInDurableObject(await objectAt(mailbox), (_object, state) => run(state.storage.sql));
}
const rowsIn = (mailbox: string | MailboxName, query: string, ...values: SqlStorageValue[]) =>
	inObject(mailbox, (sql) => [...sql.exec(query, ...values)] as Record<string, SqlStorageValue>[]);

const recorded = async () =>
	(
		await testEnv.DB.prepare(
			`select "value" from "instance_settings" where "key" = 'data_place'`,
		).all<{
			value: string;
		}>()
	).results.map((row) => row.value);
const record = (value: string) =>
	testEnv.DB.prepare(`update "instance_settings" set "value" = ?1 where "key" = 'data_place'`)
		.bind(value)
		.run();

async function made(address: string): Promise<MailboxName> {
	expect((await createMailbox(as("owner").cookie, address)).status, address).toBe(201);
	return mailboxName(address);
}

beforeAll(async () => {
	await migrate();
	browsers.owner = new Browser();
	browsers.admin = new Browser();
	browsers.outsider = new Browser();
});

describe("where mail rests (decisions 1, 2, 7 and 9)", () => {
	it("refuses to set up an instance whose configuration names no place Podbay offers", async () => {
		for (const place of ["EU", "fedramp-high", "de"]) {
			const res = await withPlace(place, "/api/setup/owner", {
				method: "POST",
				body: JSON.stringify({
					token: testEnv.SETUP_TOKEN,
					name: "Olivia Owner",
					email: "owner@example.com",
					password: "correct horse battery staple",
				}),
			});
			expect(res.status, place).toBe(503);
			expect(((await res.json()) as { code: string }).code).toBe("PLACE_INVALID");
		}
		expect(await recorded()).toEqual([]);
		expect(await (await withPlace("none", "/api/health")).json()).toMatchObject({
			setUp: false,
			place: "unset",
		});
	});

	it("records the configured place with the first owner, and health says it", async () => {
		expect((await setupOwner()).status).toBe(201);
		expect(await recorded()).toEqual(["none"]);
		expect((await as("owner").signIn("owner@example.com")).status).toBe(200);
		await seedUser("admin@example.com", "admin");
		await seedUser("outsider@example.com", "member");
		expect((await as("admin").signIn("admin@example.com")).status).toBe(200);
		expect((await as("outsider").signIn("outsider@example.com")).status).toBe(200);
		expect(await (await as("owner").fetch("/api/health")).json()).toMatchObject({ place: "none" });
	});

	it("serves no mail, takes none and makes no mailbox while the configured place disagrees", async () => {
		const desk = await made("desk@example.com");
		expect((await deliver(desk.address, plain(desk.address, "Before"))).threw).toBeNull();
		const before = await allKeys();
		const routes = [
			() => as("owner").fetch(`${path(desk.address)}/emails?folder=inbox`),
			() => as("owner").fetch(path(desk.address)),
			() => as("owner").post("/api/v1/mailboxes", { email: "new@example.com", name: "New" }),
			() => as("owner").fetch(path(desk.address), { method: "DELETE" }),
		];
		// The index says another place than the configuration: every route that reaches mail
		// answers one refusal, saying why.
		await record("eu");
		const answers = new Set<string>();
		for (const route of routes) {
			const res = await route();
			expect(res.status).toBe(503);
			answers.add(await res.text());
		}
		expect(answers.size).toBe(1);
		expect(JSON.parse([...answers][0] ?? "{}")).toMatchObject({ code: "PLACE_MISMATCH" });
		// What reads the index only is served: the list of one's mailboxes.
		expect((await as("owner").fetch("/api/v1/mailboxes")).status).toBe(200);
		// An arrival is not taken, before anything of it is written.
		expect((await deliver(desk.address, plain(desk.address, "During"))).threw).toBeInstanceOf(
			Error,
		);
		expect(await rowsIn(desk, `SELECT id FROM arrivals`)).toEqual([]);
		expect(await rowsIn(desk, `SELECT id FROM emails WHERE subject = 'During'`)).toEqual([]);
		expect(await allKeys()).toEqual(before);
		expect(await mailboxName("desk@example.com")).toEqual(desk);
		await expect(mailboxName("new@example.com")).rejects.toThrow();
		// Health says `mismatch`, and nothing else new.
		const health = (await (await as("owner").fetch("/api/health")).json()) as Record<
			string,
			unknown
		>;
		expect(health.place).toBe("mismatch");
		expect(Object.keys(health).sort()).toEqual(["ok", "place", "schema", "setUp", "version"]);

		// The other way round: the configuration changed, the record did not.
		await record("none");
		expect((await withPlace("eu", `${path(desk.address)}/emails?folder=inbox`)).status).toBe(503);
		expect((await deliver(desk.address, plain(desk.address, "Moved"), "eu")).threw).toBeInstanceOf(
			Error,
		);
		expect(await (await withPlace("eu", "/api/health")).json()).toMatchObject({
			place: "mismatch",
		});
		// Put back, the mailbox is all there.
		const res = await as("owner").fetch(`${path(desk.address)}/emails?folder=inbox`);
		expect(res.status).toBe(200);
		expect(JSON.stringify(await res.json())).toContain("Before");
	});

	it("leaves an instance set up before where it is, and records it as none at its first request", async () => {
		await testEnv.DB.prepare(`delete from "instance_settings"`).run();
		// Health asks and writes nothing.
		expect(await (await as("owner").fetch("/api/health")).json()).toMatchObject({ place: "none" });
		expect(await recorded()).toEqual([]);
		// A configuration that names a jurisdiction is refused, and nothing is recorded.
		expect((await withPlace("eu", `${path("desk@example.com")}/emails`)).status).toBe(503);
		expect(await (await withPlace("eu", "/api/health")).json()).toMatchObject({
			place: "mismatch",
		});
		expect(await recorded()).toEqual([]);
		// With `none` the first request that reaches mail records it.
		expect((await as("owner").fetch(`${path("desk@example.com")}/emails`)).status).toBe(200);
		expect(await recorded()).toEqual(["none"]);
	});
});

describe("names that say nothing (decisions 3, 4, 10 and 11)", () => {
	it("names a mailbox made now by its id, and the object keeps which mailbox it is", async () => {
		const desk = await mailboxName("desk@example.com");
		expect(desk.objectName).toBe(desk.id);
		expect(desk.id).toMatch(MAILBOX_ID);
		expect(await rowsIn(desk, `SELECT mailbox_id, address FROM identity`)).toEqual([
			{ mailbox_id: desk.id, address: desk.address },
		]);
		expect(await rowsIn(desk, `SELECT subject FROM emails WHERE subject = 'Before'`)).toHaveLength(
			1,
		);
		// The object named after the address is another one, and holds none of it.
		const byAddress = real.MAILBOX.get(real.MAILBOX.idFromName(desk.address));
		expect(byAddress.id.toString()).not.toBe((await objectAt(desk)).id.toString());
		const there = await runInDurableObject(byAddress, (_object, state) => [
			...state.storage.sql.exec(`SELECT id FROM emails`),
		]);
		expect(there).toEqual([]);
	});

	it("still reaches the object of a mailbox made before, by its address", async () => {
		const old = await made("old-desk@example.com");
		await makeOld(old.address);
		const before = { ...old, objectName: null };
		expect(await mailboxName(old.address)).toEqual(before);
		expect((await deliver(old.address, plain(old.address, "To the old object"))).threw).toBeNull();
		const res = await as("owner").fetch(`${path(old.address)}/emails?folder=inbox`);
		expect(JSON.stringify(await res.json())).toContain("To the old object");
		// The mail is in the object named after the address, and it learned which mailbox it is.
		const byAddress = real.MAILBOX.get(real.MAILBOX.idFromName(old.address));
		expect((await objectAt(before)).id.toString()).toBe(byAddress.id.toString());
		expect(await rowsIn(before, `SELECT mailbox_id, address FROM identity`)).toEqual([
			{ mailbox_id: old.id, address: old.address },
		]);
		// Its new keys begin with its id all the same (decision 11).
		const [row] = await rowsIn(
			before,
			`SELECT raw_key FROM emails WHERE subject = 'To the old object'`,
		);
		expect(String(row?.raw_key)).toMatch(RAW_KEY);
		expect(String(row?.raw_key).startsWith(`${old.id}/`)).toBe(true);
	});

	it("tells someone without a membership, and a manager without one, nothing of either kind", async () => {
		for (const address of ["desk@example.com", "old-desk@example.com"]) {
			for (const who of ["admin", "outsider"]) {
				for (const route of ["/emails?folder=inbox", ""]) {
					const res = await as(who).fetch(`${path(address)}${route}`);
					expect(res.status, `${who} ${address}${route}`).toBe(404);
				}
			}
		}
	});

	it("makes a mailbox made again at an old address a new object, which holds none of the old", async () => {
		const first = await made("again@example.com");
		expect((await deliver(first.address, plain(first.address, "The old mail"))).threw).toBeNull();
		expect((await as("owner").fetch(path(first.address), { method: "DELETE" })).status).toBe(200);
		const second = await made("again@example.com");
		expect(second.id).not.toBe(first.id);
		expect((await objectAt(second)).id.toString()).not.toBe((await objectAt(first)).id.toString());
		// Mail written into the old object while it was deleted is not in the new mailbox.
		await inObject(first, (sql) => {
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, body)
				 VALUES ('late', 'inbox', 'Arrived while deleted', 'ada@sender.test', ?1, ?2, 'x')`,
				first.address,
				new Date().toISOString(),
			);
			indexStraight(sql);
		});
		const res = await as("owner").fetch(`${path(second.address)}/emails?folder=inbox`);
		const text = JSON.stringify(await res.json());
		expect(text).not.toContain("The old mail");
		expect(text).not.toContain("Arrived while deleted");
		// The assistant's object is named the same way: its old history is another object's.
		expect(agentRoute(real, first).name).toBe(first.id);
		expect(agentRoute(real, second).name).toBe(second.id);
	});

	it("keeps a file under the mailbox's id and a key of its own; its name leaves only in the download", async () => {
		const desk = await mailboxName("desk@example.com");
		const name = "a@b.test/../x";
		expect(
			(await deliver(desk.address, withFile(desk.address, "Named file", name))).threw,
		).toBeNull();
		const [row] = await rowsIn(desk, `SELECT id, raw_key FROM emails WHERE subject = 'Named file'`);
		const [file] = await rowsIn(
			desk,
			`SELECT id, filename, storage_key FROM attachments WHERE email_id = ?1`,
			String(row?.id),
		);
		expect(String(file?.storage_key)).toMatch(FILE_KEY);
		expect(String(file?.storage_key).startsWith(`${desk.id}/file/`)).toBe(true);
		expect(String(row?.raw_key)).toMatch(RAW_KEY);
		for (const key of await allKeys()) expect(key).not.toContain("@");
		const got = await as("owner").fetch(
			`${path(desk.address)}/emails/${row?.id}/attachments/${file?.id}`,
		);
		expect(got.status).toBe(200);
		expect(await got.text()).toBe("the file");
		const disposition = got.headers.get("content-disposition") ?? "";
		expect(disposition).toContain(encodeURIComponent(String(file?.filename)));
		expect(String(file?.filename)).toContain("a@b.test");
	});

	it("puts no key in an answer about a message", async () => {
		const desk = await mailboxName("desk@example.com");
		const [row] = await rowsIn(
			desk,
			`SELECT id, thread_id FROM emails WHERE subject = 'Named file'`,
		);
		const [file] = await rowsIn(
			desk,
			`SELECT storage_key FROM attachments WHERE email_id = ?1`,
			String(row?.id),
		);
		for (const route of [`/emails/${row?.id}`, `/threads/${row?.thread_id ?? row?.id}`]) {
			const text = await (await as("owner").fetch(`${path(desk.address)}${route}`)).text();
			expect(text, route).toContain("attachments");
			expect(text, route).not.toContain("storage_key");
			expect(text, route).not.toContain(String(file?.storage_key));
			expect(text, route).not.toContain(desk.id);
		}
	});
});

/** An old message with files stored before ADR-0029: rows without a key, bytes at the old one. */
async function oldFiles(mailbox: MailboxName, emailId: string, count: number) {
	await inObject(mailbox, (sql) => {
		sql.exec(
			`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, body)
			 VALUES (?1, 'inbox', ?1, 'ada@sender.test', ?2, ?3, 'x')`,
			emailId,
			mailbox.address,
			new Date().toISOString(),
		);
		indexStraight(sql);
		for (let n = 0; n < count; n++) {
			sql.exec(
				`INSERT INTO attachments (id, email_id, filename, mimetype, size) VALUES (?1, ?2, ?3, 'text/plain', 4)`,
				`${emailId}-f${n}`,
				emailId,
				`f${n}@sender.test.txt`,
			);
		}
	});
	for (let n = 0; n < count; n++) {
		await bucket.put(
			`attachments/${emailId}/${emailId}-f${n}/f${n}@sender.test.txt`,
			`b${String(n).padStart(3, "0")}`,
		);
	}
}
const download = async (mailbox: MailboxName, emailId: string, fileId: string) => {
	const res = await as("owner").fetch(
		`${path(mailbox.address)}/emails/${emailId}/attachments/${fileId}`,
	);
	return res.status === 200 ? res.text() : res.status;
};
/**
 * A file read as the download route reads it, its row from the object and its bytes from the key
 * the row gives, without the guard, which would tell an old object its id and so start its moves.
 */
const readFile = async (mailbox: MailboxName, fileId: string) => {
	const stub = (await objectAt(mailbox)) as unknown as {
		getAttachment(id: string): Promise<Parameters<typeof fileKey>[0] | null>;
	};
	const row = await stub.getAttachment(fileId);
	if (row === null) return null;
	const object = await bucket.get(fileKey(row));
	return object === null ? null : object.text();
};
/** One run of the moves, as the alarm makes it, with the object's id known from now on. */
const runMoves = async (mailbox: MailboxName) =>
	runInDurableObject(await objectAt(mailbox), async (instance, state) => {
		state.storage.sql.exec(`UPDATE identity SET mailbox_id = ?1`, mailbox.id);
		await moveFiles({ ctx: state, env: (instance as unknown as { env: Env }).env });
	});
const unmoved = (mailbox: MailboxName) =>
	rowsIn(
		mailbox,
		`SELECT id FROM attachments WHERE storage_key IS NULL OR storage_key_next IS NOT NULL`,
	);
/** An old mailbox of its own: made, then its row made as one made before (ADR-0029). */
async function oldMailbox(address: string): Promise<MailboxName> {
	const row = await made(address);
	await makeOld(address);
	return { ...row, objectName: null };
}

describe("old files are moved under the mailbox's id (decision 12)", () => {
	it("fifty at a run of the alarm, each readable before and after", async () => {
		const mover = await oldMailbox("mover@example.com");
		await oldFiles(mover, "old-1", 60);
		// The old object knows its address from its name, and not yet its id: nothing moves.
		expect(await rowsIn(mover, `SELECT mailbox_id FROM identity`)).toEqual([{ mailbox_id: null }]);
		expect(await readFile(mover, "old-1-f7")).toBe("b007");

		// The id is known, and one run moves fifty.
		await runMoves(mover);
		const after = await rowsIn(
			mover,
			`SELECT id, storage_key, storage_key_next FROM attachments ORDER BY id`,
		);
		const moved = after.filter((row) => row.storage_key !== null);
		expect(moved).toHaveLength(50);
		for (const row of moved) {
			expect(String(row.storage_key)).toMatch(FILE_KEY);
			expect(String(row.storage_key).startsWith(`${mover.id}/file/`)).toBe(true);
			expect(row.storage_key_next).toBeNull();
		}
		// Moved or not, every file is read as it was.
		for (const row of after) {
			const n = String(row.id).split("-f")[1] ?? "";
			expect(await readFile(mover, String(row.id))).toBe(`b${n.padStart(3, "0")}`);
		}
		expect((await allKeys()).filter((key) => key.startsWith("attachments/old-1/"))).toHaveLength(
			10,
		);

		// The alarm moves the rest, and then waits for nothing more.
		await runInDurableObject(await objectAt(mover), (_instance, state) =>
			state.storage.setAlarm(Date.now() + HOUR),
		);
		await runDurableObjectAlarm(await objectAt(mover));
		expect(await unmoved(mover)).toEqual([]);
		expect((await allKeys()).filter((key) => key.startsWith("attachments/old-1/"))).toEqual([]);
		expect(
			await runInDurableObject(await objectAt(mover), (_instance, state) =>
				state.storage.getAlarm(),
			),
		).toBeNull();
		// Through the route too, as a person downloads it.
		expect(await download(mover, "old-1", "old-1-f59")).toBe("b059");
	});

	it("leaves a file readable, and no object that no row names, wherever a move was stopped", async () => {
		const stopper = await oldMailbox("stopper@example.com");
		const seed = async (emailId: string) => {
			await oldFiles(stopper, emailId, 3);
			const old = (n: number) => `attachments/${emailId}/${emailId}-f${n}/f${n}@sender.test.txt`;
			const [k0, k1, k2] = [newFileKey(stopper.id), newFileKey(stopper.id), newFileKey(stopper.id)];
			await inObject(stopper, (sql) => {
				// 1. The new key is named, and no byte is written under it.
				sql.exec(`UPDATE attachments SET storage_key_next = ?1 WHERE id = ?2`, k0, `${emailId}-f0`);
				// 2. The bytes are under both keys.
				sql.exec(`UPDATE attachments SET storage_key_next = ?1 WHERE id = ?2`, k1, `${emailId}-f1`);
				// 3. The new key is the file's, and the old one is still to delete.
				sql.exec(
					`UPDATE attachments SET storage_key = ?1, storage_key_next = ?2 WHERE id = ?3`,
					k2,
					old(2),
					`${emailId}-f2`,
				);
			});
			await bucket.put(k1, "b001");
			await bucket.put(k2, "b002");
			return [old(0), old(1), old(2), k0, k1, k2];
		};
		const first = await seed("cut-1");
		for (const [n, expected] of [
			[0, "b000"],
			[1, "b001"],
			[2, "b002"],
		] as const) {
			expect(await readFile(stopper, `cut-1-f${n}`)).toBe(expected);
		}
		// Every object of the message is named by a row: by one of its two columns, or as it was.
		const named = new Set(
			(
				await rowsIn(
					stopper,
					`SELECT id, email_id, filename, storage_key, storage_key_next FROM attachments WHERE email_id = 'cut-1'`,
				)
			).flatMap((row) => fileKeys(row as unknown as Parameters<typeof fileKeys>[0])),
		);
		const present = [];
		for (const key of first) if ((await bucket.head(key)) !== null) present.push(key);
		expect(present).toHaveLength(5);
		for (const key of present) expect(named.has(key), key).toBe(true);
		// Deleting the message, as every deletion of one does, removes each of them.
		const stub = await objectAt(stopper);
		expect(
			await deleteMessage(bucket, stub as unknown as Parameters<typeof deleteMessage>[1], "cut-1"),
		).toBe(true);
		for (const key of first) expect(await bucket.head(key), key).toBeNull();

		// And a run takes each up where it was left.
		const second = await seed("cut-2");
		await runMoves(stopper);
		expect(await unmoved(stopper)).toEqual([]);
		for (const [n, expected] of [
			[0, "b000"],
			[1, "b001"],
			[2, "b002"],
		] as const) {
			expect(await readFile(stopper, `cut-2-f${n}`)).toBe(expected);
		}
		for (const key of second.slice(0, 3)) expect(await bucket.head(key), key).toBeNull();
		const kept = await rowsIn(
			stopper,
			`SELECT storage_key FROM attachments WHERE email_id = 'cut-2'`,
		);
		for (const row of kept) expect(await bucket.head(String(row.storage_key))).not.toBeNull();
	});
});

describe("deleting a mailbox is checked by its prefix (decision 13)", () => {
	it("finds nothing under the prefix afterwards: new keys, old keys and an object no row names", async () => {
		const gone = await oldMailbox("gone@example.com");
		expect(
			(await deliver(gone.address, withFile(gone.address, "New keys", "n.txt"))).threw,
		).toBeNull();
		// Old files, put there after the object learned its id: nothing has moved them.
		await oldFiles(gone, "gone-1", 2);
		const stray = newFileKey(gone.id);
		await bucket.put(stray, "named by no row");
		const prefix = `${gone.id}/`;
		expect((await bucket.list({ prefix })).objects.length).toBe(3);
		expect((await allKeys()).filter((key) => key.startsWith("attachments/gone-1/"))).toHaveLength(
			2,
		);
		expect((await as("owner").fetch(path(gone.address), { method: "DELETE" })).status).toBe(200);
		expect((await bucket.list({ prefix })).objects).toEqual([]);
		expect((await allKeys()).filter((key) => key.startsWith("attachments/gone-1/"))).toEqual([]);
	});
});

describe("the object keeps its own identity (decision 5)", () => {
	const send = async (address: string) => {
		const res = await as("owner").post(`${path(address)}/emails`, {
			to: "to@elsewhere.test",
			from: address,
			subject: "Hello",
			html: "<p>Hello</p>",
		});
		expect(res.status).toBe(202);
		return json<{ id: string }>(res);
	};

	it("sends nothing when its identity says another mailbox, and calls no send binding", async () => {
		for (const [n, change] of [
			[1, `UPDATE identity SET address = 'someone-else@example.com'`],
			[2, `UPDATE identity SET mailbox_id = 'mbx_00000000-0000-4000-8000-00000000dead'`],
			[3, `DELETE FROM identity`],
		] as const) {
			const box = await made(`who-${n}@example.com`);
			const fake = await fakeSender(box.address);
			const taken = await send(box.address);
			await inObject(box, (sql) => sql.exec(change));
			await age(box.address, HOUR);
			await wakeNow(box.address);
			expect(fake.calls, change).toHaveLength(0);
			expect((await submissionOf(box.address, taken.id))?.state, change).not.toBe("sent");
		}
	});

	it("an old object learns its address once from its name, and then sends as before", async () => {
		const box = await oldMailbox("learner@example.com");
		const fake = await fakeSender(box.address);
		expect(await rowsIn(box, `SELECT address FROM identity`)).toEqual([{ address: box.address }]);
		await send(box.address);
		await letLeave(box.address);
		expect(fake.calls).toHaveLength(1);
		const from = fake.calls[0]?.from;
		expect(typeof from === "string" ? from : from?.email).toBe(box.address);
	});

	it("an object whose identity was not written when it was made gets it at the next arrival and request", async () => {
		const box = await made("unnamed@example.com");
		const identityOf = () => rowsIn(box, `SELECT mailbox_id, address FROM identity`);
		const known = [{ mailbox_id: box.id, address: box.address }];
		await inObject(box, (sql) => sql.exec(`DELETE FROM identity`));
		expect((await deliver(box.address, plain(box.address, "Names it"))).threw).toBeNull();
		expect(await identityOf()).toEqual(known);
		// The guard tells it after the answer: wait for that, up to a bound.
		await inObject(box, (sql) => sql.exec(`DELETE FROM identity`));
		expect((await as("owner").fetch(`${path(box.address)}/emails`)).status).toBe(200);
		let seen: unknown = [];
		for (let turn = 0; turn < 50 && JSON.stringify(seen) !== JSON.stringify(known); turn++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
			seen = await identityOf();
		}
		expect(seen).toEqual(known);
	});

	it("an old object woken only for its alarm learns its address from its name, and its mail leaves", async () => {
		const box = await oldMailbox("waker@example.com");
		const taken = await send(box.address);
		// As if it had never learned it: the next wake is the alarm's alone.
		await inObject(box, (sql) => {
			sql.exec(`DELETE FROM identity`);
			sql.exec(`UPDATE submissions SET send_at = ?1`, new Date(Date.now() - 1000).toISOString());
		});
		await runInDurableObject(await objectAt(box), (_o, state) =>
			state.storage.setAlarm(Date.now() + HOUR),
		);
		await evictDurableObject(await objectAt(box));
		expect(await runDurableObjectAlarm(await objectAt(box))).toBe(true);
		expect(await rowsIn(box, `SELECT address FROM identity`)).toEqual([{ address: box.address }]);
		expect((await submissionOf(box.address, taken.id))?.state).toBe("sent");
	});
});

describe("the local runtime and a jurisdiction (the record's question, answered here)", () => {
	// Seen on 2026-11-30 with workerd 1.20261123.1: `jurisdiction()` throws in the local runtime.
	// So the other places are tried with namespaces of the test's in `test/unit/storage-names.test.ts`;
	// when the runtime implements it, this test fails and the place is tried here end to end.
	it("does not implement a jurisdiction locally: asking for one throws", () => {
		expect(() => real.MAILBOX.jurisdiction("eu")).toThrow(/not implemented in workerd/);
		expect(() => real.EMAIL_AGENT.jurisdiction("eu")).toThrow(/not implemented in workerd/);
	});

	it("never falls back to the plain namespace for an instance set up in a place", async () => {
		await record("eu");
		const res = await withPlace("eu", "/api/v1/mailboxes", {
			method: "POST",
			body: JSON.stringify({ email: "eu-desk@example.com", name: "EU" }),
		});
		// The object cannot be made here, so the request fails: no object is made outside the place.
		expect(res.status).toBe(500);
		const box = await mailboxName("eu-desk@example.com");
		expect(box.objectName).toBe(box.id);
		const plainOne = real.MAILBOX.get(real.MAILBOX.idFromName(box.id));
		const identity = await runInDurableObject(plainOne, (_o, state) => [
			...state.storage.sql.exec(`SELECT address FROM identity`),
		]);
		expect(identity).toEqual([]);
		expect((await deliver(box.address, plain(box.address, "Not here"), "eu")).threw).toBeInstanceOf(
			Error,
		);
		expect(await (await withPlace("eu", "/api/health")).json()).toMatchObject({ place: "eu" });
		await testEnv.DB.prepare(`delete from "mailboxes" where "id" = ?1`).bind(box.id).run();
		await record("none");
	});
});
