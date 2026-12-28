/**
 * Tier 3: snooze (ADR-0010, decisions 1 to 5, 9 and 10), in the Workers runtime.
 *
 * - who may: the four routes need the right to change the mailbox; a reader is refused, someone
 *   without a membership is told nothing, nobody is served without a session or from another
 *   origin; a message of another mailbox is not here;
 * - snoozing takes what is in the Inbox to Snoozed with its time and its place, and refuses a
 *   time that is not still to come; Snoozed lists by the time things come back, soonest first;
 * - the alarm wakes snoozed mail before outgoing mail, never skips one, does nothing twice, and
 *   what comes back is unread, at the top of the Inbox, and told as new mail;
 * - an answer wakes a conversation at once; moving, deleting or reporting ends a snooze, and
 *   undoing such a move snoozes again; nothing is moved into Snoozed by a move;
 * - deleting the mailbox leaves nothing scheduled; the migration comes with the database of the
 *   release before it.
 */
import { runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
	applyMigrations,
	mailboxMigrations,
} from "../../modules/mail/worker/durableObject/migrations.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import { asked, createMailbox, json, mime, request } from "./helpers.ts";
import { counters } from "./live-helpers.ts";
import {
	as,
	DESK,
	deliver,
	inMailbox,
	M,
	OTHER,
	path,
	people,
	rows,
	signedInAgain,
} from "./rules-helpers.ts";
import { alarmOf, HOUR, MINUTE, objectOf, wake, wakeNow } from "./sending-helpers.ts";

const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const post = (who: string, to: string, body?: unknown) => as(who).post(to, body);

interface Row {
	id: string;
	folder_id: string;
	read: number;
	snoozed_until: string | null;
	snoozed_from: string | null;
	muted: number;
}
const rowOf = async (id: string, mailbox = DESK) =>
	(
		await rows<Row>(
			`SELECT id, folder_id, read, snoozed_until, snoozed_from, muted FROM emails WHERE id = ?1`,
			mailbox,
			id,
		)
	)[0];

let n = 0;
/** Delivers a new conversation to the Inbox and gives the id of its message. */
async function arrives(subject: string, mailbox = DESK): Promise<string> {
	n += 1;
	const { rejections, threw } = await deliver(
		mime({
			From: "Ada <ada@sender.test>",
			To: mailbox,
			Subject: subject,
			"Message-ID": `<snooze-${n}@sender.test>`,
		}),
		{ to: mailbox },
	);
	expect({ rejections, threw }).toEqual({ rejections: [], threw: null });
	const found = await rows<{ id: string }>(
		`SELECT id FROM emails WHERE subject = ?1`,
		mailbox,
		subject,
	);
	return String(found[0]?.id);
}

/** Delivers an answer to the message `first` of a conversation, and gives its id. */
async function answers(firstId: string, subject: string, extra: Record<string, string> = {}) {
	const first = (
		await rows<{ message_id: string }>(`SELECT message_id FROM emails WHERE id = ?1`, DESK, firstId)
	)[0];
	n += 1;
	const answer = `Re: ${subject} ${n}`;
	await deliver(
		mime({
			From: "Ada <ada@sender.test>",
			To: DESK,
			Subject: `Re: ${subject}`,
			"Message-ID": `<answer-${n}@sender.test>`,
			"In-Reply-To": `<${first?.message_id}>`,
			References: `<${first?.message_id}>`,
			"X-Answer": answer,
			...extra,
		}),
	);
	const found = await rows<{ id: string }>(
		`SELECT id FROM emails WHERE message_id = ?1`,
		DESK,
		`answer-${n}@sender.test`,
	);
	return String(found[0]?.id);
}

const snooze = (id: string, until: string, who = "owner", mailbox = DESK) =>
	post(who, `${path(mailbox)}/emails/${id}/snooze`, { until });
const unsnooze = (id: string, who = "owner") => post(who, `${M}/emails/${id}/unsnooze`);

