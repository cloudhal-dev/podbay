/**
 * Tier 3: deleting for good from Trash, a search's results and a label's (issue #35; ADR-0009,
 * ADR-0014, rule S13).
 *
 * - the ticked lines of Trash go in one request, each line whole: every message of its
 *   conversation that is in Trash, with its files and its original; nothing of another
 *   conversation and nothing outside Trash, and the count is what the person ticked;
 * - with conversations off a ticked line is one message;
 * - what a search finds in Trash is counted first and deleted as counted: never more than the
 *   count, never outside Trash, never what was stored after the asking;
 * - a label is emptied into Trash by a deed on everything it carries, counted first, moved as
 *   counted, and taken back from the mailbox's record;
 * - a reader is refused, someone without a membership is told nothing, nobody is served
 *   without a session or from another origin.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { EMPTY_BATCH } from "../../modules/mail/worker/durableObject/emptying.ts";
import { LINE_BATCHES } from "../../modules/mail/worker/routes/places.ts";
import {
	as,
	type Counted,
	label,
	mailbox,
	people,
	type Refusal,
	type Step,
} from "./bulk-helpers.ts";
import { json, seedMembership } from "./helpers.ts";

interface Deleted {
	deleted: number;
	more: boolean;
	before: string;
	conversations?: number;
}

beforeAll(people);

const trash = (box: Awaited<ReturnType<typeof mailbox>>, body: unknown, who = "owner") =>
	as(who).post(`${box.base}/folders/trash/empty`, body);
const deleted = async (res: Response) => {
	expect(res.status).toBe(200);
	return json<Deleted>(res);
};
const rowsOf = (box: Awaited<ReturnType<typeof mailbox>>, table: string, ids: string[]) =>
	box.sql(
		(sql) =>
			[
				...sql.exec(
					`SELECT COUNT(*) AS n FROM ${table} WHERE email_id IN (${ids.map(() => "?").join(", ")})`,
					...ids,
				),
			][0]?.n,
	);

describe("the ticked lines of Trash", () => {
	it("go in one request, each line whole, with their files and originals, and nothing else", async () => {
		const box = await mailbox("lines");
		await box.seed([
			{ id: "c1-first", thread: "c1", ago: 30 },
			{ id: "c1-later", thread: "c1", place: "trash", ago: 20 },
			{ id: "c1-filed", thread: "c1", place: "archive", ago: 10 },
			{ id: "c2-trash", thread: "c2", place: "trash" },
			{ id: "c2-sent", thread: "c2", place: "sent" },
			{ id: "c3-trash", thread: "c3", place: "trash" },
			{ id: "inbox", thread: "c4" },
		]);
		const all = ["c1-first", "c1-later", "c1-filed", "c2-trash", "c2-sent", "c3-trash", "inbox"];
		await box.withFiles(all);
		const work = await label(box.base, "Work");
		await box.sql((sql) =>
			sql.exec(`INSERT INTO email_labels (email_id, label_id) VALUES ('c1-later', ?)`, work),
		);
		// One message of the first line went to Trash by a deed, which recorded where it was.
		expect(await box.act({ ids: ["c1-first"], change: { move: "trash" } })).toMatchObject({
			messages: 1,
		});

		// One request for three ticked lines, one of which is not in Trash.
		const answer = await deleted(await trash(box, { ids: ["c1-later", "c2-trash", "inbox"] }));
		expect(answer).toMatchObject({ deleted: 3, more: false, conversations: 2 });

		expect(await box.state()).toEqual({
			"c1-filed": "archive",
			"c2-sent": "sent",
			"c3-trash": "trash",
			inbox: "inbox",
		});
		const gone = ["c1-first", "c1-later", "c2-trash"];
		expect(await box.inBucket(all)).toEqual(["c1-filed", "c2-sent", "c3-trash", "inbox"]);
		for (const table of ["attachments", "email_labels", "deed_changes"]) {
			expect(await rowsOf(box, table, gone), table).toBe(0);
		}
		// Asked again, there is nothing of those lines left to delete.
		expect(await deleted(await trash(box, { ids: ["c1-later", "c2-trash"] }))).toMatchObject({
			deleted: 0,
			more: false,
			conversations: 0,
		});
	});

	it("takes a line of many messages whole, the ticked message last", async () => {
		const box = await mailbox("long-line");
		const long = EMPTY_BATCH * LINE_BATCHES + 30;
		await box.seed([
			...Array.from({ length: long }, (_value, n) => ({
				id: `long-${String(n).padStart(3, "0")}`,
				thread: "long",
				place: "trash",
				ago: 600 - n,
			})),
			{ id: "short", thread: "short", place: "trash" },
		]);
		const newest = `long-${String(long - 1).padStart(3, "0")}`;
		const first = await deleted(await trash(box, { ids: [newest, "short"] }));
		expect(first).toMatchObject({
			deleted: EMPTY_BATCH * LINE_BATCHES,
			more: true,
			conversations: 2,
		});
		// The ticked message is still there, so the same request again finds the rest of its line.
		expect(Object.keys(await box.state())).toContain(newest);
		const second = await deleted(
			await trash(box, { ids: [newest, "short"], before: first.before }),
		);
		expect(second).toMatchObject({ deleted: 31, more: false });
		expect(await box.state()).toEqual({});
	});

	it("is one message when conversations are off", async () => {
		const box = await mailbox("one-message");
		await box.seed([
			{ id: "named", thread: "pair", place: "trash" },
			{ id: "other", thread: "pair", place: "trash" },
		]);
		expect(await deleted(await trash(box, { ids: ["named"], unit: "message" }))).toMatchObject({
			deleted: 1,
			conversations: 1,
		});
		expect(await box.state()).toEqual({ other: "trash" });
	});

	it("is refused when it names another scope too, or a unit without lines", async () => {
		const box = await mailbox("refused-lines");
		await box.seed([{ id: "kept", place: "trash" }]);
		for (const body of [
			{ ids: ["kept"], filter: { subject: "x" } },
			{ unit: "message" },
			{ ids: [] },
			{ ids: Array.from({ length: 101 }, (_value, n) => `m-${n}`) },
			{ expect: 1 },
		]) {
			expect((await trash(box, body)).status, JSON.stringify(body).slice(0, 40)).toBe(400);
		}
		expect(
			(await as("owner").post(`${box.base}/folders/inbox/empty`, { ids: ["kept"] })).status,
		).toBe(400);
		expect(await box.state()).toEqual({ kept: "trash" });
	});
});

describe("what a search finds in Trash", () => {
	it("is counted first, and deleting it takes what was counted and nothing outside Trash", async () => {
		const box = await mailbox("search");
		await box.seed([
			{ id: "inv-1", place: "trash", subject: "Invoice 1" },
			{ id: "inv-2", place: "trash", subject: "Invoice 2", thread: "inv-1" },
			{ id: "inv-3", place: "trash", subject: "Invoice 3" },
			{ id: "other", place: "trash", subject: "Other" },
			{ id: "inv-inbox", subject: "Invoice 4" },
			{ id: "inv-spam", place: "spam", subject: "Invoice 5" },
		]);
		await box.withFiles(["inv-1", "inv-2", "inv-3", "other"]);
		const filter = { subject: "Invoice" };

		const counted = await json<Counted & { before: string }>(await trash(box, { filter }));
		expect(counted).toMatchObject({ conversations: 2, messages: 3 });
		// Counting deleted nothing.
		expect(Object.keys(await box.state())).toHaveLength(6);
		// Mail stored after the asking is not what was counted, and is not taken.
		await box.seed([{ id: "inv-late", place: "trash", subject: "Invoice 6", ago: -1 }]);

		const answer = await deleted(
			await trash(box, { filter, before: counted.before, expect: counted.messages }),
		);
		// What the person was shown is what went.
		expect(answer).toMatchObject({ deleted: counted.messages, more: false });
		expect(await box.state()).toEqual({
			other: "trash",
			"inv-inbox": "inbox",
			"inv-spam": "spam",
			"inv-late": "trash",
		});
		expect(await box.inBucket(["inv-1", "inv-2", "inv-3", "other"])).toEqual(["other"]);
	});

	it("is refused when it finds more than was shown, names another place, or has no count", async () => {
		const box = await mailbox("search-grew");
		await box.seed([
			{ id: "a", place: "trash", subject: "Report" },
			{ id: "b", subject: "Report" },
		]);
		const filter = { subject: "Report" };
		const counted = await json<Counted & { before: string }>(await trash(box, { filter }));
		expect(counted).toMatchObject({ conversations: 1, messages: 1 });

		// Since the count, a message stored before it was moved into Trash.
		await box.sql((sql) => sql.exec(`UPDATE emails SET folder_id = 'trash' WHERE id = 'b'`));
		const grew = await trash(box, { filter, before: counted.before, expect: 1 });
		expect(grew.status).toBe(409);
		expect((await json<Refusal>(grew)).code).toBe("SCOPE_GREW");
		expect(await box.state()).toEqual({ a: "trash", b: "trash" });

		for (const body of [
			{ filter, before: counted.before },
			{ filter: { ...filter, folder: "inbox" } },
			{ filter: { ...filter, folder: "inbox" }, before: counted.before, expect: 5 },
		]) {
			expect((await trash(box, body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
		}
		// A label that is not one finds nothing, and a label's list is never in Trash.
		const none = await json<Counted>(await trash(box, { filter: { label: "none" } }));
		expect(none).toMatchObject({ conversations: 0, messages: 0 });
		expect(await box.state()).toEqual({ a: "trash", b: "trash" });

		// Asked again with the count it finds now, it goes.
		const again = await json<Counted & { before: string }>(await trash(box, { filter }));
		expect(again.messages).toBe(2);
		expect(
			await deleted(await trash(box, { filter, before: again.before, expect: 2 })),
		).toMatchObject({ deleted: 2, more: false });
	});
});

describe("emptying a label", () => {
	it("moves what carries it to Trash as counted, leaves Spam and Trash, and is taken back", async () => {
		const box = await mailbox("label");
		await box.seed([
			{ id: "w-1", thread: "w" },
			{ id: "w-2", thread: "w" },
			{ id: "filed" },
			{ id: "sent", place: "sent" },
			{ id: "draft", place: "draft" },
			{ id: "spam", place: "spam" },
			{ id: "bin", place: "trash" },
			{ id: "unlabelled" },
		]);
		const work = await label(box.base, "Work");
		await box.sql((sql) => {
			for (const id of ["w-1", "w-2", "filed", "sent", "draft", "spam", "bin"]) {
				sql.exec(`INSERT INTO email_labels (email_id, label_id) VALUES (?, ?)`, id, work);
			}
		});
		const before = await box.state();
		const empty = { filter: { label: work }, change: { move: "trash" } };

		const counted = await box.ask(empty);
		expect(counted).toMatchObject({ conversations: 4, messages: 5 });
		let conversations = 0;
		let messages = 0;
		const step: Step = await box.step(counted.deed);
		conversations += step.conversations;
		messages += step.messages;
		expect(step.more).toBe(false);
		// The count the person was shown is what moved, but for the draft, which a deed leaves.
		expect({ conversations, messages, place: step.skipped.place }).toEqual({
			conversations: 3,
			messages: 4,
			place: 1,
		});
		expect(await box.state()).toEqual({
			"w-1": "trash Work",
			"w-2": "trash Work",
			filed: "trash Work",
			sent: "trash Work",
			draft: "draft Work",
			spam: "spam Work",
			bin: "trash Work",
			unlabelled: "inbox",
		});

		expect(await box.back(counted.deed)).toEqual({ messages: 4, more: false });
		expect(await box.state()).toEqual(before);
	});
});

describe("who may delete for good and empty a label", () => {
	it("refuses a reader, tells a non-member nothing, and needs a session and the app's origin", async () => {
		const box = await mailbox("rights-delete");
		const reader = (await as("reader").me()).id as string;
		await seedMembership(box.address, reader, "reader");
		await box.seed([
			{ id: "gone", place: "trash", subject: "Old" },
			{ id: "kept", subject: "Old" },
		]);
		const work = await label(box.base, "Work");
		await box.sql((sql) =>
			sql.exec(`INSERT INTO email_labels (email_id, label_id) VALUES ('kept', ?)`, work),
		);
		const counted = await json<{ before: string }>(
			await trash(box, { filter: { subject: "Old" } }),
		);
		const before = await box.state();
		const bodies = [
			{ ids: ["gone"] },
			{ filter: { subject: "Old" } },
			{ filter: { subject: "Old" }, before: counted.before, expect: 1 },
		];

		for (const [who, status] of [
			["reader", 403],
			["outsider", 404],
			["nobody", 401],
		] as const) {
			const tries = [
				...(await Promise.all(bodies.map((body) => trash(box, body, who)))),
				await box.bulk({ filter: { label: work }, change: { move: "trash" } }, who),
			];
			expect(
				tries.map((res) => res.status),
				who,
			).toEqual([status, status, status, status]);
		}
		// From another origin, even with the owner's session.
		const elsewhere = (path: string, body: unknown) =>
			as("owner").fetch(`${box.base}${path}`, {
				method: "POST",
				body: JSON.stringify(body),
				headers: { origin: "https://elsewhere.test" },
			});
		for (const body of bodies) {
			expect((await elsewhere("/folders/trash/empty", body)).status).toBe(403);
		}
		expect(
			(await elsewhere("/bulk", { filter: { label: work }, change: { move: "trash" } })).status,
		).toBe(403);
		expect(await box.state()).toEqual(before);

		// The owner, who may change mail, is served.
		expect(await deleted(await trash(box, { ids: ["gone"] }))).toMatchObject({ deleted: 1 });
	});
});
