// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: a mailbox with an alias, as it sends and answers (ADR-0036, decisions 8 to 10; B6).
 * The routes that give and take an alias, and mail that arrives for one, are in
 * test/workerd/addresses.test.ts.
 *
 * - a message from an alias passes the sender check at the press and when it leaves, and the
 *   send binding of the tests is handed exactly that `From`;
 * - a `From` that is another mailbox's address or alias, or no address of the mailbox, is
 *   refused at the press and nothing is stored;
 * - a waiting message whose alias is taken before it leaves is refused at leaving with
 *   `sender`, the binding is never called, and it comes back to Drafts;
 * - a draft keeps the address it was saved from, and only an address of the mailbox;
 * - the automatic reply is owed when only an alias is in To, never answers an alias, and leaves
 *   from the address the envelope came to while it is still the mailbox's;
 * - mute's "sent directly" is any address of the mailbox in To.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../../apps/podbay/workers/app.ts";
import type { AddressesAnswer } from "../../modules/mail/shared/addresses.ts";
import { REPLY, save } from "./auto-reply-helpers.ts";
import { inbound, json, mime } from "./helpers.ts";
import { consume, holdQueue } from "./queue-helpers.ts";
import {
	as,
	DESK,
	deliver,
	M,
	OTHER,
	people,
	rows,
	signedInAgain,
	stored,
} from "./rules-helpers.ts";
import { type FakeSender, fakeSender, letLeave, placeOf, submissionOf } from "./sending-helpers.ts";

const ALIAS = "help@example.com";
const OTHER_ALIAS = "orders@example.com";

const R = (mailbox: string) =>
	`/api/v1/registry/mailboxes/${encodeURIComponent(mailbox)}/addresses`;
const give = (mailbox: string, address: string) => as("admin").post(R(mailbox), { address });
const take = (mailbox: string, address: string) =>
	as("admin").fetch(`${R(mailbox)}/${encodeURIComponent(address)}`, { method: "DELETE" });
const codeOf = async (res: Response) => (await json<{ code: string }>(res)).code;
const addressOf = (from: string | { email: string }) =>
	(typeof from === "string" ? from : from.email).toLowerCase();

const send = (from: unknown, subject: string) =>
	as("owner").post(`${M}/emails`, {
		to: "to@elsewhere.test",
		from,
		subject,
		html: "<p>Hello</p>",
	});

let fake: FakeSender;

beforeAll(async () => {
	await people();
	fake = await fakeSender(DESK);
	expect((await give(DESK, ALIAS)).status).toBe(201);
	expect((await give(OTHER, OTHER_ALIAS)).status).toBe(201);
});

describe("sending from an alias (decision 9)", () => {
	it("passes at the press and when it leaves, and the binding is handed exactly that From", async () => {
		const before = fake.calls.length;
		const res = await send(ALIAS, "From the alias");
		expect(res.status).toBe(202);
		const { id } = await json<{ id: string }>(res);
		await letLeave(DESK);
		expect((await submissionOf(DESK, id))?.state).toBe("sent");
		const handed = fake.calls.slice(before);
		expect(handed.length).toBe(1);
		expect(addressOf(handed[0]?.from ?? "")).toBe(ALIAS);
		// What the instance has seen of the alias: a message left from it today.
		const seen = await json<AddressesAnswer>(await as("owner").fetch(R(DESK)));
		expect(seen.addresses.find((one) => one.address === ALIAS)?.leftOn).toBe(
			new Date().toISOString().slice(0, 10),
		);
	});

	it("passes with a name beside the alias", async () => {
		const res = await send({ email: "Help@Example.com", name: "Help desk" }, "Named alias");
		expect(res.status).toBe(202);
	});

	it.each([
		["another mailbox's own address", OTHER],
		["another mailbox's alias", OTHER_ALIAS],
		["the alias under a +tag", "help+x@example.com"],
		["an address of the domain the mailbox does not have", "ceo@example.com"],
		["another mailbox's alias with a name", { email: OTHER_ALIAS, name: "Orders" }],
	])("is refused from %s at the press, and nothing is stored", async (_what, from) => {
		const subject = `Refused ${JSON.stringify(from)}`;
		const res = await send(from, subject);
		expect(res.status).toBe(400);
		expect(await codeOf(res)).toBe("WRONG_SENDER");
		expect(await stored(subject)).toBeUndefined();
		expect(await rows(`SELECT 1 FROM emails WHERE subject = ?1`, DESK, subject)).toEqual([]);
	});

	it("is refused when it leaves once the alias was taken, and the binding is never called", async () => {
		const before = fake.calls.length;
		const res = await send(ALIAS, "Alias taken while waiting");
		expect(res.status).toBe(202);
		const { id } = await json<{ id: string }>(res);
		expect((await take(DESK, ALIAS)).status).toBe(204);
		await letLeave(DESK);
		const row = await submissionOf(DESK, id);
		expect(row?.state).toBe("failed");
		expect(row?.error).toBe("sender");
		expect(await placeOf(DESK, id)).toBe("draft");
		expect(fake.calls.length).toBe(before);
		// Given back, the alias may be written from again.
		expect((await give(DESK, ALIAS)).status).toBe(201);
	});
});