/** Makes every snoozed message of the mailbox due: its time is a second ago. */
const due = (ids?: string[]) =>
	inMailbox((sql) => {
		const past = new Date(Date.now() - 1000).toISOString();
		if (ids === undefined) {
			sql.exec(`UPDATE emails SET snoozed_until = ?1 WHERE folder_id = 'snoozed'`, past);
		} else {
			for (const id of ids) {
				sql.exec(`UPDATE emails SET snoozed_until = ?1 WHERE id = ?2`, past, id);
			}
		}
	});

beforeAll(async () => {
	await people();
});

describe("who may snooze", () => {
	const routes = ["snooze", "unsnooze", "mute", "unmute"];

	it("the four routes are in the route table and need the right to change the mailbox", () => {
		for (const route of routes) {
			expect(
				ROUTE_TABLE.find(
					(entry) => entry.path === `/api/v1/mailboxes/:mailboxId/emails/:emailId/${route}`,
				),
				route,
			).toEqual({
				method: "POST",
				path: `/api/v1/mailboxes/:mailboxId/emails/:emailId/${route}`,
				right: "mailbox.write",
			});
		}
	});

	it("a reader is refused all four and nothing changes", async () => {
		const id = await arrives("A reader looks");
		for (const route of routes) {
			const res = await post("reader", `${M}/emails/${id}/${route}`, { until: at(HOUR) });
			expect(res.status, route).toBe(403);
		}
		expect(await rowOf(id)).toMatchObject({ folder_id: "inbox", muted: 0, snoozed_until: null });
	});

	it("a sender may snooze and mute, as moving needs", async () => {
		const id = await arrives("A sender snoozes");
		expect((await snooze(id, at(HOUR), "sender")).status).toBe(200);
		expect((await unsnooze(id, "sender")).status).toBe(200);
		expect((await post("sender", `${M}/emails/${id}/mute`)).status).toBe(200);
		expect((await post("sender", `${M}/emails/${id}/unmute`)).status).toBe(200);
	});

	it("someone without a membership, and an administrator without one, is told nothing", async () => {
		const id = await arrives("Not theirs");
		for (const who of ["outsider", "admin"]) {
			for (const route of routes) {
				const res = await post(who, `${M}/emails/${id}/${route}`, { until: at(HOUR) });
				expect(res.status, `${who} ${route}`).toBe(404);
			}
		}
		expect(await rowOf(id)).toMatchObject({ folder_id: "inbox", muted: 0 });
	});

	it("nobody is served without a session, or from another origin", async () => {
		const id = await arrives("No session");
		for (const route of routes) {
			const bare = await request(`${M}/emails/${id}/${route}`, {
				method: "POST",
				body: JSON.stringify({ until: at(HOUR) }),
			});
			expect(bare.status, route).toBe(401);
			const elsewhere = await as("owner").fetch(`${M}/emails/${id}/${route}`, {
				method: "POST",
				body: JSON.stringify({ until: at(HOUR) }),
				headers: { origin: "https://elsewhere.test" },
			});
			expect(elsewhere.status, route).toBe(403);
		}
		expect(await rowOf(id)).toMatchObject({ folder_id: "inbox", muted: 0 });
	});

	it("a message of another mailbox is not here, though the owner has both", async () => {
		const elsewhere = await arrives("In the other mailbox", OTHER);
		for (const route of routes) {
			const res = await post("owner", `${M}/emails/${elsewhere}/${route}`, { until: at(HOUR) });
			expect(res.status, route).toBe(404);
		}
		expect(await rowOf(elsewhere, OTHER)).toMatchObject({ folder_id: "inbox", muted: 0 });
	});
});

