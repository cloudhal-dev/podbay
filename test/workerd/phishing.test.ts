/**
 * Tier 3: reporting phishing (ADR-0034; boundaries B4, B2, B1, B6 and B10), in the Workers
 * runtime, through the inbound queue as the platform runs it, with the send binding of the tests.
 *
 * - B4: both routes are in the route table with their rights; reporting is refused to a reader
 *   (403), taking the mark off to a reader and a sender (403); someone without a membership and
 *   an administrator without one are told 404 by both; nobody is served without a session (401)
 *   or from another origin (403); a message of another mailbox is not here; nothing changes on a
 *   refusal;
 * - reporting marks the message for every member, moves it to Spam and ends a snooze; a second
 *   report keeps the first mark; Not spam and every move keep the mark; taking it off moves
 *   nothing; a message written here cannot be reported; who reported it is in no answer;
 * - B2: a reported message of a sender whose images are always shown, moved back to the Inbox,
 *   is answered without `remote_images`;
 * - B1: a report blocks nobody, whoever makes it;
 * - B6, B10: nothing is sent after a report, a block and the alarm;
 * - the audit rows name the mailbox and the person, and nothing of the message.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
	applyMigrations,
	mailboxMigrations,
} from "../../modules/mail/worker/durableObject/migrations.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import { asked, createMailbox, json, mime, request } from "./helpers.ts";
import {
	as,
	audited,
	DESK,
	deliver,
	ids,
	inMailbox,
	M,
	OTHER,
	path,
	people,
	rows,
} from "./rules-helpers.ts";
import { type FakeSender, fakeSender, letLeave } from "./sending-helpers.ts";

const FROM = "it-desk@lookalike.test";

let n = 0;
/** Delivers a message from `FROM` to a mailbox. Gives its id. */
async function arrives(subject: string, to = DESK): Promise<string> {
	n += 1;
	const result = await deliver(
		mime({
			From: `"IT Desk" <${FROM}>`,
			To: to,
			Subject: subject,
			"Message-ID": `<phish-${n}@lookalike.test>`,
		}),
		{ to, from: FROM },
	);
	expect(result).toEqual({ rejections: [], threw: null });
	const found = await rows<{ id: string }>(`SELECT id FROM emails WHERE subject = ?1`, to, subject);
	return String(found[0]?.id);
}

interface Row {
	folder_id: string;
	phishing_reported_at: string | null;
	phishing_reported_by: string | null;
	snoozed_until: string | null;
}
const rowOf = async (id: string, mailbox = DESK) =>
	(
		await rows<Row>(
			`SELECT folder_id, phishing_reported_at, phishing_reported_by, snoozed_until FROM emails WHERE id = ?1`,
			mailbox,
			id,
		)
	)[0] as Row;

const report = (who: string, id: string, mailbox = M) =>
	as(who).fetch(`${mailbox}/emails/${id}/phishing`, { method: "POST" });
const clear = (who: string, id: string, mailbox = M) =>
	as(who).fetch(`${mailbox}/emails/${id}/phishing`, { method: "DELETE" });

let fake: FakeSender;

beforeAll(async () => {
	await people();
	fake = await fakeSender(DESK);
});

beforeEach(() => {
	fake.calls.length = 0;
});

