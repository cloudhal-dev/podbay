/**
 * A mailbox that fills up (ADR-0027, as ADR-0040 amends it; #119), in the Workers runtime.
 *
 * - First, what the steps rest on (ADR-0040, decision 6): whether the size the object reads goes
 *   down after a `DELETE`, and how many rows one message writes when it arrives and when it is
 *   deleted for good (decision 9). The numbers are in the run's report beside the test.
 * - B1: new mail is refused from 95 percent before the arrival's row, with one fixed reason, and
 *   so is mail whose row the database refuses as full; the handler throws for any other failure.
 * - B4 (S13): deleting for good works at a full mailbox, and the signal comes after it; moving to
 *   Trash, a read mark and a draft answer `MAILBOX_FULL` and change nothing; at 98 percent a write
 *   that adds data is refused and a move is taken.
 * - B4: `GET …/storage` to a member, 404 to anyone else; the instance's limit to whoever manages
 *   the instance, changed with fresh proof and written to the audit log.
 *
 * The size and the full database are made by the seam in `./full-helpers.ts`, which only tests
 * reach.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { MailboxStorage } from "../../modules/mail/shared/storage.ts";
import { STORAGE_METHODS } from "../../modules/mail/worker/agent/tools.ts";
import { MailboxDO } from "../../modules/mail/worker/durableObject/index.ts";
import { DELETING, READING } from "../../modules/mail/worker/durableObject/room.ts";
import { ADDS_DATA, NOT_WEIGHED } from "../../modules/mail/worker/routes/storage.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import { NOT_FRESH_CODE } from "../../packages/contract/fresh-proof.ts";
import { STORAGE_LIMITS } from "../../packages/contract/storage-limit.ts";
import {
	clearSeen,
	fill,
	makeRoom,
	PAGE_FULL_ERROR,
	seamOf,
	seen,
	sizeAt,
} from "./full-helpers.ts";
import {
	ageSessions,
	asked,
	createMailbox,
	json,
	mime,
	objectAt,
	request,
	seedMembership,
} from "./helpers.ts";
import { HANDLERS, READS } from "./live-methods.ts";
import {
	as,
	audited,
	deliver,
	ids,
	inMailbox,
	path,
	people,
	rows,
	signedInAgain,
} from "./rules-helpers.ts";

const GB = STORAGE_LIMITS.free;
const bucket = (env as unknown as { BUCKET: R2Bucket }).BUCKET;
/** The word every part of a test message carries, so a log line that held one would show it. */
const MARK = "FULLMARK";

let made = 0;
/** A mailbox of its own for a test, with the owner and a reader. */
async function mailbox(): Promise<{ address: string; base: string }> {
	made += 1;
	const address = `full${made}@example.com`;
	expect((await createMailbox(as("owner").cookie, address)).status).toBe(201);
	await seedMembership(address, ids.reader as string, "reader");
	return { address, base: path(address) };
}

const message = (to: string, subject: string) =>
	mime({ From: `Ada ${MARK} <ada@sender.test>`, To: to, Subject: `${subject} ${MARK}` }, MARK);