describe("snoozing", () => {
	it("takes what is in the Inbox to Snoozed, with the time it comes back and where it was", async () => {
		const id = await arrives("Later, please");
		const until = at(3 * HOUR);
		const res = await snooze(id, until);
		expect(res.status).toBe(200);
		expect(await json(res)).toEqual({ status: "snoozed", messages: 1, until });
		expect(await rowOf(id)).toMatchObject({
			folder_id: "snoozed",
			snoozed_until: until,
			snoozed_from: "inbox",
		});
		// Snoozed is where it is, and nowhere else: the Inbox no longer lists it.
		const inbox = await json<{ emails: { id: string }[] }>(
			await as("owner").fetch(`${M}/emails?folder=inbox&threaded=true&limit=100`),
		);
		expect(inbox.emails.map((line) => line.id)).not.toContain(id);
		expect(await alarmOf(DESK)).toBeLessThanOrEqual(Date.parse(until));
		await unsnooze(id);
	});

	it("takes every message of the conversation that is in the Inbox, and no other", async () => {
		const first = await arrives("Two of them");
		const second = await answers(first, "Two of them");
		const archived = await answers(first, "Two of them");
		expect(
			(await post("owner", `${M}/emails/${archived}/move`, { folderId: "archive" })).status,
		).toBe(200);
		const res = await snooze(second, at(HOUR));
		expect(await json(res)).toMatchObject({ messages: 2 });
		expect((await rowOf(first))?.folder_id).toBe("snoozed");
		expect((await rowOf(second))?.folder_id).toBe("snoozed");
		expect(await rowOf(archived)).toMatchObject({ folder_id: "archive", snoozed_until: null });
		await unsnooze(first);
	});

	it("refuses a time in the past, now, and what is not a time, and changes nothing", async () => {
		const id = await arrives("Not in the past");
		for (const until of [at(-MINUTE), new Date().toISOString()]) {
			const res = await snooze(id, until);
			expect(res.status, until).toBe(400);
			expect(await json(res)).toMatchObject({ code: "PAST" });
		}
		for (const body of [{ until: "tomorrow" }, {}, { until: at(HOUR), more: 1 }, null]) {
			const res = await post("owner", `${M}/emails/${id}/snooze`, body);
			expect(res.status, JSON.stringify(body)).toBe(400);
		}
		expect(await rowOf(id)).toMatchObject({ folder_id: "inbox", snoozed_until: null });
	});

	it("says so when nothing of the conversation is in the Inbox, and when there is no such message", async () => {
		const id = await arrives("Archived first");
		await post("owner", `${M}/emails/${id}/move`, { folderId: "archive" });
		const res = await snooze(id, at(HOUR));
		expect(res.status).toBe(409);
		expect(await json(res)).toMatchObject({ code: "NOT_IN_INBOX" });
		expect((await snooze("no-such-message", at(HOUR))).status).toBe(404);
		expect((await rowOf(id))?.folder_id).toBe("archive");
	});

	it("lists Snoozed by the time things come back, soonest first, each line saying when", async () => {
		const late = await arrives("Comes back last");
		const soon = await arrives("Comes back first");
		const middle = await arrives("Comes back between");
		await snooze(late, at(9 * HOUR));
		await snooze(soon, at(7 * HOUR));
		await snooze(middle, at(8 * HOUR));
		for (const threaded of ["true", "false"]) {
			const list = await json<{ emails: { id: string; snoozed_until: string | null }[] }>(
				await as("owner").fetch(`${M}/emails?folder=snoozed&threaded=${threaded}&limit=100`),
			);
			const ours = list.emails.filter((line) => [late, soon, middle].includes(line.id));
			expect(
				ours.map((line) => line.id),
				threaded,
			).toEqual([soon, middle, late]);
			expect(ours.every((line) => typeof line.snoozed_until === "string")).toBe(true);
		}
		// The place it came from is the mailbox's own: no answer gives it.
		const one = await json<Record<string, unknown>>(await as("owner").fetch(`${M}/emails/${soon}`));
		expect(one.snoozed_from).toBeUndefined();
		expect(typeof one.snoozed_until).toBe("string");
		await unsnooze(late);
		await unsnooze(soon);
		await unsnooze(middle);
	});

	it("finds what is snoozed with in:snoozed", async () => {
		const id = await arrives("Found where it waits");
		await snooze(id, at(HOUR));
		const found = await json<{ emails: { id: string; folder_id: string }[] }>(
			await as("owner").post(`${M}/search`, asked(`folder=snoozed&query=waits`)),
		);
		expect(found.emails.map((line) => line.id)).toEqual([id]);
		await unsnooze(id);
	});
});