describe("B4: who may report, and who may take the mark off", () => {
	it("the two routes are in the route table with their rights", () => {
		const of = (method: string) =>
			ROUTE_TABLE.find(
				(entry) =>
					entry.method === method &&
					entry.path === "/api/v1/mailboxes/:mailboxId/emails/:emailId/phishing",
			);
		expect(of("POST")).toEqual({
			method: "POST",
			path: "/api/v1/mailboxes/:mailboxId/emails/:emailId/phishing",
			right: "mailbox.write",
		});
		expect(of("DELETE")).toEqual({
			method: "DELETE",
			path: "/api/v1/mailboxes/:mailboxId/emails/:emailId/phishing",
			right: "mailbox.manage",
		});
	});

	it("a reader may not report, and nothing changes", async () => {
		const id = await arrives("A reader is fooled");
		expect((await report("reader", id)).status).toBe(403);
		expect(await rowOf(id)).toMatchObject({ folder_id: "inbox", phishing_reported_at: null });
	});

	it("a sender and an owner may report", async () => {
		for (const who of ["sender", "owner"]) {
			const id = await arrives(`Reported by the ${who}`);
			const res = await report(who, id);
			expect(res.status, who).toBe(200);
			expect(await json(res)).toEqual({ status: "reported", marked: true, moved: true });
			expect(await rowOf(id)).toMatchObject({
				folder_id: "spam",
				phishing_reported_by: ids[who] ?? (await ownerId()),
			});
		}
	});

	it("only an owner may take the mark off: a reader and a sender are refused", async () => {
		const id = await arrives("Marked for good");
		expect((await report("sender", id)).status).toBe(200);
		for (const who of ["reader", "sender"]) {
			expect((await clear(who, id)).status, who).toBe(403);
		}
		expect((await rowOf(id)).phishing_reported_at).not.toBeNull();
		expect((await clear("owner", id)).status).toBe(204);
		expect(await rowOf(id)).toMatchObject({
			folder_id: "spam",
			phishing_reported_at: null,
			phishing_reported_by: null,
		});
	});

	it("someone without a membership, and an administrator without one, is told 404 by both", async () => {
		const id = await arrives("Not theirs to report");
		for (const who of ["outsider", "admin"]) {
			expect((await report(who, id)).status, `${who} POST`).toBe(404);
			expect((await clear(who, id)).status, `${who} DELETE`).toBe(404);
		}
		expect(await rowOf(id)).toMatchObject({ folder_id: "inbox", phishing_reported_at: null });
	});

	it("nobody is served without a session, or from another origin", async () => {
		const id = await arrives("No session");
		for (const method of ["POST", "DELETE"]) {
			const bare = await request(`${M}/emails/${id}/phishing`, { method });
			expect(bare.status, method).toBe(401);
			const elsewhere = await as("owner").fetch(`${M}/emails/${id}/phishing`, {
				method,
				headers: { origin: "https://elsewhere.test" },
			});
			expect(elsewhere.status, method).toBe(403);
		}
		expect(await rowOf(id)).toMatchObject({ folder_id: "inbox", phishing_reported_at: null });
	});

	it("a message of another mailbox is not here, though the owner has both", async () => {
		const elsewhere = await arrives("In the other mailbox", OTHER);
		expect((await report("owner", elsewhere)).status).toBe(404);
		expect((await clear("owner", elsewhere)).status).toBe(404);
		expect(await rowOf(elsewhere, OTHER)).toMatchObject({
			folder_id: "inbox",
			phishing_reported_at: null,
		});
		expect((await report("owner", "no-such-message")).status).toBe(404);
	});
});

/** The owner's account id, as the session says it. */
async function ownerId(): Promise<string> {
	return String((await as("owner").me()).id);
}

