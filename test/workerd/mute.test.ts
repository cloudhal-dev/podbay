/**
 * Tier 3: mute (ADR-0010, decisions 6 to 9), in the Workers runtime. Who may use the routes is
 * in `snooze.test.ts`, with the other two routes of the record.
 *
 * - muting marks every message of the conversation and archives what is in the Inbox; the
 *   lines, the messages and `is:muted` say so, to everyone who reads the mailbox;
 * - a message that arrives in a muted conversation is filed in Archive, unread, and carries the
 *   mark, unless the mailbox's address is in its To;
 * - the order when mail arrives: the conversation, then mute, then the rules; a rule that sends
 *   mail to Trash or Spam still does, and a blocked sender's mail still goes to Spam;
 * - unmuting takes the mark off every message and moves nothing back; a message that waits to
 *   leave is neither marked nor named.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asked, json, mime } from "./helpers.ts";
import { as, DESK, deliver, labelsOf, M, people, rows } from "./rules-helpers.ts";

interface Row {
	id: string;
	folder_id: string;
	read: number;
	muted: number;
}
const rowOf = async (id: string) =>
	(
		await rows<Row>(`SELECT id, folder_id, read, muted FROM emails WHERE id = ?1`, DESK, id)
	)[0] as Row;

let n = 0;
/** Delivers a message; with `answering`, as an answer to that message. Gives its id. */
async function arrives(
	subject: string,
	options: {
		answering?: string;
		headers?: Record<string, string>;
		envelope?: string;
		body?: string;
	} = {},
): Promise<string> {
	n += 1;
	const messageId = `mute-${n}@sender.test`;
	const answered =
		options.answering === undefined
			? undefined
			: (
					await rows<{ message_id: string }>(
						`SELECT message_id FROM emails WHERE id = ?1`,
						DESK,
						options.answering,
					)
				)[0]?.message_id;
	const result = await deliver(
		mime(
			{
				From: "Ada <ada@sender.test>",
				To: DESK,
				Subject: answered === undefined ? subject : `Re: ${subject}`,
				"Message-ID": `<${messageId}>`,
				...(answered === undefined
					? {}
					: { "In-Reply-To": `<${answered}>`, References: `<${answered}>` }),
				...options.headers,
			},
			options.body,
		),
		{ from: options.envelope },
	);
	expect(result).toEqual({ rejections: [], threw: null });
	const found = await rows<{ id: string }>(
		`SELECT id FROM emails WHERE message_id = ?1`,
		DESK,
		messageId,
	);
	return String(found[0]?.id);
}

const mute = (id: string) => as("owner").post(`${M}/emails/${id}/mute`);
const unmute = (id: string) => as("owner").post(`${M}/emails/${id}/unmute`);
const setRules = (rules: unknown[]) =>
	as("owner").fetch(`${M}/rules`, { method: "PUT", body: JSON.stringify({ rules }) });

beforeAll(() => people());

describe("muting", () => {
	it("marks every message of the conversation and archives what is in the Inbox", async () => {
		const first = await arrives("Long thread");
		const second = await arrives("Long thread", { answering: first });
		const elsewhere = await arrives("Long thread", { answering: first });
		await as("owner").post(`${M}/emails/${elsewhere}/move`, { folderId: "trash" });
		const res = await mute(second);
		expect(res.status).toBe(200);
		expect(await json(res)).toEqual({ status: "muted", messages: 3, archived: 2 });
		expect(await rowOf(first)).toMatchObject({ folder_id: "archive", muted: 1 });
		expect(await rowOf(second)).toMatchObject({ folder_id: "archive", muted: 1 });
		// What was not in the Inbox stays where it is, and carries the mark too.
		expect(await rowOf(elsewhere)).toMatchObject({ folder_id: "trash", muted: 1 });
		// Muting again changes nothing.
		expect(await json(await mute(first))).toEqual({ status: "muted", messages: 0, archived: 0 });
		expect((await mute("no-such-message")).status).toBe(404);
	});

	it("says so on its line, in its messages and to is:muted, to everyone who reads the mailbox", async () => {
		const first = await arrives("Says it is muted");
		const plain = await arrives("Not muted at all");
		await mute(first);
		for (const who of ["owner", "reader"]) {
			const archive = await json<{ emails: { id: string; muted: boolean }[] }>(
				await as(who).fetch(`${M}/emails?folder=archive&threaded=true&limit=100`),
			);
			expect(archive.emails.find((line) => line.id === first)?.muted, who).toBe(true);
			const inbox = await json<{ emails: { id: string; muted: boolean }[] }>(
				await as(who).fetch(`${M}/emails?folder=inbox&threaded=true&limit=100`),
			);
			expect(inbox.emails.find((line) => line.id === plain)?.muted, who).toBe(false);
			const one = await json<{ muted: boolean }>(await as(who).fetch(`${M}/emails/${first}`));
			expect(one.muted, who).toBe(true);
			const thread = await json<{ id: string; muted: boolean }[]>(
				await as(who).fetch(`${M}/emails/${first}/thread`),
			);
			expect(thread.every((message) => message.muted)).toBe(true);
			const found = await json<{ emails: { id: string }[]; totalCount: number }>(
				await as(who).post(`${M}/search`, asked(`is_muted=true&query=muted`)),
			);
			expect(found.emails.map((line) => line.id)).toEqual([first]);
			// The count says the same as the lines: is:muted is asked of the message, not of the
			// subquery's own row.
			expect(found.totalCount, who).toBe(1);
		}
		// A deed on everything is:muted finds counts the same mail.
		const counted = await json<{ conversations: number }>(
			await as("owner").post(`${M}/bulk`, {
				filter: { is_muted: true, query: "muted" },
				change: { starred: true },
			}),
		);
		expect(counted.conversations).toBe(1);
	});
});

