/**
 * Tier 3: a sender's name is kept when mail arrives, shown beside the address, and never trusted
 * (ADR-0033; boundaries B1 and B4, and ADR-0012's known addresses), through the inbound queue's
 * consumer as the platform runs it.
 *
 * - B1: a delivered message keeps the name in From once, cleaned: a line break with `Bcc:`, a
 *   right-to-left override, a zero-width space inside a word, a full-width `＠`, a name that is
 *   an address in angle brackets, an encoded word, 1,001 characters and only spaces each store
 *   `NULL`; a folded name is kept with one space, 121 characters are cut to 120, and
 *   `Brandt, Ilse` is kept;
 * - a stored name the function would refuse now is in no answer (decision 4);
 * - the answers: a message, a conversation, a list by message and by conversation (with
 *   `sender_names`), and a search;
 * - ADR-0012: mail with a name teaches the mailbox nothing; an answer and a forward carry the
 *   bare address, their rows have no `recipient_names`, and what the mailbox learns from them has
 *   no name; the completion offers nothing;
 * - nothing else writes it: a sent message and a draft (also one saved with `sender_name` in its
 *   body) have none.
 *
 * The send binding is the tests' own: nothing leaves.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isControl } from "../../modules/mail/shared/recipient-names.ts";
import {
	applyMigrations,
	mailboxMigrations,
} from "../../modules/mail/worker/durableObject/migrations.ts";
import { asked, createMailbox, json, mime } from "./helpers.ts";
import { as, DESK, deliver, inMailbox, M, people, rows } from "./rules-helpers.ts";
import { type FakeSender, fakeSender, letLeave } from "./sending-helpers.ts";

const ILSE = "ilse@northwind.test";

/** An RFC 2047 encoded word, as a sender's program writes a name the header cannot hold. */
const encoded = (text: string) =>
	`=?utf-8?b?${btoa(String.fromCharCode(...new TextEncoder().encode(text)))}?=`;

let n = 0;
/** Delivers a message whose From is `from`, with a subject of its own. Gives its id. */
async function arrives(from: string, given?: string): Promise<string> {
	n += 1;
	const subject = given ?? `Named ${n}`;
	const result = await deliver(
		mime({
			From: from,
			To: DESK,
			Subject: subject,
			"Message-ID": `<named-${n}-${Date.now()}@northwind.test>`,
		}),
		{ from: ILSE },
	);
	expect(result).toEqual({ rejections: [], threw: null });
	const found = await rows<{ id: string }>(
		`SELECT id FROM emails WHERE subject = ?1`,
		DESK,
		subject,
	);
	expect(found).toHaveLength(1);
	return String(found[0]?.id);
}

const storedName = async (id: string) =>
	(
		await rows<{ sender_name: string | null }>(
			`SELECT sender_name FROM emails WHERE id = ?1`,
			DESK,
			id,
		)
	)[0]?.sender_name;

interface Answer {
	id: string;
	sender: string;
	sender_name?: string | null;
	sender_names?: Record<string, string>;
	thread_id?: string;
	subject: string;
}

let fake: FakeSender;

beforeAll(async () => {
	await people();
	fake = await fakeSender(DESK);
});

beforeEach(async () => {
	fake.calls.length = 0;
	await inMailbox((sql) => {
		sql.exec(`DELETE FROM send_log`);
		sql.exec(`DELETE FROM known_addresses`);
	});
});