/** Messages put straight into the mailbox, each with an original in the bucket. */
async function seed(address: string, list: { id: string; place: string; body?: string }[]) {
	await inMailbox((sql) => {
		for (const one of list) {
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, read, starred, body, thread_id, raw_key)
				 VALUES (?1, ?2, ?3, 'ada@sender.test', ?4, ?5, 0, 0, ?6, ?1, ?7)`,
				one.id,
				one.place,
				`Seed ${one.id}`,
				address,
				new Date(Date.now() - 60_000).toISOString(),
				one.body ?? "x",
				`test-full/raw/${address}/${one.id}`,
			);
		}
	}, address);
	for (const one of list) await bucket.put(`test-full/raw/${address}/${one.id}`, "original");
}
const count = async (address: string, where = "1 = 1") =>
	Number(
		(await rows<{ n: number }>(`SELECT COUNT(*) AS n FROM emails WHERE ${where}`, address))[0]?.n,
	);
const mailCounter = async (address: string) =>
	Number(
		(await rows<{ value: string }>(`SELECT value FROM states WHERE kind = 'mail'`, address))[0]
			?.value,
	);
const inBucket = async (address: string, id: string) =>
	(await bucket.head(`test-full/raw/${address}/${id}`)) !== null;
const storageOf = async (who: string, address: string) => as(who).fetch(`${path(address)}/storage`);

/**
 * The environment of the handler with an index that cannot answer the instance's limit, as when
 * D1 is away for that one read; every other read of it answers.
 */
function limitUnreadable(): Record<string, unknown> {
	const db = (env as unknown as { DB: D1Database }).DB;
	const bound = <T extends object>(target: T, name: string | symbol) => {
		const value: unknown = Reflect.get(target, name, target);
		return typeof value === "function" ? value.bind(target) : value;
	};
	const failing = new Proxy(db, {
		get(target, name) {
			if (name !== "prepare") return bound(target, name);
			return (query: string) => {
				const statement = target.prepare(query);
				return new Proxy(statement, {
					get(inner, key) {
						if (key !== "bind") return bound(inner, key);
						return (...values: unknown[]) =>
							values[0] === "mailbox_storage_limit"
								? { first: () => Promise.reject(new Error("D1_ERROR: the index is away")) }
								: inner.bind(...values);
					},
				});
			};
		},
	});
	return { ...(env as unknown as Record<string, unknown>), DB: failing };
}

let logged: string[] = [];
beforeAll(async () => {
	await people();
});
afterEach(() => {
	vi.restoreAllMocks();
	logged = [];
});
/** Every line the log writes from now on. */
function watchLog() {
	for (const level of ["log", "warn", "error"] as const) {
		vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
			logged.push(args.map(String).join(" "));
		});
	}
}

describe("what the steps rest on (ADR-0040, decisions 6 and 9)", () => {
	it("the size the object reads goes down after messages are deleted for good", async (context) => {
		const { address } = await mailbox();
		const before = await inMailbox((_sql, storage) => storage.sql.databaseSize, address);
		const list = Array.from({ length: 200 }, (_, n) => ({
			id: `big-${n}`,
			place: "trash",
			body: `${n} `.repeat(10_000),
		}));
		await seed(address, list);
		const filled = await inMailbox((_sql, storage) => storage.sql.databaseSize, address);
		// Trash emptied for good, by the route a person uses.
		let more = true;
		while (more) {
			const res = await as("owner").post(`${path(address)}/folders/trash/empty`, {});
			expect(res.status).toBe(200);
			more = (await json<{ more: boolean }>(res)).more;
		}
		expect(await count(address)).toBe(0);
		const after = await inMailbox((_sql, storage) => storage.sql.databaseSize, address);
		await context.annotate?.(
			`databaseSize: ${before} bytes empty, ${filled} with 200 messages of about 60 kB, ${after} after they were deleted for good`,
		);
		expect(filled).toBeGreaterThan(before);
		expect(after).toBeLessThan(filled);
	});

	it("measures the rows one message writes when it arrives and when it is deleted for good", async (context) => {
		const { address } = await mailbox();
		await seamOf(address);
		await clearSeen(address);
		const arrived = await deliver(message(address, "Counted"), { to: address });
		expect(arrived.rejections).toEqual([]);
		const writing = await seen(address);
		const id = String(
			(
				await rows<{ id: string }>(`SELECT id FROM emails WHERE subject LIKE 'Counted%'`, address)
			)[0]?.id,
		);
		await clearSeen(address);
		expect(
			(await as("owner").fetch(`${path(address)}/emails/${id}`, { method: "DELETE" })).status,
		).toBe(204);
		const deleting = await seen(address);
		await context.annotate?.(
			`rows written: ${writing.written} for one plain message to arrive and be filed, ${deleting.written} to delete it for good and tell the open app`,
		);
		expect(writing.written).toBeGreaterThan(0);
		expect(deleting.written).toBeGreaterThan(0);
	});
});

describe("B1: new mail at a full mailbox (ADR-0027, decisions 7 to 9; ADR-0040, decisions 7 and 8)", () => {
	it("is taken at 94.9 percent", async () => {
		const { address } = await mailbox();
		await sizeAt(address, 94.9);
		const result = await deliver(message(address, "Taken"), { to: address });
		expect(result.rejections).toEqual([]);
		expect(result.threw).toBeNull();
		expect(await count(address, `subject LIKE 'Taken%'`)).toBe(1);
	});

	it("is refused at 95 percent with one fixed reason, before its row: nothing is left and nothing thrown", async () => {
		const { address } = await mailbox();
		await sizeAt(address, 95);
		watchLog();
		const result = await deliver(message(address, "Refused"), { to: address });
		expect(result.rejections).toEqual(["Mailbox full"]);
		expect(result.threw).toBeNull();
		expect(await rows(`SELECT id FROM arrivals`, address)).toEqual([]);
		expect(await count(address)).toBe(0);
		const mailboxId = (
			await env.DB.prepare(`select "id" from "mailboxes" where "address" = ?1`)
				.bind(address)
				.first<{
					id: string;
				}>()
		)?.id;
		expect((await bucket.list({ prefix: `${mailboxId}/` })).objects).toEqual([]);
		// Nothing of the message is in the reason or in the log.
		expect(logged.some((line) => line.includes("inbound.mailbox_full"))).toBe(true);
		for (const line of logged) {
			expect(line).not.toContain(MARK);
			expect(line).not.toContain("ada@sender.test");
		}
	});

	it("is refused under the instance's limit: the Free plan's assumed, the Paid plan's chosen", async () => {
		const { address } = await mailbox();
		await seamOf(address, { size: 2 * GB });
		expect((await deliver(message(address, "Over"), { to: address })).rejections).toEqual([
			"Mailbox full",
		]);
		await setLimit(STORAGE_LIMITS.paid);
		try {
			expect((await deliver(message(address, "Under"), { to: address })).rejections).toEqual([]);
			expect(await count(address)).toBe(1);
		} finally {
			await clearLimit();
		}
	});

	it("is refused the same way when the database refuses the arrival's row as full", async () => {
		const { address } = await mailbox();
		await sizeAt(address, 10);
		await fill(address);
		const result = await deliver(message(address, "Row refused"), { to: address });
		expect(result.rejections).toEqual(["Mailbox full"]);
		expect(result.threw).toBeNull();
		await makeRoom(address);
		expect(await rows(`SELECT id FROM arrivals`, address)).toEqual([]);
		expect(await count(address)).toBe(0);
	});

	it("is not refused for any other failure: the handler throws and nothing of the arrival is left", async () => {
		const { address } = await mailbox();
		await seamOf(address, { size: 1_000, failWith: "D1_ERROR: the database is busy" });
		const result = await deliver(message(address, "Other failure"), { to: address });
		expect(result.rejections).toEqual([]);
		expect(result.threw).not.toBeNull();
		await seamOf(address, { failWith: null });
		expect(await rows(`SELECT id FROM arrivals`, address)).toEqual([]);
		expect(await count(address)).toBe(0);
	});

	it("counts the arrivals begun and not filed yet: at 94 percent, two large ones waiting refuse the next", async () => {
		const { address } = await mailbox();
		await sizeAt(address, 94);
		// Two arrivals of the largest size, begun and never filed: each weighs a row's worth.
		await inMailbox((sql) => {
			for (const id of ["waiting-1", "waiting-2"]) {
				sql.exec(
					`INSERT INTO arrivals (id, raw_key, raw_size, envelope_from, started_at, attempts, ring_at)
					 VALUES (?1, ?2, ?3, 'ada@sender.test', ?4, 0, ?4)`,
					id,
					`test-full/raw/${address}/${id}`,
					25 * 1024 * 1024,
					new Date().toISOString(),
				);
			}
		}, address);
		expect((await deliver(message(address, "Behind two"), { to: address })).rejections).toEqual([
			"Mailbox full",
		]);
		await inMailbox((sql) => sql.exec(`DELETE FROM arrivals`), address);
		expect((await deliver(message(address, "Alone"), { to: address })).rejections).toEqual([]);
	});

	it("is not refused when the instance's limit cannot be read: the handler throws and nothing is stored", async () => {
		const { address } = await mailbox();
		await setLimit(STORAGE_LIMITS.paid);
		try {
			// Twice the Free plan's limit: weighed against 1 GB by a fallback, it would be refused for good.
			await seamOf(address, { size: 2 * GB });
			const result = await deliver(message(address, "Limit unread"), {
				to: address,
				env: limitUnreadable(),
			});
			expect(result.rejections).toEqual([]);
			expect(result.threw).not.toBeNull();
			expect(await rows(`SELECT id FROM arrivals`, address)).toEqual([]);
			expect(await count(address)).toBe(0);
			// Read again, the same message is taken.
			expect((await deliver(message(address, "Limit read"), { to: address })).rejections).toEqual(
				[],
			);
		} finally {
			await clearLimit();
		}
	});

	it("is not weighed when a Worker of an earlier version hands no limit: the row is written as before", async () => {
		const { address } = await mailbox();
		await sizeAt(address, 99);
		const stub = await objectAt(address);
		const old = stub as unknown as { beginArrival(arrival: unknown): Promise<unknown> };
		await old.beginArrival({
			id: "from-an-older-worker",
			raw_key: `test-full/raw/${address}/older`,
			raw_size: 10,
			envelope_from: "ada@sender.test",
		});
		expect(await rows(`SELECT id FROM arrivals`, address)).toEqual([
			{ id: "from-an-older-worker" },
		]);
		await inMailbox((sql) => sql.exec(`DELETE FROM arrivals`), address);
	});

	it("is refused without a write tried while the mailbox remembers a full error (ADR-0040, decision 4)", async () => {
		const { address } = await mailbox();
		await sizeAt(address, 10);
		await fill(address);
		expect((await deliver(message(address, "First"), { to: address })).rejections).toEqual([
			"Mailbox full",
		]);
		// The database has room again; the object does not know it for a minute.
		await seamOf(address, { failWith: null });
		await clearSeen(address);
		expect((await deliver(message(address, "Second"), { to: address })).rejections).toEqual([
			"Mailbox full",
		]);
		const { statements } = await seen(address);
		for (const statement of statements) expect(statement.trim()).toMatch(/^select\b/i);
		await makeRoom(address);
		expect((await deliver(message(address, "Third"), { to: address })).rejections).toEqual([]);
	});
});

describe("B4 (S13): a person at a full mailbox (ADR-0040, decisions 2 to 6)", () => {
	it("at 98 percent: a draft is refused with MAILBOX_FULL and changes nothing; a move and a read mark are taken", async () => {
		const { address, base } = await mailbox();
		await seed(address, [{ id: "m-98", place: "inbox" }]);
		await sizeAt(address, 98);
		const draft = await as("owner").post(`${base}/drafts`, { to: "to@elsewhere.test", body: "x" });
		expect(draft.status).toBe(409);
		expect(await json(draft)).toEqual({ error: "This mailbox is full", code: "MAILBOX_FULL" });
		expect(await count(address, `folder_id = 'draft'`)).toBe(0);
		expect((await as("owner").post(`${base}/emails/m-98/move`, { folderId: "trash" })).status).toBe(
			200,
		);
		const read = await as("owner").fetch(`${base}/emails/m-98`, {
			method: "PUT",
			body: JSON.stringify({ read: true }),
		});
		expect(read.status).toBe(200);
	});

	it("at 97.9 percent and at 95 percent a draft is taken", async () => {
		const { address, base } = await mailbox();
		for (const percent of [97.9, 95]) {
			await sizeAt(address, percent);
			const draft = await as("owner").post(`${base}/drafts`, {
				to: "to@elsewhere.test",
				body: "x",
			});
			expect(draft.status, String(percent)).toBe(201);
		}
	});

	it("at 98 percent every route that adds data is refused before it reaches the mailbox", async () => {
		// The automatic reply needs fresh proof, which the guard asks before the size is weighed.
		await signedInAgain("owner");
		const { address, base } = await mailbox();
		await sizeAt(address, 98);
		for (const [method, route] of ADDS_DATA) {
			const url = route
				.replace("/api/v1/mailboxes/:mailboxId", base)
				.replace(/:[a-zA-Z]+/g, "nothing");
			const res = await as("owner").fetch(url, { method, body: "{}" });
			expect(res.status, `${method} ${route}`).toBe(409);
			expect((await json<{ code: string }>(res)).code).toBe("MAILBOX_FULL");
		}
	});

	it("at 100 percent: one message deleted for good from the Inbox, its rows and its original gone", async () => {
		const { address, base } = await mailbox();
		await seed(address, [{ id: "in-1", place: "inbox" }]);
		await seamOf(address, { size: GB });
		await fill(address);
		const res = await as("owner").fetch(`${base}/emails/in-1`, { method: "DELETE" });
		expect(res.status).toBe(204);
		await makeRoom(address);
		expect(await count(address)).toBe(0);
		expect(await inBucket(address, "in-1")).toBe(false);
	});

	it("at 100 percent: Trash and Spam emptied, and ticked lines of Spam deleted, all answered as done", async () => {
		const { address, base } = await mailbox();
		await seed(address, [
			{ id: "t-1", place: "trash" },
			{ id: "t-2", place: "trash" },
			{ id: "s-1", place: "spam" },
			{ id: "s-2", place: "spam" },
			{ id: "s-3", place: "spam" },
		]);
		await seamOf(address, { size: GB });
		await fill(address);
		const ticked = await as("owner").post(`${base}/folders/spam/empty`, {
			ids: ["s-1"],
			unit: "message",
		});
		expect(ticked.status).toBe(200);
		expect((await json<{ deleted: number }>(ticked)).deleted).toBe(1);
		for (const place of ["trash", "spam"]) {
			const res = await as("owner").post(`${base}/folders/${place}/empty`, {});
			expect(res.status, place).toBe(200);
		}
		await makeRoom(address);
		expect(await count(address)).toBe(0);
		for (const id of ["t-1", "t-2", "s-1", "s-2", "s-3"])
			expect(await inBucket(address, id)).toBe(false);
	});

	it("at 100 percent: the signal after a delete fails, and the delete is still done and answered as done", async () => {
		const { address, base } = await mailbox();
		await seed(address, [{ id: "sig-1", place: "inbox" }]);
		const counter = await mailCounter(address);
		await fill(address);
		watchLog();
		const res = await as("owner").fetch(`${base}/emails/sig-1`, { method: "DELETE" });
		expect(res.status).toBe(204);
		expect(logged.some((line) => line.includes("mail.signal_failed"))).toBe(true);
		await makeRoom(address);
		expect(await count(address)).toBe(0);
		// The counter did not move: the signal was the call that failed.
		expect(await mailCounter(address)).toBe(counter);
	});

	it("the delete's own call sends nothing but SELECT and DELETE; the counter moves in the call after it", async () => {
		const { address } = await mailbox();
		await seed(address, [{ id: "own-1", place: "inbox" }]);
		const counter = await mailCounter(address);
		await seamOf(address);
		await clearSeen(address);
		const stub = await objectAt(address);
		expect(await stub.deleteEmail("own-1")).not.toBeNull();
		for (const statement of (await seen(address)).statements) {
			expect(statement.trim(), statement).toMatch(/^(select|delete)\b/i);
		}
		expect(await mailCounter(address)).toBe(counter);
		await stub.mailChanged();
		expect(await mailCounter(address)).toBe(counter + 1);
	});

	it("at 98 percent a draft written by the mailbox's assistant or a program is refused too, whatever asked", async () => {
		const { address } = await mailbox();
		await sizeAt(address, 98);
		const stub = await objectAt(address);
		const draft = {
			id: "by-a-program",
			subject: "Written by a program",
			sender: address,
			recipient: "to@elsewhere.test",
			date: new Date().toISOString(),
			body: "x",
		};
		// An answer of the object is awaited whole: a refusal is read from it, never left in flight.
		const refusalOf = (call: Promise<unknown>) =>
			call.then(
				() => null,
				(error: unknown) => (error instanceof Error ? error.message : String(error)),
			);
		expect(await refusalOf(stub.createEmail("draft", draft, [], GB))).toMatch(/^MAILBOX_FULL:/);
		expect(
			await refusalOf(
				stub.saveDraft(
					"by-a-program",
					{ ...draft, cc: null, bcc: null, recipient_names: null, thread_id: null },
					GB,
				),
			),
		).toMatch(/^MAILBOX_FULL:/);
		expect(await count(address)).toBe(0);
		// The refusal is not the full error: nothing is remembered, and below 98 percent it is taken.
		await sizeAt(address, 50);
		expect(await refusalOf(stub.createEmail("draft", draft, [], GB))).toBeNull();
	});

	it("a delete for good that found nothing to delete does not make the mailbox forget a full error", async () => {
		const { address, base } = await mailbox();
		await seed(address, [{ id: "kept-1", place: "inbox" }]);
		await sizeAt(address, 10);
		await fill(address);
		expect(
			(await as("owner").post(`${base}/emails/kept-1/move`, { folderId: "trash" })).status,
		).toBe(409);
		await seamOf(address, { failWith: null });
		const stub = await objectAt(address);
		expect(await stub.deleteEmail("no-such-message")).toBeNull();
		expect((await json<MailboxStorage>(await storageOf("reader", address))).state).toBe("full");
		expect(await stub.deleteEmail("kept-1")).not.toBeNull();
		expect((await json<MailboxStorage>(await storageOf("reader", address))).state).toBe("ok");
	});

	it("at 100 percent: moving to Trash, a read mark and a draft answer MAILBOX_FULL and change nothing", async () => {
		const { address, base } = await mailbox();
		await seed(address, [{ id: "stay-1", place: "inbox" }]);
		await seamOf(address, { size: 50 });
		await fill(address);
		const moved = await as("owner").post(`${base}/emails/stay-1/move`, { folderId: "trash" });
		expect(moved.status).toBe(409);
		expect((await json<{ code: string }>(moved)).code).toBe("MAILBOX_FULL");
		const read = await as("owner").fetch(`${base}/emails/stay-1`, {
			method: "PUT",
			body: JSON.stringify({ read: true }),
		});
		expect(read.status).toBe(409);
		const draft = await as("owner").post(`${base}/drafts`, { to: "to@elsewhere.test", body: "x" });
		expect(draft.status).toBe(409);
		await makeRoom(address);
		expect(await rows(`SELECT folder_id, read FROM emails`, address)).toEqual([
			{ folder_id: "inbox", read: 0 },
		]);
	});
});

describe("B4: who sees how full a mailbox is (ADR-0027, decision 10)", () => {
	it("a member is answered the size the object read, the limit and the state", async () => {
		const { address } = await mailbox();
		const steps: [number, MailboxStorage["state"]][] = [
			[10, "ok"],
			[80, "warn"],
			[95, "refusing"],
			[98, "refusing"],
			[100, "full"],
		];
		for (const [percent, state] of steps) {
			await sizeAt(address, percent);
			const res = await storageOf("reader", address);
			expect(res.status).toBe(200);
			expect(await json<MailboxStorage>(res)).toEqual({
				used: Math.floor((GB * percent) / 100),
				limit: GB,
				assumed: true,
				state,
				files: 0,
			});
		}
	});

	it("is full, whatever the size, while the mailbox remembers a full error", async () => {
		const { address, base } = await mailbox();
		await seed(address, [{ id: "r-1", place: "inbox" }]);
		await sizeAt(address, 10);
		await fill(address);
		expect((await as("owner").post(`${base}/emails/r-1/move`, { folderId: "trash" })).status).toBe(
			409,
		);
		await seamOf(address, { failWith: null });
		expect((await json<MailboxStorage>(await storageOf("reader", address))).state).toBe("full");
		await makeRoom(address);
		expect((await json<MailboxStorage>(await storageOf("reader", address))).state).toBe("ok");
	});

	it("is not found to someone without a membership, whatever they manage, and to nobody signed in", async () => {
		const { address } = await mailbox();
		expect((await storageOf("outsider", address)).status).toBe(404);
		expect((await storageOf("admin", address)).status).toBe(404);
		expect((await request(`${path(address)}/storage`)).status).toBe(401);
		// The figures carry the same object, to the same people.
		expect((await as("admin").fetch(`${path(address)}/figures`)).status).toBe(404);
		const figures = await json<{ storage: MailboxStorage }>(
			await as("reader").fetch(`${path(address)}/figures`),
		);
		expect(Object.keys(figures.storage).sort()).toEqual([
			"assumed",
			"files",
			"limit",
			"state",
			"used",
		]);
	});

	it("is read under mailbox.read, and no program's key reaches the reading", () => {
		const entry = ROUTE_TABLE.find(
			(route) => route.method === "GET" && route.path === "/api/v1/mailboxes/:mailboxId/storage",
		);
		expect(entry?.right).toBe("mailbox.read");
		expect([...STORAGE_METHODS]).toEqual(["room", "bucketBytes", "indexSizes"]);
	});
});

const LIMIT = "/api/v1/instance/storage-limit";
async function setLimit(limit: number) {
	const owner = await signedInAgain("owner");
	expect(
		(await owner.fetch(LIMIT, { method: "PUT", body: JSON.stringify({ limit }) })).status,
	).toBe(200);
}
async function clearLimit() {
	await env.DB.prepare(
		`delete from "instance_settings" where "key" = 'mailbox_storage_limit'`,
	).run();
}

describe("B4: the instance's limit (ADR-0027, decision 4)", () => {
	it("is read and changed by whoever manages the instance, with fresh proof, and written to the audit log", async () => {
		const admin = await signedInAgain("admin");
		expect(await json(await admin.fetch(LIMIT))).toEqual({ limit: GB, assumed: true });
		const put = await admin.fetch(LIMIT, {
			method: "PUT",
			body: JSON.stringify({ limit: STORAGE_LIMITS.paid }),
		});
		expect(put.status).toBe(200);
		expect(await json(await admin.fetch(LIMIT))).toEqual({
			limit: STORAGE_LIMITS.paid,
			assumed: false,
		});
		const audit = await audited("instance.storage_limit_changed");
		expect(audit.at(-1)).toMatchObject({ actor_user_id: ids.admin, target: null });
		expect(JSON.parse(audit.at(-1)?.detail ?? "{}")).toEqual({ limit: STORAGE_LIMITS.paid });
		const log = await json<{ rows: { action: string; detail: { storageLimit?: number } }[] }>(
			await admin.post("/api/v1/audit", asked("action=instance.storage_limit_changed")),
		);
		expect(log.rows[0]?.detail).toEqual({ storageLimit: STORAGE_LIMITS.paid });
		const { address } = await mailbox();
		expect((await json<MailboxStorage>(await storageOf("reader", address))).limit).toBe(
			STORAGE_LIMITS.paid,
		);
		await clearLimit();
	});

	it("is refused to a member of the instance, and its change to a session without fresh proof", async () => {
		const changes = (await audited("instance.storage_limit_changed")).length;
		const sender = await signedInAgain("sender");
		expect((await sender.fetch(LIMIT)).status).toBe(403);
		expect(
			(await sender.fetch(LIMIT, { method: "PUT", body: JSON.stringify({ limit: GB }) })).status,
		).toBe(403);
		const admin = await signedInAgain("admin");
		await ageSessions(ids.admin as string, 30);
		admin.forget("session_data");
		const stale = await admin.fetch(LIMIT, { method: "PUT", body: JSON.stringify({ limit: GB }) });
		expect(stale.status).toBe(403);
		expect((await json<{ code: string }>(stale)).code).toBe(NOT_FRESH_CODE);
		expect(await audited("instance.storage_limit_changed")).toHaveLength(changes);
		expect((await request(LIMIT)).status).toBe(401);
	});

	it.each([
		["a gibibyte", { limit: 1_073_741_824 }],
		["the digits as text", { limit: "1000000000" }],
		["another key beside it", { limit: GB, plan: "free" }],
		["nothing", {}],
	])("refuses %s and changes nothing", async (_what, body) => {
		const admin = await signedInAgain("admin");
		const res = await admin.fetch(LIMIT, { method: "PUT", body: JSON.stringify(body) });
		expect(res.status).toBe(400);
		expect(await json(await admin.fetch(LIMIT))).toEqual({ limit: GB, assumed: true });
	});
});

describe("the lists these controls rest on", () => {
	it("every method of the mailbox object reads, deletes for good, or is refused while full", () => {
		// The reads of the signal's list (the reading of the size among them), and the connection.
		expect([...READING].sort()).toEqual([...READS, ...HANDLERS].sort());
		expect([...DELETING].sort()).toEqual(["deleteEmail", "emptyBatch", "purge"]);
		const methods = Object.getOwnPropertyNames(MailboxDO.prototype).filter(
			(name) => name !== "constructor",
		);
		for (const name of [...READING, ...DELETING]) expect(methods, name).toContain(name);
	});

	it("the routes that add data are the record's: drafts, sending, labels, filters and settings", () => {
		expect(
			ADDS_DATA.map(
				([method, route]) => `${method} ${route.replace("/api/v1/mailboxes/:mailboxId", "")}`,
			),
		).toEqual([
			"POST /emails",
			"POST /drafts",
			"PUT /drafts/:draftId",
			"POST /drafts/:draftId/attachments",
			"POST /drafts/:draftId/attachments/copy",
			"POST /emails/:id/reply",
			"POST /emails/:id/forward",
			"POST /labels",
			"PUT /emails/:emailId/labels",
			"PUT /rules",
			"POST /blocked-senders",
			"PUT /auto-reply",
			"POST /image-senders",
			"POST /trusted-senders",
		]);
		for (const [method, route] of ADDS_DATA) {
			expect(
				ROUTE_TABLE.some((entry) => entry.method === method && entry.path === route),
				`${method} ${route}`,
			).toBe(true);
		}
	});

	it("every route of one mailbox that writes is weighed or named as not weighed, with why", () => {
		const writing = ROUTE_TABLE.filter(
			(route) =>
				(route.method === "POST" || route.method === "PUT") &&
				route.path.startsWith("/api/v1/mailboxes/:mailboxId"),
		).map((route) => `${route.method} ${route.path}`);
		const weighed = ADDS_DATA.map(([method, route]) => `${method} ${route}`);
		for (const route of writing) {
			const placed = weighed.includes(route) || route in NOT_WEIGHED;
			expect(placed, `${route} is weighed or named in NOT_WEIGHED`).toBe(true);
		}
		for (const route of Object.keys(NOT_WEIGHED)) {
			expect(weighed, route).not.toContain(route);
			expect(writing, `${route} is a route of the table`).toContain(route);
		}
	});

	it("the page's full error is what the seam throws", () => {
		expect(PAGE_FULL_ERROR).toBe("database or disk is full: SQLITE_FULL");
	});
});