describe("a draft (decision 8)", () => {
	const draft = (from?: string) =>
		as("owner").post(`${M}/drafts`, {
			to: "to@elsewhere.test",
			subject: "A draft",
			body: "<p>Words</p>",
			...(from === undefined ? {} : { from }),
		});
	const senderOf = async (id: string) =>
		(await rows<{ sender: string }>(`SELECT sender FROM emails WHERE id = ?1`, DESK, id))[0]
			?.sender;

	it("keeps the address it was saved from, when it is one of the mailbox's", async () => {
		const res = await draft("Help@example.com");
		expect(res.status).toBe(201);
		expect(await senderOf((await json<{ id: string }>(res)).id)).toBe(ALIAS);
	});

	it("is written from the own address when it names none", async () => {
		const res = await draft();
		expect(res.status).toBe(201);
		expect(await senderOf((await json<{ id: string }>(res)).id)).toBe(DESK);
	});

	it.each([OTHER, OTHER_ALIAS, "help+x@example.com", ` ${ALIAS}`])(
		"is refused whole from %j",
		async (from) => {
			const before = (await rows(`SELECT 1 FROM emails WHERE folder_id = 'draft'`)).length;
			const res = await draft(from);
			expect(res.status).toBe(400);
			expect(await codeOf(res)).toBe("WRONG_SENDER");
			expect((await rows(`SELECT 1 FROM emails WHERE folder_id = 'draft'`)).length).toBe(before);
		},
	);
});

