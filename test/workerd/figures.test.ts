// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: figures (ADR-0019, decisions 1, 2, 5 and 7; boundary B4).
 *
 * - a mailbox's figures are its members': an owner, a sender and a reader read them; someone
 *   without a membership is told the mailbox does not exist, whatever they manage, with the same
 *   answer as for a mailbox that does not exist; nobody signed in is refused;
 * - the instance's figures are for whoever manages the instance: an owner and an administrator
 *   read them, a member is refused, nobody signed in is refused;
 * - another origin's page is told nothing it may read;
 * - arrived counts the rows filed by the arrival of mail and nothing else: a draft deleted to
 *   Trash, a message waiting in Scheduled, a sent message moved to the Inbox and another mailbox's
 *   mail are nothing; sent counts what left, with the automatic reply said apart; waiting and
 *   not sent are what the rail says;
 * - neither answer holds an address, a subject, a name or a body, after messages full of each;
 * - a person cannot make a message count as an automatic reply by writing the reply's mark;
 * - the instance's activity counts only the kinds about the instance, only in the last thirty
 *   days, and never a kind it does not know.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { InstanceFigures } from "../../apps/podbay/shared/figures.ts";
import { lastDays } from "../../packages/contract/days.ts";
import { on } from "./auto-reply-helpers.ts";
import { createMailbox, json, mime, request, testEnv } from "./helpers.ts";
import { as, DESK, deliver, ids, M, OTHER, path, people } from "./rules-helpers.ts";
import { type FakeSender, fakeSender, HOUR, letLeave, placeOf } from "./sending-helpers.ts";

/** Words that stand for mail and for people: wherever a test can put content, it puts this. */
const MARK = "QZXMARKQZX";
/** A mailbox the instance's owner made for someone else, and is not a member of. */
const ELSEWHERE = "elsewhere@example.com";
const NOWHERE = "nowhere@example.com";

interface Day {
	day: string;
	arrived: number;
	sent: number;
	automatic: number;
}
interface MailboxFigures {
	days: Day[];
	waiting: number;
	notSent: number;
}

let fake: FakeSender;
const figuresOf = (who: string, address = DESK) => as(who).fetch(`${path(address)}/figures`);
const total = (days: Day[], key: "arrived" | "sent" | "automatic") =>
	days.reduce((sum, one) => sum + one[key], 0);

/** A message from a stranger, with the mark in every part a person could see. */
const marked = (to: string, subject: string) =>
	mime(
		{
			From: `${MARK} Ada <ada.${MARK.toLowerCase()}@sender.test>`,
			To: to,
			Subject: `${subject} ${MARK}`,
		},
		`Body ${MARK}`,
	);

async function send(subject: string, more: Record<string, unknown> = {}): Promise<string> {
	const res = await as("owner").post(`${M}/emails`, {
		to: `${MARK.toLowerCase()}@elsewhere.test`,
		from: DESK,
		subject: `${subject} ${MARK}`,
		html: `<p>${MARK}</p>`,
		...more,
	});
	expect(res.status, subject).toBe(202);
	return (await json<{ id: string }>(res)).id;
}

beforeAll(async () => {
	await people();
	fake = await fakeSender(DESK);
	expect(
		(await createMailbox(as("owner").cookie, ELSEWHERE, { ownerUserId: ids.sender })).status,
	).toBe(201);

	// Two arrivals here, and one in another mailbox of the same owner.
	for (const subject of ["First", "Second"]) {
		expect((await deliver(marked(DESK, subject))).rejections).toEqual([]);
	}
	expect((await deliver(marked(OTHER, "Elsewhere"), { to: OTHER })).rejections).toEqual([]);

	// A draft written here and deleted to Trash.
	const draft = await as("owner").post(`${M}/drafts`, {
		to: "to@elsewhere.test",
		subject: `Draft ${MARK}`,
		body: `<p>${MARK}</p>`,
	});
	expect(draft.status).toBe(201);
	const draftId = (await json<{ id: string }>(draft)).id;
	const trashed = await as("owner").post(`${M}/emails/${draftId}/move`, { folderId: "trash" });
	expect(trashed.status).toBe(200);

	// A message that left, then moved to the Inbox.
	const left = await send("Left");
	await letLeave(DESK);
	expect(await placeOf(DESK, left)).toBe("sent");
	const moved = await as("owner").post(`${M}/emails/${left}/move`, { folderId: "inbox" });
	expect(moved.status).toBe(200);

	// A message the service refused: a draft again, marked not sent.
	fake.next = [{ code: "E_RECIPIENT_SUPPRESSED" }];
	const refused = await send("Refused");
	await letLeave(DESK);
	expect(await placeOf(DESK, refused)).toBe("draft");

	// The automatic reply, which a stranger's message causes.
	await on();
	expect((await deliver(marked(DESK, "Answered"), { from: "bo@sender.test" })).rejections).toEqual(
		[],
	);
	await letLeave(DESK);

	// Last, so nothing lets it leave: a message that waits for its time.
	const later = await send("Later", { send_at: new Date(Date.now() + HOUR).toISOString() });
	expect(await placeOf(DESK, later)).toBe("scheduled");
});

