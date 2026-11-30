/**
 * Tier 3: the cap for the whole instance (rule S8; boundary B6). What all mailboxes together may
 * send is counted in the index (`mail_send_log`), asked at the same handover as a mailbox's own
 * caps, and taken in one statement that refuses when the cap is reached.
 *
 * - two mailboxes together cannot pass it: the message over it waits, and leaves when room comes;
 * - two handovers at once cannot both take the last place;
 * - a place is given back when the service did not take the message, and kept when nobody knows;
 * - a mailbox's own cap still holds, and a message it holds takes no place;
 * - deleting a mailbox frees no place and takes none of another's: a place names no mailbox;
 * - the table comes with the index of the release before it.
 *
 * Places that other mailboxes took are written into the index by the test, with times in the
 * past, as the count would hold them. Nothing leaves the machine: every mailbox here has a send
 * binding of the tests.
 */
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
	INSTANCE_SENDS_PER_DAY,
	INSTANCE_SENDS_PER_HOUR,
	SENDS_PER_HOUR,
} from "../../modules/mail/worker/durableObject/sending.ts";
import { takePlace } from "../../modules/mail/worker/instance-sends.ts";
import { Browser, createMailbox, json, setupOwner, testEnv } from "./helpers.ts";
import {
	age,
	alarmOf,
	type FakeSender,
	fakeSender,
	HOUR,
	inMailbox,
	MINUTE,
	objectOf,
	placeOf,
	rowsOf,
	submissionOf,
	wake,
	wakeNow,
} from "./sending-helpers.ts";

const browsers: Record<string, Browser> = {};
const as = (who: string) => browsers[who] as Browser;

interface Taken {
	id: string;
	status: string;
	send_at: string;
}

const base = (address: string) => `/api/v1/mailboxes/${encodeURIComponent(address)}`;

let made = 0;
/** A mailbox of its own for a test, with a send binding of the tests. */
async function mailbox(name: string): Promise<{ address: string; fake: FakeSender }> {
	made += 1;
	const address = `${name}-${made}@example.com`;
	expect((await createMailbox(as("owner").cookie, address)).status).toBe(201);
	return { address, fake: await fakeSender(address) };
}

/** A message for an hour from now: the test moves the mailbox's clock to it and wakes it. */
async function sendLater(address: string): Promise<Taken> {
	const res = await as("owner").post(`${base(address)}/emails`, {
		to: "to@elsewhere.test",
		from: address,
		subject: "Hello",
		html: "<p>Hello</p>",
		send_at: new Date(Date.now() + HOUR).toISOString(),
	});
	expect(res.status, "the send").toBe(202);
	return json<Taken>(res);
}

/** Sends one message and runs the mailbox's alarm when its time has come. */
async function sendAndWake(address: string): Promise<Taken> {
	const taken = await sendLater(address);
	await age(address, HOUR + MINUTE, `email_id = '${taken.id}'`);
	expect(await wake(address), "the alarm").toBe(true);
	return taken;
}

/** How many places of the instance are taken. */
const placesTaken = async () =>
	(
		await testEnv.DB.prepare(`select count(*) as "n" from "mail_send_log"`).first<{
			n: number;
		}>()
	)?.n ?? 0;

/** Places other mailboxes took, `ago` milliseconds before now. */
async function othersTook(count: number, ago: number): Promise<void> {
	const now = Date.now();
	const statements = [];
	for (let index = 0; index < count; index++) {
		statements.push(
			testEnv.DB.prepare(`insert into "mail_send_log" ("id", "at") values (?1, ?2)`).bind(
				`other-${made}-${index}`,
				now - ago - index,
			),
		);
	}
	if (statements.length > 0) await testEnv.DB.batch(statements);
}

/** Moves the instance's clock forward: every place it holds is `ms` older. */
const ageInstance = (ms: number) =>
	testEnv.DB.prepare(`update "mail_send_log" set "at" = "at" - ?1`).bind(ms).run();

const loggedIn = async (address: string) =>
	(await rowsOf(address, `SELECT at FROM send_log`)).length;

/** Whether the table is in the index. */
const hasTable = async () =>
	(
		await testEnv.DB.prepare(
			`select "name" from "sqlite_master" where "type" = 'table' and "name" = 'mail_send_log'`,
		).all()
	).results.length === 1;

