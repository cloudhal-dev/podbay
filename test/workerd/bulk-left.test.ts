/**
 * Tier 3: a deed on everything that was started is finished by the mailbox when its page is
 * left (issue #35; ADR-0014, decisions 13 to 20; the alarm of ADR-0016).
 *
 * - once the page has not stepped a deed, or its undo, for a while, the mailbox's alarm goes on
 *   one step at a time until it is done, and what it did can be taken back for the hour;
 * - the alarm never starts a deed, never takes one its page still steps, and never one whose
 *   hour is over;
 * - a step of the page and a run of the alarm at the same time do nothing twice;
 * - outgoing mail still leaves at its time, and a kind of waiting that is held back holds back
 *   only itself;
 * - the mailbox's database comes from the release before.
 */
import { runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { BULK_LIMITS } from "../../modules/mail/shared/bulk.ts";
import { nextTime } from "../../modules/mail/worker/durableObject/alarm.ts";
import { LEFT_AFTER_MS } from "../../modules/mail/worker/durableObject/deed-steps.ts";
import {
	applyMigrations,
	mailboxMigrations,
} from "../../modules/mail/worker/durableObject/migrations.ts";
import { as, audit, mailbox, people, type Seed } from "./bulk-helpers.ts";
import { json } from "./helpers.ts";
import {
	alarmOf,
	fakeSender,
	HOUR,
	inMailbox,
	MINUTE,
	objectOf,
	placeOf,
	SECOND,
	wake,
	wakeNow,
} from "./sending-helpers.ts";

beforeAll(people);

type Box = Awaited<ReturnType<typeof mailbox>>;

/** `count` messages in the inbox, each a conversation of its own, oldest first. */
const many = (count: number, tag = "m"): Seed[] =>
	Array.from({ length: count }, (_value, n) => ({
		id: `${tag}-${String(n).padStart(4, "0")}`,
		ago: 600,
	}));
const placesOf = async (box: Box) => {
	const counts: Record<string, number> = {};
	for (const value of Object.values(await box.state())) {
		const place = value.split(" ")[0] ?? "";
		counts[place] = (counts[place] ?? 0) + 1;
	}
	return counts;
};
const deedOf = (box: Box, deed: string) =>
	box.sql(
		(sql) =>
			[
				...sql.exec(
					`SELECT started_at, finished_at, stepped_at, undo_started_at FROM deeds WHERE id = ?`,
					deed,
				),
			][0] as Record<string, string | null>,
	);
/** The page was left `ms` ago: the last step it took of the deed was then. */
const leftFor = (box: Box, deed: string, ms = LEFT_AFTER_MS + SECOND) =>
	box.sql((sql) =>
		sql.exec(
			`UPDATE deeds SET stepped_at = ? WHERE id = ?`,
			new Date(Date.now() - ms).toISOString(),
			deed,
		),
	);
/** Runs the alarm by hand until nothing more is done, at most `runs` times. */
async function letFinish(box: Box, done: () => Promise<boolean>, runs = 10) {
	for (let run = 0; run < runs && !(await done()); run++) await wakeNow(box.address);
	expect(await done(), "finished by the mailbox").toBe(true);
}
const recordOf = (box: Box, deed: string) =>
	box.sql(
		(sql) =>
			[
				...sql.exec(
					`SELECT kind, COUNT(*) AS n, COUNT(DISTINCT email_id) AS messages FROM deed_changes WHERE deed_id = ? GROUP BY kind`,
					deed,
				),
			] as { kind: string; n: number; messages: number }[],
	);

describe("a deed whose page was left", () => {
	it("is finished by the mailbox one step at a time, and can be taken back", async () => {
		const box = await mailbox("left");
		const total = BULK_LIMITS.step * 2 + 10;
		await box.seed(many(total));
		const asked = await box.ask({ filter: { folder: "inbox" }, change: { move: "archive" } });
		expect(await box.step(asked.deed)).toMatchObject({ messages: BULK_LIMITS.step, more: true });

		// The alarm is set for the moment the page counts as left, and not before.
		const set = Number(await alarmOf(box.address));
		expect(set).toBeGreaterThan(Date.now() + LEFT_AFTER_MS - 5 * SECOND);
		expect(set).toBeLessThanOrEqual(Date.now() + LEFT_AFTER_MS);
		// Woken before then, it leaves the deed to its page.
		expect(await wake(box.address)).toBe(true);
		expect(await placesOf(box)).toEqual({
			archive: BULK_LIMITS.step,
			inbox: total - BULK_LIMITS.step,
		});

		// The page is left. One run is one step, and the mailbox goes on until it is done.
		await leftFor(box, asked.deed);
		await wakeNow(box.address);
		expect((await placesOf(box)).archive).toBeGreaterThanOrEqual(BULK_LIMITS.step * 2);
		await letFinish(box, async () => (await deedOf(box, asked.deed)).finished_at !== null);
		expect(await placesOf(box)).toEqual({ archive: total });
		// Every message was changed once, and the deed was put on the record once, by its person.
		expect(await recordOf(box, asked.deed)).toEqual([{ kind: "place", n: total, messages: total }]);
		expect((await audit(box.address)).map((row) => row.action)).toEqual(["mailbox.bulk"]);
		// Nothing is left waiting: the alarm is off.
		expect(await alarmOf(box.address)).toBeNull();
		// The page that comes back finds it done.
		expect(await box.step(asked.deed)).toMatchObject({ messages: 0, more: false });

		// Taking it back is finished by the mailbox in the same way.
		expect(await box.back(asked.deed)).toMatchObject({ messages: BULK_LIMITS.step, more: true });
		await leftFor(box, asked.deed);
		await letFinish(box, async () => (await recordOf(box, asked.deed)).length === 0);
		expect(await placesOf(box)).toEqual({ inbox: total });
		expect((await audit(box.address)).map((row) => row.action)).toEqual([
			"mailbox.bulk",
			"mailbox.bulk_undone",
		]);
	});

	it("is not started by the mailbox, not taken from a page that steps it, and not past its hour", async () => {
		const box = await mailbox("not-taken");
		await box.seed(many(BULK_LIMITS.step + 10));
		const unchanged = await placesOf(box);

		// Counted and never started: only a person starts a deed, after its count.
		const counted = await box.ask({ filter: { folder: "inbox" }, change: { read: true } });
		await wakeNow(box.address);
		expect(await placesOf(box)).toEqual(unchanged);
		expect((await deedOf(box, counted.deed)).started_at).toBeNull();
		expect(Object.values(await box.state())).not.toContain("inbox r");

		// Started long ago and stepped by its page a moment ago: the page has it.
		const stepped = await box.ask({ filter: { folder: "inbox" }, change: { move: "archive" } });
		expect(await box.step(stepped.deed)).toMatchObject({ more: true });
		await box.sql((sql) =>
			sql.exec(
				`UPDATE deeds SET started_at = ? WHERE id = ?`,
				new Date(Date.now() - 10 * MINUTE).toISOString(),
				stepped.deed,
			),
		);
		await wakeNow(box.address);
		expect((await placesOf(box)).archive).toBe(BULK_LIMITS.step);

		// Its hour is over: what the alarm did then could not be taken back, so it does nothing.
		const over = new Date(Date.now() - BULK_LIMITS.keptForMs - MINUTE).toISOString();
		await box.sql((sql) =>
			sql.exec(
				`UPDATE deeds SET started_at = ?1, stepped_at = ?1 WHERE id = ?2`,
				over,
				stepped.deed,
			),
		);
		await wakeNow(box.address);
		expect((await placesOf(box)).archive).toBe(BULK_LIMITS.step);
		expect((await deedOf(box, stepped.deed)).finished_at).toBeNull();
	});

	it("is stepped by the page and the alarm at once without doing anything twice", async () => {
		const box = await mailbox("at-once");
		const total = BULK_LIMITS.step * 3 + 5;
		await box.seed(many(total));
		const asked = await box.ask({ filter: { folder: "inbox" }, change: { move: "trash" } });
		expect(await box.step(asked.deed)).toMatchObject({ more: true });
		await leftFor(box, asked.deed);

		// The page comes back while the alarm runs.
		const [page] = await Promise.all([
			as("owner").post(`${box.base}/bulk/${asked.deed}/run`),
			wakeNow(box.address),
		]);
		expect(page.status).toBe(200);
		const pageStep = await json<{ messages: number; more: boolean }>(page);
		expect(pageStep.messages).toBeLessThanOrEqual(BULK_LIMITS.step);
		await leftFor(box, asked.deed);
		await letFinish(box, async () => (await deedOf(box, asked.deed)).finished_at !== null);
		expect(await placesOf(box)).toEqual({ trash: total });
		expect(await recordOf(box, asked.deed)).toEqual([{ kind: "place", n: total, messages: total }]);
		// Taken back, every message is where it was, once.
		let back = { messages: 0, more: true };
		let restored = 0;
		for (let call = 0; back.more && call < 10; call++) {
			back = await box.back(asked.deed);
			restored += back.messages;
		}
		expect(restored).toBe(total);
		expect(await placesOf(box)).toEqual({ inbox: total });
	});
});

describe("the one alarm, shared with outgoing mail", () => {
	it("lets mail leave at its time while a deed is left", async () => {
		const box = await mailbox("shared");
		const fake = await fakeSender(box.address);
		await box.seed(many(BULK_LIMITS.step + 10));
		const asked = await box.ask({ filter: { folder: "inbox" }, change: { read: true } });
		expect(await box.step(asked.deed)).toMatchObject({ more: true });

		// A message sent for later: the deed's time is the earlier, so the alarm is set to it.
		const later = new Date(Date.now() + 5 * MINUTE).toISOString();
		const sent = await as("owner").post(`${box.base}/emails`, {
			to: "to@elsewhere.test",
			from: box.address,
			subject: "Hello",
			html: "<p>Hello</p>",
			send_at: later,
		});
		expect(sent.status).toBe(202);
		const { id } = await json<{ id: string }>(sent);
		expect(Number(await alarmOf(box.address))).toBeLessThan(Date.parse(later));

		// Both are due: the page was left, and the message's time has come.
		await leftFor(box, asked.deed);
		await inMailbox(box.address, (sql) =>
			sql.exec(
				`UPDATE submissions SET send_at = ? WHERE email_id = ?`,
				new Date(Date.now() - SECOND).toISOString(),
				id,
			),
		);
		await wakeNow(box.address);
		expect(fake.calls).toHaveLength(1);
		expect(await placeOf(box.address, id)).toBe("sent");
		await letFinish(box, async () => (await deedOf(box, asked.deed)).finished_at !== null);
		// It left once, and nothing else waits.
		expect(fake.calls).toHaveLength(1);
		expect(await alarmOf(box.address)).toBeNull();
	});

	it("holds back only the kind that was held back", async () => {
		const box = await mailbox("holds");
		await fakeSender(box.address);
		await box.seed(many(BULK_LIMITS.step + 10));
		const asked = await box.ask({ filter: { folder: "inbox" }, change: { read: true } });
		expect(await box.step(asked.deed)).toMatchObject({ more: true });
		const later = Date.now() + 5 * MINUTE;
		const sent = await as("owner").post(`${box.base}/emails`, {
			to: "to@elsewhere.test",
			from: box.address,
			subject: "Hello",
			html: "<p>Hello</p>",
			send_at: new Date(later).toISOString(),
		});
		expect(sent.status).toBe(202);
		const at = await runInDurableObject(await objectOf(box.address), (_object, state) => {
			const now = Date.now();
			return {
				deed: nextTime(state.storage.sql, now),
				sendsHeld: nextTime(state.storage.sql, now, new Map([["leaving", now + HOUR]])),
				deedsHeld: nextTime(state.storage.sql, now, new Map([["deeds", now + HOUR]])),
			};
		});
		// The deed is due first; a send held for an hour does not hold it back, nor the other way.
		expect(Number(at.deed)).toBeLessThan(later);
		expect(at.sendsHeld).toBe(at.deed);
		expect(at.deedsHeld).toBe(later);
	});
});

describe("the record of deeds", () => {
	it("comes with the mailbox's database from the release before it", async () => {
		const box = await mailbox("upgraded-left");
		await box.seed(many(BULK_LIMITS.step + 10));
		const asked = await box.ask({ filter: { folder: "inbox" }, change: { move: "archive" } });
		expect(await box.step(asked.deed)).toMatchObject({ more: true });
		// The state of the previous release: no time of the page's last step.
		await box.sql((sql, storage) => {
			sql.exec(`ALTER TABLE deeds DROP COLUMN stepped_at`);
			sql.exec(`DELETE FROM d1_migrations WHERE name = '21_deeds_stepped'`);
			sql.exec(
				`UPDATE deeds SET started_at = ? WHERE id = ?`,
				new Date(Date.now() - 5 * MINUTE).toISOString(),
				asked.deed,
			);
			applyMigrations(sql, mailboxMigrations, storage);
		});
		expect((await deedOf(box, asked.deed)).stepped_at).toBeNull();
		// A deed of the release before counts from when it was started, and is finished.
		await letFinish(box, async () => (await deedOf(box, asked.deed)).finished_at !== null);
		expect(await placesOf(box)).toEqual({ archive: BULK_LIMITS.step + 10 });
	});
});
