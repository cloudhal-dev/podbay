// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3, ADR-0030: inbound mail is filed from a queue, and the mailbox keeps the record of what
 * waits. Each row of the record's security table has its tests here:
 *
 * - B1: after the original is stored the `email` handler neither throws nor rejects, also when
 *   the queue refuses; the arrival then has its time to ring, the alarm is set, and nothing was
 *   parsed in the handler; the same pointer three times, also at once, makes one message, runs
 *   a filter once and owes one automatic reply; a message that stopped the parser is filed as
 *   `interrupted` at its second attempt;
 * - B8: a message that is not exactly a pointer, and a pointer to an arrival nobody has, are
 *   acknowledged and change nothing; a pointer to mailbox A's arrival sent as mailbox B files
 *   nothing in either; nothing the mailbox sends holds an address, a subject or a key;
 * - B4: `GET …/arrivals` answers two fields to whoever reads the mailbox, 404 to a non-member
 *   and to a manager without a membership, 401 without a session;
 * - B4 (S13): after a mailbox is deleted with an arrival waiting, neither the consumer nor the
 *   alarm leaves a row or an object, nor writes into a mailbox made again at the address.
 *
 * And what the local runtime does when the handler sends to the real local queue, recorded.
 */
import {
	createExecutionContext,
	env,
	runDurableObjectAlarm,
	runInDurableObject,
	waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker from "../../apps/podbay/workers/app.ts";
import {
	ARRIVAL_STALE_MS,
	CLAIM_LEASE_MS,
} from "../../modules/mail/worker/durableObject/originals.ts";
import { RETRY_SECONDS_PER_ATTEMPT } from "../../modules/mail/worker/filing.ts";
import {
	type ArrivalPointer,
	arrivalPointer,
} from "../../modules/mail/worker/lib/inbound-pointer.ts";
import { aMailboxThatAnswers, answered, on } from "./auto-reply-helpers.ts";
import { Browser, createMailbox, inbound, json, mailboxName, mime, objectAt } from "./helpers.ts";
import { stoppedAt } from "./original-helpers.ts";
import { consume, holdQueue, waitingPointers } from "./queue-helpers.ts";
import { as, DESK, deliver, inMailbox, M, path, rows, signedInAgain } from "./rules-helpers.ts";
import { letLeave, MINUTE } from "./sending-helpers.ts";

aMailboxThatAnswers();

type TestEnv = Parameters<typeof worker.email>[1];
const real = env as unknown as TestEnv;

/** A message for the desk, as a sender writes it. */
const letter = (subject: string, body = "Hello") =>
	mime({ From: "Ada <ada@sender.test>", To: DESK, Subject: subject }, body);

/** The handler alone, as the platform calls it: no consumer runs. */
async function handlerOnly(to: string, raw: string, from = "ada@sender.test") {
	const { message, rejections } = inbound(to, raw, { from });
	const ctx = createExecutionContext();
	let threw: unknown = null;
	try {
		await worker.email(message, real, ctx);
	} catch (error) {
		threw = error;
	}
	await waitOnExecutionContext(ctx);
	return { rejections, threw };
}

const count = async (table: string, where = "1 = 1", mailbox = DESK) =>
	Number((await rows(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, mailbox))[0]?.n);

describe("B1: the handler stores, the consumer files", () => {
	it("answers the sending server once the original is stored, and parses nothing itself", async () => {
		const queue = await holdQueue(DESK);
		queue.take();
		const messages = await count("emails");
		expect(await handlerOnly(DESK, letter("Stored, not filed"))).toEqual({
			rejections: [],
			threw: null,
		});
		// Nothing was parsed or filed: the arrival waits, with its pointer in the queue.
		expect(await count("emails")).toBe(messages);
		const [arrival] = await rows(`SELECT * FROM arrivals`);
		expect(arrival?.attempts).toBe(0);
		const sent = queue.take();
		expect(sent).toEqual([arrivalPointer((await mailboxName(DESK)).id, String(arrival?.id))]);
		// The consumer files it, with what the handler was told by the platform.
		const result = await consume(sent);
		expect(result.explicitAcks).toHaveLength(1);
		expect(result.retryMessages).toEqual([]);
		expect(await count("emails", "subject = 'Stored, not filed'")).toBe(1);
		expect(await count("arrivals")).toBe(0);
	});

	it("neither throws nor rejects when the queue refuses: the arrival keeps its time and the alarm is set", async () => {
		const queue = await holdQueue(DESK);
		queue.take();
		queue.refuse = true;
		try {
			const before = Date.now();
			expect(await handlerOnly(DESK, letter("The queue said no"))).toEqual({
				rejections: [],
				threw: null,
			});
			expect(queue.refused).toBeGreaterThan(0);
			const [arrival] = await rows(`SELECT * FROM arrivals`);
			const ringAt = Date.parse(String(arrival?.ring_at));
			expect(ringAt).toBeGreaterThanOrEqual(before + ARRIVAL_STALE_MS);
			const alarm = await runInDurableObject(await objectAt(DESK), (_o, state) =>
				state.storage.getAlarm(),
			);
			expect(alarm).not.toBeNull();
			expect(alarm ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(ringAt);
			expect(await count("emails", "subject = 'The queue said no'")).toBe(0);
		} finally {
			queue.refuse = false;
		}
		// When its time comes the alarm rings again, and the consumer files it.
		await inMailbox((sql) =>
			sql.exec(`UPDATE arrivals SET ring_at = ?1`, new Date(Date.now() - MINUTE).toISOString()),
		);
		await runInDurableObject(await objectAt(DESK), (_o, state) =>
			state.storage.setAlarm(Date.now() + 60 * MINUTE),
		);
		expect(await runDurableObjectAlarm(await objectAt(DESK))).toBe(true);
		const rung = queue.take();
		expect(rung).toHaveLength(1);
		// Ringing moved its time on: the next run does not ring it again at once.
		const [after] = await rows(`SELECT ring_at FROM arrivals`);
		expect(Date.parse(String(after?.ring_at))).toBeGreaterThan(
			Date.now() + ARRIVAL_STALE_MS - MINUTE,
		);
		await consume(rung);
		expect(await count("emails", "subject = 'The queue said no'")).toBe(1);
		expect(await count("arrivals")).toBe(0);
	});

	it("files the same pointer once, delivered three times and three at once: one message, one filter, one reply", async () => {
		await on();
		const made = await as("owner").post(`${M}/labels`, { name: "Once" });
		expect(made.status).toBe(201);
		const { id: label } = await json<{ id: string }>(made);
		const owner = await signedInAgain("owner");
		const rules = await owner.fetch(`${M}/rules`, {
			method: "PUT",
			body: JSON.stringify({
				rules: [
					{ conditions: { subject: "duplicated" }, actions: { star: true, labels: [label] } },
				],
			}),
		});
		expect(rules.status).toBe(200);

		for (const [name, together] of [
			["one after another", false],
			["at once", true],
		] as const) {
			const queue = await holdQueue(DESK);
			queue.take();
			const subject = `Duplicated ${name}`;
			await handlerOnly(DESK, letter(subject), `${name.replaceAll(" ", "-")}@sender.test`);
			const [pointer] = queue.take();
			if (together) {
				await Promise.all([consume([pointer]), consume([pointer]), consume([pointer])]);
			} else {
				for (let n = 0; n < 3; n++) await consume([pointer]);
			}
			const filed = await rows(
				`SELECT id, starred, unparsed FROM emails WHERE subject = ?1`,
				DESK,
				subject,
			);
			expect(filed, name).toHaveLength(1);
			expect(filed[0], name).toMatchObject({ starred: 1, unparsed: null });
			expect(await count("email_labels", `email_id = '${filed[0]?.id}'`), name).toBe(1);
			expect(await count("arrivals"), name).toBe(0);
		}
		await letLeave(DESK);
		// Each sender is answered once.
		expect([...answered()].sort()).toEqual([
			"at-once@sender.test",
			"one-after-another@sender.test",
		]);
	});

	it("retries a message whose filing stopped, and files it as interrupted at its second attempt", async () => {
		const queue = await holdQueue(DESK);
		queue.take();
		await handlerOnly(DESK, letter("Stopped while filed"));
		const [pointer] = queue.take();
		// The first attempt reached the parser and stopped before the message was filed.
		const first = await consume([pointer], stoppedAt("fileArrival"));
		expect(first.explicitAcks).toEqual([]);
		expect(first.retryMessages).toEqual([{ msgId: expect.any(String) }]);
		expect(first.delays).toEqual([
			{ msgId: expect.any(String), delaySeconds: RETRY_SECONDS_PER_ATTEMPT },
		]);
		expect((await rows(`SELECT attempts FROM arrivals`))[0]?.attempts).toBe(1);
		// Delivered again while the claim holds, it does nothing.
		await consume([pointer], real, 2);
		expect(await count("emails", "subject = 'Stopped while filed'")).toBe(0);
		// After the claim is over, the next attempt does not give it to the parser again.
		await inMailbox((sql) =>
			sql.exec(
				`UPDATE arrivals SET claimed_at = ?1`,
				new Date(Date.now() - CLAIM_LEASE_MS - MINUTE).toISOString(),
			),
		);
		await consume([pointer], real, 3);
		const [row] = await rows(
			`SELECT subject, unparsed, sender FROM emails WHERE unparsed = 'interrupted'`,
		);
		expect(row).toMatchObject({ subject: "", unparsed: "interrupted", sender: "ada@sender.test" });
		expect(await count("arrivals")).toBe(0);
	});
});

describe("B8: the queue's messages", () => {
	it("acknowledges what is not exactly a pointer, and a pointer nobody has, and changes nothing", async () => {
		const mailbox = (await mailboxName(DESK)).id;
		const arrival = "00000000-0000-4000-8000-00000000abcd";
		const good = arrivalPointer(mailbox, arrival);
		const bodies: unknown[] = [
			{ ...good, mailbox: DESK },
			{ ...good, address: "ada@sender.test" },
			{ ...good, subject: "Hello" },
			{ ...good, v: 2 },
			{ ...good, kind: "event" },
			{ ...good, mailbox: "mbx_not-a-uuid" },
			{ ...good, arrival: "../../raw/x" },
			"a string",
			null,
			[good],
			// The right shape, naming an arrival that is not there.
			good,
			arrivalPointer("mbx_00000000-0000-4000-8000-000000000000", arrival),
		];
		const emails = await count("emails");
		const arrivals = await count("arrivals");
		const written: string[] = [];
		const keep = (...values: unknown[]) => {
			written.push(values.map(String).join(" "));
		};
		const spies = [
			vi.spyOn(console, "log").mockImplementation(keep),
			vi.spyOn(console, "warn").mockImplementation(keep),
			vi.spyOn(console, "error").mockImplementation(keep),
		];
		let result: Awaited<ReturnType<typeof consume>>;
		try {
			result = await consume(bodies);
		} finally {
			for (const spy of spies) spy.mockRestore();
		}
		expect(result.explicitAcks).toHaveLength(bodies.length);
		expect(result.retryMessages).toEqual([]);
		expect(await count("emails")).toBe(emails);
		expect(await count("arrivals")).toBe(arrivals);
		// Counted, never shown: nothing of what the messages held is in the log.
		const refused = written
			.filter((line) => line.startsWith("{"))
			.map((line) => JSON.parse(line) as { event?: string; count?: number })
			.find((line) => line.event === "inbound.queue_refused");
		expect(refused?.count).toBe(10);
		for (const line of written) {
			expect(line).not.toContain("Hello");
			expect(line).not.toContain("raw/x");
			expect(line).not.toContain("@");
		}
	});

	it("files nothing when a pointer names one mailbox's arrival as another's", async () => {
		const OTHER_DESK = "other-desk@example.com";
		expect((await createMailbox(as("owner").cookie, OTHER_DESK)).status).toBe(201);
		const queue = await holdQueue(DESK);
		queue.take();
		await handlerOnly(DESK, letter("Belongs to the desk"));
		const [waiting] = queue.take() as ArrivalPointer[];
		const other = (await mailboxName(OTHER_DESK)).id;
		const result = await consume([{ ...waiting, mailbox: other }]);
		expect(result.explicitAcks).toHaveLength(1);
		expect(await count("emails", "1 = 1", OTHER_DESK)).toBe(0);
		expect(await count("arrivals", "1 = 1", OTHER_DESK)).toBe(0);
		// The desk's arrival is untouched: not filed, not claimed.
		expect(await count("emails", "subject = 'Belongs to the desk'")).toBe(0);
		expect(
			(await rows(`SELECT attempts FROM arrivals WHERE id = ?1`, DESK, String(waiting?.arrival)))[0]
				?.attempts,
		).toBe(0);
		await consume([waiting]);
		expect(await count("emails", "subject = 'Belongs to the desk'")).toBe(1);
	});

	it("sends a pointer and nothing else: no address, no subject, no key", async () => {
		const queue = await holdQueue(DESK);
		queue.take();
		await handlerOnly(DESK, letter("A subject nobody may read"), "secret-sender@sender.test");
		const raw = String((await rows(`SELECT raw_key FROM arrivals`))[0]?.raw_key);
		const all = [...queue.sent];
		const [sent] = queue.take();
		expect(Object.keys(sent as object).sort()).toEqual(["arrival", "kind", "mailbox", "v"]);
		const text = JSON.stringify(sent);
		expect(text).not.toContain("@");
		expect(text).not.toContain("subject nobody");
		expect(text).not.toContain(raw);
		expect(text).not.toContain(raw.split("/").at(-1));
		// In the default format, which the dashboard can show: so it holds nothing to show.
		expect(all[0]?.options).toEqual({ contentType: "json" });
		await consume([sent]);
	});
});

describe("B4: what waits, for the people of the mailbox", () => {
	it("answers how many wait and since when, and nothing else, to whoever reads the mailbox", async () => {
		await holdQueue(DESK);
		// Nothing else waits: what an earlier test left is filed first.
		for (const pointer of await waitingPointers(DESK)) await consume([pointer]);
		await handlerOnly(DESK, letter("Waits a while"));
		const fresh = await json<Record<string, unknown>>(await as("reader").fetch(`${M}/arrivals`));
		// Fifteen minutes are given before an arrival counts as waiting.
		expect(fresh).toEqual({ waiting: 0, oldest: null });
		const since = new Date(Date.now() - 20 * MINUTE).toISOString();
		await inMailbox((sql) => sql.exec(`UPDATE arrivals SET started_at = ?1`, since));
		for (const who of ["owner", "sender", "reader"]) {
			const res = await as(who).fetch(`${M}/arrivals`);
			expect(res.status, who).toBe(200);
			expect(await json(res), who).toEqual({ waiting: 1, oldest: since });
		}
		for (const pointer of await waitingPointers(DESK)) await consume([pointer]);
		expect(await json(await as("owner").fetch(`${M}/arrivals`))).toEqual({
			waiting: 0,
			oldest: null,
		});
	});

	it("tells a non-member and a manager without a membership nothing, and asks for a session", async () => {
		for (const who of ["outsider", "admin"]) {
			expect((await as(who).fetch(`${M}/arrivals`)).status, who).toBe(404);
		}
		expect((await new Browser().fetch(`${M}/arrivals`)).status).toBe(401);
	});
});

describe("B4 (S13): a mailbox deleted with an arrival waiting", () => {
	it("leaves no row and no object, and nothing is written into a mailbox made again at the address", async () => {
		const GONE = "gone-arrivals@example.com";
		expect((await createMailbox(as("owner").cookie, GONE)).status).toBe(201);
		const before = await mailboxName(GONE);
		// The handler is stopped after the bytes are stored and before the mailbox is told.
		expect(
			await deliver(letter("Waits as the mailbox goes"), {
				to: GONE,
				env: stoppedAt("arrived") as never,
			}),
		).toEqual({
			rejections: [],
			threw: null,
		});
		const [pointer] = await waitingPointers(GONE);
		const bucket = (env as unknown as { BUCKET: R2Bucket }).BUCKET;
		expect((await bucket.list({ prefix: `${before.id}/` })).objects).toHaveLength(1);

		const owner = await signedInAgain("owner");
		expect((await owner.fetch(path(GONE), { method: "DELETE" })).status).toBe(200);
		expect((await bucket.list({ prefix: `${before.id}/` })).objects).toEqual([]);
		// The old object: no arrival, and no alarm to ring for one.
		const old = await objectAt(before);
		expect(
			await runInDurableObject(old, async (_o, state) => ({
				arrivals: [...state.storage.sql.exec(`SELECT id FROM arrivals`)].length,
				alarm: await state.storage.getAlarm(),
			})),
		).toEqual({ arrivals: 0, alarm: null });

		// The pointer still in the queue names a mailbox that is not in the index: acknowledged.
		expect((await consume([pointer])).explicitAcks).toHaveLength(1);
		expect((await createMailbox(as("owner").cookie, GONE)).status).toBe(201);
		const again = await mailboxName(GONE);
		expect(again.id).not.toBe(before.id);
		expect((await consume([pointer])).explicitAcks).toHaveLength(1);
		expect(await count("emails", "1 = 1", GONE)).toBe(0);
		expect(await count("arrivals", "1 = 1", GONE)).toBe(0);
		expect((await bucket.list({ prefix: `${before.id}/` })).objects).toEqual([]);
	});
});

describe("the local runtime and the real local queue", () => {
	// Seen on 2026-11-30 with @cloudflare/vitest-plugin 1.9.2 and workerd 1.20261123.1: the local
	// runtime gives what the mailbox object sends to INBOUND to this Worker's `queue()` handler by
	// itself, at once (the whole test took 121 ms). The design does not rest on it (ADR-0030,
	// decision 12): every other test hands the pointers to the consumer itself. This test fails
	// when the local runtime stops doing so, and then the browser tests' mail waits for its ring.
	it("is run by the local runtime: what the mailbox sends to the configured queue is filed by itself", async () => {
		const LOCAL = "local-queue@example.com";
		expect((await createMailbox(as("owner").cookie, LOCAL)).status).toBe(201);
		// No queue of the tests here: the mailbox object sends to the binding of wrangler.jsonc.
		await handlerOnly(
			LOCAL,
			mime({ From: "ada@sender.test", To: LOCAL, Subject: "Through the local queue" }),
		);
		let filed = 0;
		for (let wait = 0; wait < 30 && filed === 0; wait++) {
			await new Promise((resolve) => setTimeout(resolve, 100));
			filed = await count("emails", "1 = 1", LOCAL);
		}
		expect(filed).toBe(1);
		expect(await count("arrivals", "1 = 1", LOCAL)).toBe(0);
	});
});