describe("the automatic reply treats every address as the mailbox (decision 10)", () => {
	/** `to` is the To field; `envelope` the address the platform delivers to. */
	const arrives = async (
		subject: string,
		to: string,
		from = "ada@sender.test",
		envelope = to.includes("@lists.test") ? DESK : to,
	) => {
		const result = await deliver(mime({ From: `Someone <${from}>`, To: to, Subject: subject }), {
			from,
			to: envelope,
		});
		expect(result).toEqual({ rejections: [], threw: null });
		await letLeave(DESK);
	};

	beforeAll(async () => {
		await signedInAgain("owner");
		expect((await save(REPLY)).status).toBe(200);
	});

	it("is owed when only the alias is in To, and leaves from the alias it came to", async () => {
		const before = fake.calls.length;
		await arrives("Only the alias", ALIAS, "bea@sender.test");
		const handed = fake.calls.slice(before);
		expect(handed.flatMap((call) => call.to ?? [])).toEqual(["bea@sender.test"]);
		expect(addressOf(handed[0]?.from ?? "")).toBe(ALIAS);
	});

	it("leaves from the own address for mail that came to it", async () => {
		const before = fake.calls.length;
		await arrives("To the own address", DESK, "dan@sender.test");
		const handed = fake.calls.slice(before);
		expect(handed.flatMap((call) => call.to ?? [])).toEqual(["dan@sender.test"]);
		expect(addressOf(handed[0]?.from ?? "")).toBe(DESK);
	});

	it("leaves from the address of the envelope, never one a header names", async () => {
		const before = fake.calls.length;
		// The header names the alias; the platform delivered to the own address.
		await arrives("Header says alias", ALIAS, "eve@sender.test", "Desk+x@example.com");
		const handed = fake.calls.slice(before);
		expect(handed.flatMap((call) => call.to ?? [])).toEqual(["eve@sender.test"]);
		expect(addressOf(handed[0]?.from ?? "")).toBe(DESK);
	});

	it("leaves from the own address when the alias it came to was taken before it was filed", async () => {
		// The `email` handler keeps the alias in the arrival's row; the alias is taken before the
		// queue's consumer files it, so it is no address of the mailbox any more.
		const queue = await holdQueue(DESK);
		const { message } = inbound(
			ALIAS,
			mime({
				From: "Fay <fay@sender.test>",
				To: `${DESK}, ${ALIAS}`,
				Subject: "Alias gone meanwhile",
			}),
			{ from: "fay@sender.test" },
		);
		const ctx = createExecutionContext();
		await worker.email(message, env as unknown as Parameters<typeof worker.email>[1], ctx);
		await waitOnExecutionContext(ctx);
		expect((await take(DESK, ALIAS)).status).toBe(204);
		const before = fake.calls.length;
		for (const body of queue.take()) await consume([body]);
		await letLeave(DESK);
		// Given back before anything is asked, so the tests after this one have it whatever happens.
		expect((await give(DESK, ALIAS)).status).toBe(201);
		const handed = fake.calls.slice(before);
		expect(handed.flatMap((call) => call.to ?? [])).toEqual(["fay@sender.test"]);
		expect(addressOf(handed[0]?.from ?? "")).toBe(DESK);
		// The message keeps the address it came to.
		expect(
			(
				await rows<{ delivered_to: string }>(
					`SELECT delivered_to FROM emails WHERE subject = 'Alias gone meanwhile'`,
				)
			)[0]?.delivered_to,
		).toBe(ALIAS);
	});

	it("is not owed when no address of the mailbox is in To or Cc", async () => {
		const before = fake.calls.length;
		await arrives("Nobody of ours", "list@lists.test", "cy@sender.test");
		expect(fake.calls.length).toBe(before);
	});

	it("never answers the alias itself, also under a +tag", async () => {
		const before = fake.calls.length;
		await arrives("From our alias", ALIAS, "help+loop@example.com");
		await arrives("From our alias again", ALIAS, ALIAS);
		expect(fake.calls.length).toBe(before);
	});
});

describe("mute's sent directly is any address of the mailbox in To (decision 10)", () => {
	let n = 0;
	async function arrives(subject: string, to: string, answering?: string): Promise<string> {
		n += 1;
		const messageId = `alias-mute-${n}@sender.test`;
		const result = await deliver(
			mime({
				From: "Dee <dee@sender.test>",
				To: to,
				Subject: answering === undefined ? subject : `Re: ${subject}`,
				"Message-ID": `<${messageId}>`,
				...(answering === undefined
					? {}
					: { "In-Reply-To": `<${answering}>`, References: `<${answering}>` }),
			}),
			{ from: "dee@sender.test" },
		);
		expect(result).toEqual({ rejections: [], threw: null });
		const found = await rows<{ id: string }>(
			`SELECT id FROM emails WHERE message_id = ?1`,
			DESK,
			messageId,
		);
		return String(found[0]?.id);
	}

	it("keeps in the Inbox a message to the alias, and files the list's mail in Archive", async () => {
		const first = await arrives("Muted talk", DESK);
		expect((await as("owner").post(`${M}/emails/${first}/mute`)).status).toBe(200);
		const viaList = await arrives("Muted talk", "list@lists.test", "alias-mute-1@sender.test");
		expect(await placeOf(DESK, viaList)).toBe("archive");
		const viaAlias = await arrives(
			"Muted talk",
			`list@lists.test, ${ALIAS}`,
			"alias-mute-1@sender.test",
		);
		expect(await placeOf(DESK, viaAlias)).toBe("inbox");
	});
});