describe("mail that arrives in a muted conversation", () => {
	it("is filed in Archive, unread, and carries the mark", async () => {
		const first = await arrives("Quiet please");
		await mute(first);
		const later = await arrives("Quiet please", {
			answering: first,
			headers: { To: "team@lists.test" },
		});
		expect(await rowOf(later)).toEqual({ id: later, folder_id: "archive", read: 0, muted: 1 });
		const inbox = await json<{ emails: { id: string }[] }>(
			await as("owner").fetch(`${M}/emails?folder=inbox&threaded=true&limit=100`),
		);
		expect(inbox.emails.map((line) => line.id)).not.toContain(later);
	});

	it("comes to the Inbox when the mailbox's address is in its To, also with a +tag", async () => {
		const first = await arrives("Ask me directly");
		await mute(first);
		const direct = await arrives("Ask me directly", {
			answering: first,
			headers: { To: `Team <team@lists.test>, Desk <${DESK}>` },
		});
		expect(await rowOf(direct)).toMatchObject({ folder_id: "inbox", read: 0, muted: 1 });
		const tagged = await arrives("Ask me directly", {
			answering: first,
			headers: { To: "desk+urgent@example.com" },
		});
		expect((await rowOf(tagged)).folder_id).toBe("inbox");
		// In Cc is not sent to the person directly.
		const copied = await arrives("Ask me directly", {
			answering: first,
			headers: { To: "team@lists.test", Cc: DESK },
		});
		expect((await rowOf(copied)).folder_id).toBe("archive");
	});

	it("is matched to its conversation first: mail of another conversation is not muted", async () => {
		const first = await arrives("Muted one");
		await mute(first);
		// The same subject, answering nothing here: its own conversation.
		const stranger = await arrives("Another topic", { headers: { To: "team@lists.test" } });
		expect(await rowOf(stranger)).toMatchObject({ folder_id: "inbox", muted: 0 });
	});

	it("still goes where a rule sends it to Trash or Spam, and a blocked sender's to Spam", async () => {
		const label = await json<{ id: string }>(
			await as("owner").post(`${M}/labels`, { name: "Kept" }),
		);
		expect(
			(
				await setRules([
					{ conditions: { words: "binned" }, actions: { place: "trash" } },
					{ conditions: { words: "junk" }, actions: { place: "spam" } },
					{ conditions: { words: "labelled" }, actions: { labels: [label.id] } },
				])
			).status,
		).toBe(200);
		const first = await arrives("Ruled thread");
		await mute(first);
		const said = (body: string) =>
			arrives("Ruled thread", { answering: first, headers: { To: "team@lists.test" }, body });
		const binned = await said("This one is binned.");
		const junk = await said("This one is junk.");
		const labelled = await said("This one is labelled.");
		expect((await rowOf(binned)).folder_id).toBe("trash");
		expect((await rowOf(junk)).folder_id).toBe("spam");
		// Mute only changes Inbox to Archive: the rule's label is still given.
		expect((await rowOf(labelled)).folder_id).toBe("archive");
		expect(await labelsOf(labelled)).toEqual(["Kept"]);
		expect((await setRules([])).status).toBe(200);

		expect(
			(await as("owner").post(`${M}/blocked-senders`, { sender: "grace@sender.test" })).status,
		).toBe(201);
		const blocked = await arrives("Ruled thread", {
			answering: first,
			headers: { From: "Grace <grace@sender.test>", To: DESK },
		});
		expect((await rowOf(blocked)).folder_id).toBe("spam");
	});

	it("comes to the Inbox again once the conversation is unmuted", async () => {
		const first = await arrives("Loud again");
		const second = await arrives("Loud again", { answering: first });
		await mute(first);
		const res = await unmute(second);
		expect(res.status).toBe(200);
		expect(await json(res)).toEqual({ status: "unmuted", messages: 2 });
		expect(
			await rows(`SELECT id FROM emails WHERE muted = 1 AND id IN (?1, ?2)`, DESK, first, second),
		).toEqual([]);
		// Nothing is moved back.
		expect((await rowOf(first)).folder_id).toBe("archive");
		const later = await arrives("Loud again", {
			answering: first,
			headers: { To: "team@lists.test" },
		});
		expect(await rowOf(later)).toMatchObject({ folder_id: "inbox", muted: 0 });
		expect((await unmute("no-such-message")).status).toBe(404);
	});
});

describe("a message that waits to leave", () => {
	it("is neither marked nor named by mute", async () => {
		const first = await arrives("Answer waits");
		const sent = await as("owner").post(`${M}/emails/${first}/reply`, {
			to: "ada@sender.test",
			from: DESK,
			subject: "Re: Answer waits",
			html: "<p>Soon</p>",
			send_at: new Date(Date.now() + 3_600_000).toISOString(),
		});
		expect(sent.status).toBe(202);
		const waiting = (await json<{ id: string }>(sent)).id;
		expect((await mute(first)).status).toBe(200);
		expect(await rowOf(waiting)).toMatchObject({ folder_id: "scheduled", muted: 0 });
		for (const route of ["mute", "unmute", "snooze", "unsnooze"]) {
			const res = await as("owner").post(`${M}/emails/${waiting}/${route}`, {
				until: new Date(Date.now() + 3_600_000).toISOString(),
			});
			expect(res.status, route).toBe(409);
		}
		expect((await as("owner").post(`${M}/emails/${waiting}/unsend`)).status).toBe(200);
	});
});