const before: { table?: boolean; places?: number } = {};

beforeAll(async () => {
	// The index as the release before this one left it, with its first owner; then this release.
	const earlier = testEnv.TEST_MIGRATIONS.filter((migration) => migration.name < "0008");
	expect(earlier).toHaveLength(7);
	await applyD1Migrations(testEnv.DB, earlier);
	expect((await setupOwner()).status).toBe(201);
	before.table = await hasTable();
	await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
	before.places = await placesTaken();
	browsers.owner = new Browser();
	expect((await as("owner").signIn("owner@example.com")).status).toBe(200);
});

describe("the migration", () => {
	it("adds the table to the index of the release before it, empty, and loses nobody", async () => {
		expect(before.table).toBe(false);
		expect(await hasTable()).toBe(true);
		expect(before.places).toBe(0);
		// The owner who was there before signed in after it, and makes a mailbox.
		await mailbox("migrated");
	});
});

describe("the cap for the whole instance", () => {
	beforeEach(async () => {
		await testEnv.DB.prepare(`delete from "mail_send_log"`).run();
	});

	it("two mailboxes together cannot pass it: the message over it waits, and leaves when room comes", async () => {
		await othersTook(INSTANCE_SENDS_PER_HOUR - 2, 10 * MINUTE);
		const one = await mailbox("one");
		const two = await mailbox("two");
		await sendAndWake(one.address);
		await sendAndWake(two.address);
		expect(one.fake.calls).toHaveLength(1);
		expect(two.fake.calls).toHaveLength(1);
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_HOUR);

		// Each mailbox has sent one message of its twenty: only the instance's cap is full.
		const held = [await sendAndWake(one.address), await sendAndWake(two.address)];
		expect(one.fake.calls).toHaveLength(1);
		expect(two.fake.calls).toHaveLength(1);
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_HOUR);
		for (const [address, taken] of [
			[one.address, held[0]],
			[two.address, held[1]],
		] as const) {
			expect(await loggedIn(address)).toBe(1);
			expect(await submissionOf(address, taken?.id ?? "")).toMatchObject({
				state: "waiting",
				attempts: 0,
				error: null,
			});
			expect(await placeOf(address, taken?.id ?? "")).toBe("scheduled");
			// Its alarm waits for the instance to have room: when the oldest place leaves the hour.
			const set = ((await alarmOf(address)) ?? 0) - Date.now();
			expect(set).toBeGreaterThan(45 * MINUTE);
			expect(set).toBeLessThan(HOUR);
		}
		// Woken before then, it still waits.
		await wakeNow(one.address);
		expect(one.fake.calls).toHaveLength(1);

		// Room comes: the hour is past for every place taken.
		await ageInstance(HOUR);
		await wakeNow(one.address);
		await wakeNow(two.address);
		expect(one.fake.calls).toHaveLength(2);
		expect(two.fake.calls).toHaveLength(2);
		expect(await placeOf(one.address, held[0]?.id ?? "")).toBe("sent");
		expect(await placeOf(two.address, held[1]?.id ?? "")).toBe("sent");
	});

	it("holds the day as well as the hour", async () => {
		await othersTook(INSTANCE_SENDS_PER_DAY, 2 * HOUR);
		const { address, fake } = await mailbox("day");
		const taken = await sendAndWake(address);
		expect(fake.calls).toHaveLength(0);
		expect((await submissionOf(address, taken.id))?.state).toBe("waiting");
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_DAY);
		const set = ((await alarmOf(address)) ?? 0) - Date.now();
		expect(set).toBeGreaterThan(21 * HOUR);
		expect(set).toBeLessThan(23 * HOUR);
	});

	it("two handovers at once cannot both take the last place", async () => {
		await othersTook(INSTANCE_SENDS_PER_HOUR - 1, 10 * MINUTE);
		const one = await mailbox("race-one");
		const two = await mailbox("race-two");
		for (const { address } of [one, two]) {
			await sendLater(address);
			await age(address, HOUR + MINUTE);
		}
		const run = async (address: string) =>
			runInDurableObject(await objectOf(address), async (instance) => {
				await (instance as unknown as { alarm(): Promise<void> }).alarm();
			});
		await Promise.all([run(one.address), run(two.address), run(one.address)]);
		expect(one.fake.calls.length + two.fake.calls.length).toBe(1);
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_HOUR);
	});

	it("gives the last place to one of many who ask for it at once, in the index itself", async () => {
		await othersTook(INSTANCE_SENDS_PER_HOUR - 1, 10 * MINUTE);
		const now = Date.now();
		const answers = await Promise.all(Array.from({ length: 8 }, () => takePlace(testEnv.DB, now)));
		expect(answers.filter((answer) => answer !== null)).toHaveLength(1);
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_HOUR);
	});

	it("gives a place back when the service did not take the message, and keeps it when nobody knows", async () => {
		await othersTook(INSTANCE_SENDS_PER_HOUR - 1, 10 * MINUTE);
		// "Not now": the message waits for its next try, and its place is free again.
		const notNow = await mailbox("not-now");
		notNow.fake.next = [{ code: "E_RATE_LIMIT_EXCEEDED" }];
		const again = await sendAndWake(notNow.address);
		expect(notNow.fake.calls).toHaveLength(1);
		expect((await submissionOf(notNow.address, again.id))?.state).toBe("waiting");
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_HOUR - 1);

		// A final refusal: the message is back in Drafts, and its place is free again.
		const final = await mailbox("final");
		final.fake.next = [{ code: "E_DELIVERY_FAILED" }];
		const refused = await sendAndWake(final.address);
		expect(final.fake.calls).toHaveLength(1);
		expect((await submissionOf(final.address, refused.id))?.state).toBe("failed");
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_HOUR - 1);

		// No answer: the message may have left, and its place stays taken.
		const silent = await mailbox("silent");
		silent.fake.next = ["never"];
		const unknown = await sendAndWake(silent.address);
		expect(silent.fake.calls).toHaveLength(1);
		expect(await submissionOf(silent.address, unknown.id)).toMatchObject({
			state: "failed",
			error: "unknown",
		});
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_HOUR);

		// So the next message of another mailbox waits.
		const other = await mailbox("after-unknown");
		const waits = await sendAndWake(other.address);
		expect(other.fake.calls).toHaveLength(0);
		expect((await submissionOf(other.address, waits.id))?.state).toBe("waiting");
	});

	it("leaves a mailbox's own cap in force, and a message it holds takes no place", async () => {
		const { address, fake } = await mailbox("own-cap");
		const taken = await sendLater(address);
		await age(address, HOUR + MINUTE);
		await inMailbox(address, (sql) => {
			for (let index = 0; index < SENDS_PER_HOUR; index++) {
				sql.exec(
					`INSERT INTO send_log (at, kind) VALUES (?1, 'person')`,
					new Date(Date.now() - 10 * MINUTE - index).toISOString(),
				);
			}
		});
		expect(await wake(address)).toBe(true);
		expect(fake.calls).toHaveLength(0);
		expect((await submissionOf(address, taken.id))?.state).toBe("waiting");
		expect(await placesTaken()).toBe(0);
		// The instance has room for all its other mailboxes.
		const other = await mailbox("own-cap-other");
		await sendAndWake(other.address);
		expect(other.fake.calls).toHaveLength(1);
		expect(await placesTaken()).toBe(1);
	});

	it("frees no place when a mailbox is deleted, and takes none of another's", async () => {
		await othersTook(INSTANCE_SENDS_PER_HOUR - 2, 10 * MINUTE);
		const gone = await mailbox("deleted");
		const stays = await mailbox("stays");
		await sendAndWake(gone.address);
		await sendAndWake(stays.address);
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_HOUR);

		const deleted = await as("owner").fetch(base(gone.address), { method: "DELETE" });
		expect(deleted.status).toBe(204);
		expect(await placesTaken()).toBe(INSTANCE_SENDS_PER_HOUR);
		const waits = await sendAndWake(stays.address);
		expect(stays.fake.calls).toHaveLength(1);
		expect((await submissionOf(stays.address, waits.id))?.state).toBe("waiting");

		// A place is an id and a time: it names no mailbox, no message and no address.
		const row = (await testEnv.DB.prepare(`select * from "mail_send_log" limit 1`).first()) ?? {};
		expect(Object.keys(row).sort()).toEqual(["at", "id"]);
	});
});