describe("the alarm wakes snoozed mail", () => {
	it("brings it back where it was, unread, at the top of the Inbox, and tells it as new mail", async () => {
		const id = await arrives("Back again");
		await as("owner").fetch(`${M}/emails/${id}`, {
			method: "PUT",
			body: JSON.stringify({ read: true }),
		});
		// Newer mail arrives meanwhile: the conversation that comes back is above it.
		await snooze(id, at(HOUR));
		const newer = await arrives("Arrived while it was snoozed");
		await due([id]);
		const before = await counters(DESK);
		await wakeNow(DESK);
		const row = await rowOf(id);
		expect(row).toMatchObject({ folder_id: "inbox", read: 0, snoozed_from: null });
		const after = await counters(DESK);
		expect(after.delivery).toBe(before.delivery + 1);
		expect(after.mail).toBeGreaterThan(before.mail);
		const inbox = await json<{ emails: { id: string }[] }>(
			await as("owner").fetch(`${M}/emails?folder=inbox&threaded=true&limit=5`),
		);
		const order = inbox.emails.map((line) => line.id);
		expect(order[0]).toBe(id);
		expect(order.indexOf(newer)).toBeGreaterThan(0);
		const flat = await json<{ emails: { id: string }[] }>(
			await as("owner").fetch(`${M}/emails?folder=inbox&limit=5`),
		);
		expect(flat.emails[0]?.id).toBe(id);
	});

	it("does nothing the second time, and a run that is late wakes everything that is due", async () => {
		const one = await arrives("Late one");
		const two = await arrives("Late two");
		const notYet = await arrives("Not yet");
		await snooze(one, at(HOUR));
		await snooze(two, at(2 * HOUR));
		await snooze(notYet, at(5 * HOUR));
		await due([one, two]);
		await wakeNow(DESK);
		expect((await rowOf(one))?.folder_id).toBe("inbox");
		expect((await rowOf(two))?.folder_id).toBe("inbox");
		expect((await rowOf(notYet))?.folder_id).toBe("snoozed");
		const before = await counters(DESK);
		const held = await rows(`SELECT id, folder_id, read, snoozed_until FROM emails ORDER BY id`);
		await wakeNow(DESK);
		expect(await rows(`SELECT id, folder_id, read, snoozed_until FROM emails ORDER BY id`)).toEqual(
			held,
		);
		// Nothing came back, so nothing is told as new mail. (Setting the alarm again is itself
		// counted as a change of the database, so the counter of mail may move: docs/status.md.)
		expect((await counters(DESK)).delivery).toBe(before.delivery);
		// Never skips one: the alarm is set again, to the next time.
		expect(await alarmOf(DESK)).toBe(Date.parse(String((await rowOf(notYet))?.snoozed_until)));
		await unsnooze(notYet);
	});

	it("is set to the earliest time, also when a later snooze came first, and taken off when nothing waits", async () => {
		const later = await arrives("Snoozed long");
		const sooner = await arrives("Snoozed short");
		const far = at(10 * HOUR);
		const near = at(4 * HOUR);
		await snooze(later, far);
		expect(await alarmOf(DESK)).toBe(Date.parse(far));
		await snooze(sooner, near);
		expect(await alarmOf(DESK)).toBe(Date.parse(near));
		await unsnooze(sooner);
		expect(await alarmOf(DESK)).toBe(Date.parse(far));
		await unsnooze(later);
		expect(await alarmOf(DESK)).toBeNull();
	});

	it("wakes snoozed mail before outgoing mail leaves, in the same run", async () => {
		const id = await arrives("Woken before the send");
		await snooze(id, at(HOUR));
		// A message to send, whose time has come with the snooze's.
		const sent = await as("owner").post(`${M}/emails`, {
			to: "someone@elsewhere.test",
			from: DESK,
			subject: "Leaves after the waking",
			html: "<p>Hello</p>",
			send_at: at(HOUR),
		});
		expect(sent.status).toBe(202);
		await due([id]);
		await inMailbox((sql) =>
			sql.exec(
				`UPDATE submissions SET send_at = ?1 WHERE state = 'waiting'`,
				new Date(Date.now() - 1000).toISOString(),
			),
		);
		/** Where the snoozed message was when the send binding was called. */
		const seen: string[] = [];
		await runInDurableObject(await objectOf(DESK), (instance, state) => {
			const object = instance as unknown as { env: object; answerWithinMs: number };
			const binding = {
				send: async () => {
					const place = [
						...state.storage.sql.exec(`SELECT folder_id FROM emails WHERE id = ?1`, id),
					][0]?.folder_id;
					seen.push(String(place));
					return { messageId: "<taken@service.test>" };
				},
			};
			object.env = Object.create(object.env, { EMAIL: { value: binding, enumerable: true } });
		});
		await wakeNow(DESK);
		expect(seen).toEqual(["inbox"]);
	});

	it("wakes a message in Snoozed that has no time, so nothing stays there for ever", async () => {
		const id = await arrives("No time at all");
		await snooze(id, at(HOUR));
		await inMailbox((sql) => sql.exec(`UPDATE emails SET snoozed_until = NULL WHERE id = ?1`, id));
		await wakeNow(DESK);
		expect((await rowOf(id))?.folder_id).toBe("inbox");
	});
});