describe("who reads a mailbox's figures", () => {
	it("every member of it: an owner, a sender and a reader", async () => {
		for (const who of ["owner", "sender", "reader"]) {
			expect((await figuresOf(who)).status, who).toBe(200);
		}
	});

	it("nobody without a membership, whatever they manage, told as of a mailbox that does not exist", async () => {
		const none = await figuresOf("owner", NOWHERE);
		expect(none.status).toBe(404);
		const nothing = await none.text();
		for (const [who, address] of [
			["outsider", DESK],
			["admin", DESK],
			// The instance's owner made this mailbox for someone else and is not a member of it.
			["owner", ELSEWHERE],
		] as const) {
			const res = await figuresOf(who, address);
			expect(res.status, `${who} at ${address}`).toBe(404);
			expect(await res.text(), `${who} at ${address}`).toBe(nothing);
		}
		// Its owner reads them.
		expect((await figuresOf("sender", ELSEWHERE)).status).toBe(200);
	});

	it("nobody signed in", async () => {
		const res = await request(`${M}/figures`);
		expect(res.status).toBe(401);
	});

	it("tells another origin's page nothing it may read", async () => {
		const foreign = await request(`${M}/figures`, {
			cookie: as("owner").cookie,
			headers: { origin: "https://evil.test" },
		});
		expect(foreign.headers.get("access-control-allow-origin")).toBeNull();
		expect(foreign.headers.get("cross-origin-resource-policy")).toBe("same-origin");
	});
});

describe("what a mailbox's figures count", () => {
	it("thirty UTC days, oldest first, each with three numbers, two counts of now, and how full", async () => {
		const figures = await json<MailboxFigures>(await figuresOf("reader"));
		// How full the mailbox is joined them with ADR-0027 (decision 10): `full-mailbox.test.ts`.
		expect(Object.keys(figures).sort()).toEqual(["days", "notSent", "storage", "waiting"]);
		expect(figures.days.map((one) => one.day)).toEqual(lastDays(Date.now()));
		for (const one of figures.days) {
			expect(Object.keys(one).sort()).toEqual(["arrived", "automatic", "day", "sent"]);
		}
	});

	it("arrived: the mail that arrived here, and not a draft, a waiting or a sent message", async () => {
		const figures = await json<MailboxFigures>(await figuresOf("owner"));
		// Two from Ada, one from Bo. The draft in Trash, the message waiting, the one that left
		// and was moved to the Inbox, and the mail of the other mailbox are nothing here.
		expect(total(figures.days, "arrived")).toBe(3);
		const other = await json<MailboxFigures>(await figuresOf("owner", OTHER));
		expect(total(other.days, "arrived")).toBe(1);
		expect(total(other.days, "sent")).toBe(0);
	});

	it("sent: what left, wherever it is now, with the automatic reply said apart", async () => {
		const figures = await json<MailboxFigures>(await figuresOf("owner"));
		expect(total(figures.days, "sent")).toBe(2);
		expect(total(figures.days, "automatic")).toBe(1);
		expect(fake.calls).toHaveLength(3);
	});

	it("waiting and not sent: what the rail says beside Scheduled and Drafts", async () => {
		const figures = await json<MailboxFigures>(await figuresOf("owner"));
		expect(figures.waiting).toBe(1);
		expect(figures.notSent).toBe(1);
		const places = await json<{ id: string; waiting?: number; notSent?: number }[]>(
			await as("owner").fetch(`${M}/folders`),
		);
		expect(places.find((place) => place.id === "scheduled")?.waiting).toBe(figures.waiting);
		expect(places.find((place) => place.id === "draft")?.notSent).toBe(figures.notSent);
	});

	it("holds no address, subject, name or body", async () => {
		for (const address of [DESK, OTHER]) {
			const text = await (await figuresOf("owner", address)).text();
			expect(text).not.toContain(MARK);
			expect(text.toLowerCase()).not.toContain(MARK.toLowerCase());
			expect(text).not.toContain("@");
			expect(text).not.toContain("sender.test");
		}
	});
});