describe("the mark", () => {
	it("is seen by every member, in the message, its conversation, the list and a search", async () => {
		const id = await arrives("Your mailbox is full");
		const res = await report("sender", id);
		expect(res.status).toBe(200);
		const at = (await rowOf(id)).phishing_reported_at;
		expect(at).not.toBeNull();
		for (const who of ["owner", "sender", "reader"]) {
			const one = await json<{ phishing: unknown; thread_id: string }>(
				await as(who).fetch(`${M}/emails/${id}`),
			);
			expect(one.phishing, who).toEqual({ at });
			const thread = await json<{ id: string; phishing: unknown }[]>(
				await as(who).fetch(`${M}/threads/${one.thread_id}`),
			);
			expect(thread.find((message) => message.id === id)?.phishing).toEqual({ at });
			const lines = await json<{ emails: { id: string; subject: string; phishing: unknown }[] }>(
				await as(who).fetch(`${M}/emails?folder=spam&threaded=true`),
			);
			expect(
				lines.emails.find((line) => line.subject === "Your mailbox is full")?.phishing,
			).toEqual({
				at,
			});
			const found = await json<{ emails: { id: string; phishing: unknown }[] }>(
				await as(who).post(
					`${M}/search`,
					asked(`query=${encodeURIComponent("mailbox full")}&folder=spam`),
				),
			);
			expect(found.emails.find((one) => one.id === id)?.phishing).toEqual({ at });
		}
	});

	it("never says who reported it, in any answer", async () => {
		const id = await arrives("Who reported me");
		expect((await report("sender", id)).status).toBe(200);
		const sender = ids.sender as string;
		const one = await as("reader").fetch(`${M}/emails/${id}`);
		const body = await one.text();
		expect(body).not.toContain(sender);
		expect(body).not.toContain("phishing_reported_by");
		expect(body).not.toContain("phishing_reported_at");
		// The conversation is read row by row, every column of each: the route a person reads it by.
		const thread = (JSON.parse(body) as { thread_id: string }).thread_id;
		for (const route of [
			`${M}/threads/${thread}`,
			`${M}/emails?folder=spam`,
			`${M}/emails?folder=spam&threaded=true`,
			`${M}/search?query=${encodeURIComponent("Who reported me")}&folder=spam`,
		]) {
			const text = await (await as("owner").read(route)).text();
			expect(text, route).not.toContain(sender);
			expect(text, route).not.toContain("phishing_reported_by");
		}
	});

	it("follows the message: Not spam and a move keep it, and a second report keeps the first", async () => {
		const id = await arrives("Follow me");
		expect((await report("owner", id)).status).toBe(200);
		const first = await rowOf(id);
		const back = await as("owner").post(`${M}/emails/${id}/move`, { folderId: "inbox" });
		expect(back.status).toBe(200);
		expect(await rowOf(id)).toMatchObject({
			folder_id: "inbox",
			phishing_reported_at: first.phishing_reported_at,
		});
		await as("owner").post(`${M}/emails/${id}/move`, { folderId: "archive" });
		expect((await rowOf(id)).phishing_reported_at).toBe(first.phishing_reported_at);
		// Reported again from Archive, by someone else: moved to Spam, the first mark kept.
		const again = await report("sender", id);
		expect(await json(again)).toEqual({ status: "reported", marked: false, moved: true });
		expect(await rowOf(id)).toMatchObject({
			folder_id: "spam",
			phishing_reported_at: first.phishing_reported_at,
			phishing_reported_by: first.phishing_reported_by,
		});
		expect(await json(await report("owner", id))).toEqual({
			status: "reported",
			marked: false,
			moved: false,
		});
	});

	it("ends a snooze: the message is in Spam and nothing brings it back", async () => {
		const id = await arrives("Snoozed and then reported");
		const until = new Date(Date.now() + 3_600_000).toISOString();
		expect((await as("owner").post(`${M}/emails/${id}/snooze`, { until })).status).toBe(200);
		expect((await rowOf(id)).folder_id).toBe("snoozed");
		expect((await report("owner", id)).status).toBe(200);
		expect(await rowOf(id)).toMatchObject({ folder_id: "spam", snoozed_until: null });
	});

	it("is not given to a message written here: a sent message and a draft are refused", async () => {
		const draft = await as("owner").post(`${M}/drafts`, { to: FROM, body: "<p>x</p>" });
		const { id: draftId } = await json<{ id: string }>(draft);
		const sent = await as("owner").post(`${M}/emails`, {
			from: DESK,
			to: FROM,
			subject: "Sent from here",
			text: "x",
		});
		const { id: sentId } = await json<{ id: string }>(sent);
		await letLeave(DESK);
		for (const id of [draftId, sentId]) {
			const res = await report("owner", id);
			expect(res.status, id).toBe(409);
			expect((await json<{ code: string }>(res)).code).toBe("NOT_A_TARGET");
			expect((await rowOf(id)).phishing_reported_at).toBeNull();
		}
	});

	it("goes with the message when it is deleted for good", async () => {
		const id = await arrives("Deleted for good");
		expect((await report("owner", id)).status).toBe(200);
		expect((await as("owner").fetch(`${M}/emails/${id}`, { method: "DELETE" })).status).toBe(204);
		expect(await rows(`SELECT id FROM emails WHERE id = ?1`, DESK, id)).toEqual([]);
	});
});