describe("ending a snooze", () => {
	it("an answer wakes the conversation at once, unread", async () => {
		const first = await arrives("Answered while snoozed");
		await snooze(first, at(5 * HOUR));
		const answer = await answers(first, "Answered while snoozed");
		expect(await rowOf(first)).toMatchObject({ folder_id: "inbox", read: 0, snoozed_from: null });
		expect((await rowOf(answer))?.folder_id).toBe("inbox");
		expect((await unsnooze(first)).status).toBe(409);
	});

	it("unsnooze brings it back now, and says so when nothing is snoozed", async () => {
		const id = await arrives("Back by hand");
		await snooze(id, at(HOUR));
		const res = await unsnooze(id);
		expect(res.status).toBe(200);
		expect(await json(res)).toEqual({ status: "unsnoozed", messages: 1 });
		expect(await rowOf(id)).toMatchObject({ folder_id: "inbox", snoozed_from: null });
		const again = await unsnooze(id);
		expect(again.status).toBe(409);
		expect(await json(again)).toMatchObject({ code: "NOT_SNOOZED" });
		expect((await unsnooze("no-such-message")).status).toBe(404);
	});

	it("moving, deleting or reporting a snoozed conversation ends its snooze", async () => {
		for (const folderId of ["archive", "trash", "spam"]) {
			const id = await arrives(`Moved to ${folderId}`);
			await snooze(id, at(HOUR));
			expect((await post("owner", `${M}/emails/${id}/move`, { folderId })).status).toBe(200);
			expect(await rowOf(id)).toMatchObject({
				folder_id: folderId,
				snoozed_until: null,
				snoozed_from: null,
			});
			await due();
			await wakeNow(DESK);
			// The alarm does not bring back what a person moved.
			expect((await rowOf(id))?.folder_id, folderId).toBe(folderId);
		}
	});

	it("a deed on the line ends the snooze, and undoing it snoozes again with the same time", async () => {
		const id = await arrives("Archived from Snoozed");
		const until = at(6 * HOUR);
		await snooze(id, until);
		const done = await json<{ deed: string }>(
			await post("owner", `${M}/bulk`, { ids: [id], change: { move: "archive" } }),
		);
		expect(await rowOf(id)).toMatchObject({ folder_id: "archive", snoozed_until: null });
		expect((await post("owner", `${M}/bulk/${done.deed}/undo`)).status).toBe(200);
		expect(await rowOf(id)).toMatchObject({
			folder_id: "snoozed",
			snoozed_until: until,
			snoozed_from: "inbox",
		});
		expect(await alarmOf(DESK)).toBeLessThanOrEqual(Date.parse(until));
		await unsnooze(id);
	});

	it("nothing is moved into Snoozed but by snoozing", async () => {
		const id = await arrives("Not by a move");
		const moved = await post("owner", `${M}/emails/${id}/move`, { folderId: "snoozed" });
		expect(moved.status).toBe(400);
		expect(await json(moved)).toMatchObject({ code: "NOT_A_TARGET" });
		const deed = await post("owner", `${M}/bulk`, { ids: [id], change: { move: "snoozed" } });
		expect(deed.status).toBe(400);
		expect(await rowOf(id)).toMatchObject({ folder_id: "inbox", snoozed_until: null });
	});
});