describe("the instance's figures", () => {
	const figures = (who: string) => as(who).fetch("/api/v1/instance/figures");

	beforeAll(async () => {
		const now = Date.now();
		const iso = (ms: number) => new Date(ms).toISOString();
		const day = 86_400_000;
		// Invitations: one waits, one expired, one accepted, one withdrawn. Each names an address.
		const invitation = testEnv.DB.prepare(
			`insert into "invitations" ("id", "email", "role", "token_hash", "expires_at", "created_at", "accepted_at", "revoked_at")
			 values (?1, ?2, 'member', ?3, ?4, ?5, ?6, ?7)`,
		);
		await testEnv.DB.batch([
			invitation.bind("inv_1", `${MARK}1@x.test`, "h1", iso(now + day), iso(now), null, null),
			invitation.bind("inv_2", `${MARK}2@x.test`, "h2", iso(now - 1), iso(now - day), null, null),
			invitation.bind("inv_3", `${MARK}3@x.test`, "h3", iso(now + day), iso(now), iso(now), null),
			invitation.bind("inv_4", `${MARK}4@x.test`, "h4", iso(now + day), iso(now), null, iso(now)),
		]);
		// Entries of the log put there directly: one counted kind today, one about the inside of
		// a mailbox, one of a kind the reader does not know, and a counted one forty days ago.
		const entry = testEnv.DB.prepare(
			`insert into "audit" ("id", "at", "actor_user_id", "action", "target", "detail")
			 values (?1, ?2, ?3, ?4, ?5, ?6)`,
		);
		await testEnv.DB.batch([
			entry.bind("a_1", iso(now), ids.admin, "key.created", MARK, `name: ${MARK}`),
			entry.bind("a_2", iso(now), ids.admin, "mailbox.bulk", DESK, MARK),
			entry.bind("a_3", iso(now), ids.admin, "mailbox.read_by_someone", DESK, MARK),
			entry.bind("a_4", iso(now - 40 * day), ids.admin, "invitation.created", MARK, MARK),
		]);
	});

	it("are read by an owner and an administrator of the instance", async () => {
		for (const who of ["owner", "admin"]) expect((await figures(who)).status, who).toBe(200);
	});

	it("are refused to a member of the instance, also an owner of a mailbox, and to nobody signed in", async () => {
		for (const who of ["sender", "reader", "outsider"]) {
			const res = await figures(who);
			expect(res.status, who).toBe(403);
			expect(await res.json(), who).toEqual({ error: "Forbidden", code: "FORBIDDEN" });
		}
		expect((await request("/api/v1/instance/figures")).status).toBe(401);
	});

	it("tell another origin's page nothing it may read", async () => {
		const foreign = await request("/api/v1/instance/figures", {
			cookie: as("owner").cookie,
			headers: { origin: "https://evil.test" },
		});
		expect(foreign.headers.get("access-control-allow-origin")).toBeNull();
		expect(foreign.headers.get("cross-origin-resource-policy")).toBe("same-origin");
	});

	it("count people by role, mailboxes and the invitations that wait", async () => {
		const answer = await json<InstanceFigures>(await figures("admin"));
		expect(answer.people).toEqual({ owner: 1, admin: 1, member: 3 });
		expect(answer.mailboxes).toBe(3);
		expect(answer.invitationsWaiting).toBe(1);
	});

	it("count the kinds about the instance, in the last thirty days, and nothing else", async () => {
		const answer = await json<InstanceFigures>(await figures("owner"));
		expect(answer.activity.map((one) => one.day)).toEqual(lastDays(Date.now()));
		const totals: Record<string, number> = {};
		for (const one of answer.activity) {
			for (const [kind, count] of Object.entries(one.counts)) {
				totals[kind] = (totals[kind] ?? 0) + (count ?? 0);
			}
		}
		// The setup, three mailboxes made, and the key put there. Not the automatic reply turned
		// on, not the deed on many conversations, not a kind the reader does not know, and not
		// the invitation of forty days ago.
		expect(totals).toEqual({ "setup.owner_created": 1, "mailbox.created": 3, "key.created": 1 });
	});

	it("hold no address, name or word of what was written", async () => {
		const text = await (await figures("owner")).text();
		expect(text).not.toContain(MARK);
		expect(text).not.toContain("@");
		expect(text).not.toContain("example.com");
	});
});

/**
 * Last in the file, so the mailbox it makes is not in the instance's counts above: the file's
 * tests run in their order, in one instance.
 */
describe("the automatic reply's mark", () => {
	const WORDS = "words@example.com";
	/** The text the figures look for in a stored header list, as a person could write it. */
	const LOOKALIKE = '"key":"auto-submitted"';

	beforeAll(async () => {
		expect((await createMailbox(as("owner").cookie, WORDS)).status).toBe(201);
		await fakeSender(WORDS);
	});

	it("is not made by a person's words: a subject and a name that hold its text are no automatic reply", async () => {
		const res = await as("owner").post(`${path(WORDS)}/emails`, {
			to: "to@elsewhere.test",
			from: { email: WORDS, name: `Ada ${LOOKALIKE}` },
			subject: `Hello ${LOOKALIKE}`,
			html: `<p>${LOOKALIKE}</p>`,
		});
		expect(res.status).toBe(202);
		const { id } = await json<{ id: string }>(res);
		await letLeave(WORDS);
		expect(await placeOf(WORDS, id)).toBe("sent");
		const figures = await json<MailboxFigures>(await figuresOf("owner", WORDS));
		expect(total(figures.days, "sent")).toBe(1);
		expect(total(figures.days, "automatic")).toBe(0);
	});
});