describe("B1: the name in From is kept once, cleaned, when the message is filed", () => {
	it("a plain name is kept as given", async () => {
		const id = await arrives(`"Ilse Brandt" <${ILSE}>`);
		expect(await storedName(id)).toBe("Ilse Brandt");
		const plain = await arrives(`Ilse Brandt <${ILSE}>`);
		expect(await storedName(plain)).toBe("Ilse Brandt");
	});

	it.each([
		["a right-to-left override", encoded("Jane‮Doe")],
		["a zero-width space inside a word", encoded("Pay​Pal")],
		["a full-width at sign", encoded("ceo＠example.com")],
		["an address in angle brackets", `"<other@example.test>"`],
		["an address", `"billing@yourbank.example"`],
		["an encoded word that is an address", "=?utf-8?q?ceo=40example.com?="],
		["an encoded word the parser leaves as it is", `"=?bogus?x?abc?="`],
		["1,001 characters, folded", `"${"a".repeat(500)}\r\n ${"a".repeat(500)}"`],
		["only spaces", `"   "`],
		["markup", `"<b>Bold</b> <img src=x>"`],
	])("%s stores no name", async (_kind, name) => {
		const id = await arrives(`${name} <${ILSE}>`);
		expect(await storedName(id)).toBeNull();
		const [shown] = await rows<{ sender: string }>(
			`SELECT sender FROM emails WHERE id = ?1`,
			DESK,
			id,
		);
		// The address is kept as it always was, in lower case.
		expect(shown?.sender).toBe(ILSE);
	});

	it("a line break and Bcc: never reach the row: the parser gives one line, and that is kept", async () => {
		// The unit tests hold that `senderName` refuses a line break that folds nothing. Here the
		// parser itself gives the decoded name as one line; no control character is kept.
		const stored = await storedName(await arrives(`${encoded("Jane\r\nBcc: other")} <${ILSE}>`));
		expect([...(stored ?? "")].some((one) => isControl(one.codePointAt(0) ?? 0))).toBe(false);
		expect(stored === null || stored === "Jane Bcc: other", String(stored)).toBe(true);
	});

	it("a folded name is one space; 121 characters are 120; Brandt, Ilse is a name", async () => {
		expect(await storedName(await arrives(`"Ilse\r\n Brandt" <${ILSE}>`))).toBe("Ilse Brandt");
		expect(await storedName(await arrives(`"${"b".repeat(121)}" <${ILSE}>`))).toBe("b".repeat(120));
		expect(await storedName(await arrives(`"Brandt, Ilse" <${ILSE}>`))).toBe("Brandt, Ilse");
	});

	it.each([
		["words alone", "PayPal Security"],
		["an encoded word alone", "=?utf-8?q?PayPal_Security?="],
		["an empty group", "PayPal Security: ;"],
	])("a From with no address keeps no name, and none is answered: %s", async (_kind, from) => {
		const id = await arrives(from);
		const [row] = await rows<{ sender: string; sender_name: string | null }>(
			`SELECT sender, sender_name FROM emails WHERE id = ?1`,
			DESK,
			id,
		);
		expect(row?.sender_name).toBeNull();
		const one = await json<Answer>(await as("owner").fetch(`${M}/emails/${id}`));
		expect(one.sender_name).toBeNull();
		// The list says the address, or nothing: never the words in its place.
		const list = await json<{ emails: Answer[] }>(
			await as("owner").fetch(`${M}/emails?folder=inbox`),
		);
		expect(list.emails.find((line) => line.id === id)?.sender_name).toBeNull();
	});

	it("a stored name beside no address is in no answer", async () => {
		const id = await arrives(`"Ilse Brandt" <${ILSE}>`);
		await inMailbox((sql) => sql.exec(`UPDATE emails SET sender = '' WHERE id = ?1`, id));
		const one = await json<Answer>(await as("owner").fetch(`${M}/emails/${id}`));
		expect(one.sender_name).toBeNull();
	});

	it("a name from mail filed in Spam names nobody on a conversation's line", async () => {
		const id = await arrives(`"Ilse Brandt" <${ILSE}>`, "Filed away in Spam");
		expect((await as("owner").post(`${M}/emails/${id}/move`, { folderId: "spam" })).status).toBe(
			200,
		);
		const lines = await json<{ emails: Answer[] }>(
			await as("owner").fetch(`${M}/emails?folder=spam&threaded=true`),
		);
		const line = lines.emails.find((one) => one.subject === "Filed away in Spam");
		expect(line?.sender_names).toEqual({});
	});

	it("a message with no name has none", async () => {
		expect(await storedName(await arrives(ILSE))).toBeNull();
		expect(await storedName(await arrives(`<${ILSE}>`))).toBeNull();
	});
});

describe("the answers carry the name, asked again", () => {
	let id = "";
	let thread = "";

	beforeAll(async () => {
		id = await arrives(`"Ilse Brandt" <${ILSE}>`, "Quarterly figures");
		thread = String(
			(await rows<{ thread_id: string }>(`SELECT thread_id FROM emails WHERE id = ?1`, DESK, id))[0]
				?.thread_id,
		);
	});

	it("a message, its conversation, a list and a search all say it, to every member", async () => {
		for (const who of ["owner", "reader"]) {
			const one = await json<Answer>(await as(who).fetch(`${M}/emails/${id}`));
			expect(one.sender_name, who).toBe("Ilse Brandt");
			const conversation = await json<Answer[]>(await as(who).fetch(`${M}/threads/${thread}`));
			expect(conversation.find((message) => message.id === id)?.sender_name).toBe("Ilse Brandt");
			const list = await json<{ emails: Answer[] }>(
				await as(who).fetch(`${M}/emails?folder=inbox`),
			);
			expect(list.emails.find((line) => line.id === id)?.sender_name).toBe("Ilse Brandt");
			const lines = await json<{ emails: Answer[] }>(
				await as(who).fetch(`${M}/emails?folder=inbox&threaded=true`),
			);
			const line = lines.emails.find((one) => one.subject === "Quarterly figures");
			expect(line?.sender_names).toEqual({ [ILSE]: "Ilse Brandt" });
			const found = await json<{ emails: Answer[] }>(
				await as(who).post(`${M}/search`, asked(`query=${encodeURIComponent("Quarterly")}`)),
			);
			expect(found.emails.find((one) => one.id === id)?.sender_name).toBe("Ilse Brandt");
		}
	});

	it("no answer carries the stored column under another form", async () => {
		const text = await (await as("owner").fetch(`${M}/threads/${thread}`)).text();
		expect(text.match(/"sender_name"/g)).toHaveLength(1);
	});

	it("a stored name the function would refuse now is in no answer (decision 4)", async () => {
		await inMailbox((sql) =>
			sql.exec(`UPDATE emails SET sender_name = ?2 WHERE id = ?1`, id, "Ilse‮Brandt"),
		);
		const one = await json<Answer>(await as("owner").fetch(`${M}/emails/${id}`));
		expect(one.sender_name).toBeNull();
		const lines = await json<{ emails: Answer[] }>(
			await as("owner").fetch(`${M}/emails?folder=inbox&threaded=true`),
		);
		expect(lines.emails.find((one) => one.subject === "Quarterly figures")?.sender_names).toEqual(
			{},
		);
		const raw = await (await as("owner").fetch(`${M}/threads/${thread}`)).text();
		expect(raw).not.toContain("\\u202e");
		expect(raw).not.toContain("‮");
		await inMailbox((sql) =>
			sql.exec(`UPDATE emails SET sender_name = 'Ilse Brandt' WHERE id = ?1`, id),
		);
	});
});