describe("the mailbox's lifetime", () => {
	it("deleting the mailbox leaves nothing scheduled and no snoozed row", async () => {
		const mailbox = "gone@example.com";
		expect((await createMailbox(as("owner").cookie, mailbox)).status).toBe(201);
		const id = await arrives("Snoozed when it went", mailbox);
		expect((await snooze(id, at(HOUR), "owner", mailbox)).status).toBe(200);
		expect(await alarmOf(mailbox)).not.toBeNull();
		// Deleting a mailbox needs fresh proof.
		const owner = await signedInAgain("owner");
		const deleted = await owner.fetch(path(mailbox), { method: "DELETE" });
		expect(deleted.status).toBe(200);
		expect(await alarmOf(mailbox)).toBeNull();
		expect(await rows(`SELECT id FROM emails`, mailbox)).toEqual([]);
		// The run that would have woken it finds nothing to run.
		expect(await wake(mailbox)).toBe(false);
	});

	it("gets the place and the columns from the release before it, and changes no message", async () => {
		const id = await arrives("Here before the release");
		await inMailbox((sql, storage) => {
			sql.exec(`DROP INDEX idx_emails_snoozed`);
			sql.exec(`ALTER TABLE emails DROP COLUMN snoozed_until`);
			sql.exec(`ALTER TABLE emails DROP COLUMN snoozed_from`);
			sql.exec(`ALTER TABLE emails DROP COLUMN muted`);
			// A message in Snoozed cannot exist before the release: none is left there.
			sql.exec(`UPDATE emails SET folder_id = 'inbox' WHERE folder_id = 'snoozed'`);
			sql.exec(`DELETE FROM folders WHERE id = 'snoozed'`);
			sql.exec(`DELETE FROM d1_migrations WHERE name = '20_snooze_mute'`);
			applyMigrations(sql, mailboxMigrations, storage);
		});
		expect(mailboxMigrations.map((one) => one.name)).toContain("20_snooze_mute");
		expect(await rowOf(id)).toEqual({
			id,
			folder_id: "inbox",
			read: 0,
			snoozed_until: null,
			snoozed_from: null,
			muted: 0,
		});
		const folders = await json<{ id: string }[]>(await as("owner").fetch(`${M}/folders`));
		expect(folders.map((one) => one.id)).toContain("snoozed");
		expect(await rows(`SELECT COUNT(*) AS n FROM emails WHERE muted = 1`)).toEqual([{ n: 0 }]);
		// And it works: the place takes a snooze again.
		expect((await snooze(id, at(HOUR))).status).toBe(200);
		await unsnooze(id);
	});
});