describe("B2: a reported message's remote images are never shown by the list", () => {
	it("a listed sender's reported message, moved back to the Inbox, has no remote_images", async () => {
		expect((await as("owner").post(`${M}/image-senders`, { sender: FROM })).status).toBe(201);
		const control = await arrives("Listed and trusted");
		expect(
			(await json<{ remote_images?: string }>(await as("owner").fetch(`${M}/emails/${control}`)))
				.remote_images,
		).toBe("sender");
		const id = await arrives("Listed and reported");
		expect((await report("owner", id)).status).toBe(200);
		await as("owner").post(`${M}/emails/${id}/move`, { folderId: "inbox" });
		expect((await rowOf(id)).folder_id).toBe("inbox");
		const one = await json<{ remote_images?: string; thread_id: string }>(
			await as("owner").fetch(`${M}/emails/${id}`),
		);
		expect(one.remote_images).toBeUndefined();
		const thread = await json<{ id: string; remote_images?: string }[]>(
			await as("owner").fetch(`${M}/threads/${one.thread_id}`),
		);
		expect(thread.find((message) => message.id === id)?.remote_images).toBeUndefined();
		await as("owner").fetch(`${M}/image-senders`, {
			method: "DELETE",
			body: JSON.stringify({ sender: FROM }),
		});
	});
});

describe("B1, B6: a report blocks nobody and sends nothing", () => {
	it("a sender's report and an owner's report leave the rules as they were", async () => {
		const before = await json(await as("owner").fetch(`${M}/rules`));
		for (const who of ["sender", "owner"]) {
			const id = await arrives(`Blocks nothing, ${who}`);
			expect((await report(who, id)).status).toBe(200);
		}
		expect(await json(await as("owner").fetch(`${M}/rules`))).toEqual(before);
	});

	it("nothing leaves after a report, a block and the alarm", async () => {
		const id = await arrives("Report and block");
		expect((await report("owner", id)).status).toBe(200);
		// The block is the app's second call, to the route that blocks a sender today.
		expect((await as("owner").post(`${M}/blocked-senders`, { sender: FROM })).status).toBe(201);
		await letLeave(DESK);
		expect(fake.calls).toEqual([]);
		await as("owner").fetch(`${M}/blocked-senders`, {
			method: "DELETE",
			body: JSON.stringify({ sender: FROM }),
		});
	});
});

describe("the audit log", () => {
	it("records a report and a mark taken off, with the mailbox and the person, and nothing of the message", async () => {
		const subject = "Audited report";
		const id = await arrives(subject);
		const reportedBefore = (await audited("mailbox.phishing_reported")).length;
		const clearedBefore = (await audited("mailbox.phishing_cleared")).length;
		expect((await report("sender", id)).status).toBe(200);
		// A second report makes no mark, and no row.
		expect((await report("owner", id)).status).toBe(200);
		expect((await clear("owner", id)).status).toBe(204);
		// Taking off a mark that is not there changes nothing, and records nothing.
		expect((await clear("owner", id)).status).toBe(204);
		const reported = await audited("mailbox.phishing_reported");
		const cleared = await audited("mailbox.phishing_cleared");
		expect(reported.slice(reportedBefore)).toEqual([
			{ actor_user_id: ids.sender, target: DESK, detail: null },
		]);
		expect(cleared.slice(clearedBefore)).toEqual([
			{ actor_user_id: await ownerId(), target: DESK, detail: null },
		]);
		const text = JSON.stringify([...reported, ...cleared]);
		for (const secret of [id, subject, FROM]) expect(text).not.toContain(secret);
	});
});

describe("the columns", () => {
	it("come with the mailbox's database from the release before, and rewrite nothing", async () => {
		const address = "upgraded-phishing@example.com";
		expect((await createMailbox(as("owner").cookie, address)).status).toBe(201);
		await inMailbox((sql, storage) => {
			sql.exec(`ALTER TABLE emails DROP COLUMN phishing_reported_at`);
			sql.exec(`ALTER TABLE emails DROP COLUMN phishing_reported_by`);
			sql.exec(`DELETE FROM d1_migrations WHERE name = '28_phishing_mark'`);
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, body)
				 VALUES ('before-marks', 'inbox', 'From the release before', ?2, ?1, '2026-11-01T00:00:00.000Z', 'x')`,
				address,
				FROM,
			);
			applyMigrations(sql, mailboxMigrations, storage);
		}, address);
		const base = path(address);
		const shown = await json<{ phishing: unknown }>(
			await as("owner").fetch(`${base}/emails/before-marks`),
		);
		expect(shown.phishing).toBeNull();
		expect((await report("owner", "before-marks", base)).status).toBe(200);
		expect((await rowOf("before-marks", address)).folder_id).toBe("spam");
	});
});