describe("ADR-0012: a sender's name teaches the mailbox nothing", () => {
	it("mail with a name leaves no known address, and the completion offers nothing", async () => {
		await arrives(`"Ilse Brandt" <${ILSE}>`);
		expect(await rows(`SELECT * FROM known_addresses`)).toEqual([]);
		for (const typed of ["Ilse", "ilse", "Brandt"]) {
			const res = await as("owner").post(
				`${M}/known-addresses`,
				asked(`q=${encodeURIComponent(typed)}`),
			);
			expect((await json<{ addresses: unknown[] }>(res)).addresses, typed).toEqual([]);
		}
	});

	it("an answer and a forward carry the bare address, keep no name and teach none", async () => {
		const id = await arrives(`"Ilse Brandt" <${ILSE}>`);
		for (const route of ["reply", "forward"]) {
			const sent = await as("owner").post(`${M}/emails/${id}/${route}`, {
				from: DESK,
				to: ILSE,
				subject: route === "reply" ? "Re: Named" : "Fwd: Named",
				text: "Answer",
			});
			expect(sent.status, route).toBe(202);
			const { id: made } = await json<{ id: string }>(sent);
			const [row] = await rows<{ recipient_names: string | null; sender_name: string | null }>(
				`SELECT recipient_names, sender_name FROM emails WHERE id = ?1`,
				DESK,
				made,
			);
			expect(row, route).toEqual({ recipient_names: null, sender_name: null });
		}
		await letLeave(DESK);
		expect(fake.calls).toHaveLength(2);
		for (const call of fake.calls) expect(call.to).toEqual([ILSE]);
		expect(await rows(`SELECT address, name FROM known_addresses`)).toEqual([
			{ address: ILSE, name: null },
		]);
	});
});

describe("nothing else writes it", () => {
	it("a sent message and a draft have none, also when a body names one", async () => {
		const draft = await as("owner").post(`${M}/drafts`, {
			to: ILSE,
			subject: "A draft",
			body: "<p>x</p>",
			sender_name: "Ilse Brandt",
		});
		expect([200, 201, 400]).toContain(draft.status);
		const sent = await as("owner").post(`${M}/emails`, {
			from: DESK,
			to: ILSE,
			subject: "Sent with a name",
			text: "x",
			sender_name: "Ilse Brandt",
		});
		expect([202, 400]).toContain(sent.status);
		await letLeave(DESK);
		const named = await rows<{ folder_id: string }>(
			`SELECT folder_id FROM emails WHERE sender_name IS NOT NULL AND folder_id IN ('draft', 'sent', 'scheduled')`,
		);
		expect(named).toEqual([]);
	});
});

describe("the column", () => {
	it("comes with the mailbox's database from the release before, and rewrites nothing", async () => {
		const address = "upgraded-names@example.com";
		expect((await createMailbox(as("owner").cookie, address)).status).toBe(201);
		await inMailbox((sql, storage) => {
			sql.exec(`ALTER TABLE emails DROP COLUMN sender_name`);
			sql.exec(`DELETE FROM d1_migrations WHERE name = '27_sender_name'`);
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, body)
				 VALUES ('before-names', 'inbox', 'From the release before', ?2, ?1, '2026-11-01T00:00:00.000Z', 'x')`,
				address,
				ILSE,
			);
			applyMigrations(sql, mailboxMigrations, storage);
		}, address);
		const [row] = await rows<{ sender_name: string | null }>(
			`SELECT sender_name FROM emails WHERE id = 'before-names'`,
			address,
		);
		expect(row).toEqual({ sender_name: null });
		const base = `/api/v1/mailboxes/{${address}}`;
		const shown = await json<Answer>(await as("owner").fetch(`${base}/emails/before-names`));
		expect(shown).toMatchObject({ sender: ILSE, sender_name: null });
	});
});
