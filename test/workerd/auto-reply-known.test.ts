// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: the automatic reply that answers only addresses the mailbox has written to (ADR-0023,
 * amending ADR-0008, decision 9; boundaries B6 and B4). With the choice on, the mailbox's known
 * addresses are asked with the envelope sender the reply would go to:
 *
 * - after a person sent to an address and the message left, mail from it is answered;
 * - a stranger is not, and neither is a stranger whose From, Reply-To or Cc is a known address;
 * - an address is not known while the message to it only waits, and is not known again once it
 *   was forgotten, one by one, all at once or by age;
 * - a reply saved before the choice existed answers as it did;
 * - the choice is the owner's to save, with the rest of the reply: a sender and a reader are
 *   refused it, and someone without a membership is told nothing.
 *
 * That mail which arrives never makes an address known is in `known-addresses.test.ts` (B1).
 */
import { describe, expect, it } from "vitest";
import {
	aMailboxThatAnswers,
	arrives,
	DAY,
	on,
	REPLY,
	read,
	save,
	sender,
} from "./auto-reply-helpers.ts";
import { asked, json } from "./helpers.ts";
import { as, DESK, inMailbox, M, rows, signedInAgain } from "./rules-helpers.ts";
import { letLeave } from "./sending-helpers.ts";

aMailboxThatAnswers();

const KNOWN_ONLY = { ...REPLY, knownSendersOnly: true };

/**
 * Sends a message as the owner does, lets it leave and forgets what the send binding was asked,
 * so that what it is asked afterwards is the automatic reply alone.
 */
async function writeTo(to: string, later = false): Promise<void> {
	const res = await as("owner").post(`${M}/emails`, {
		from: DESK,
		to,
		subject: "Written by a person",
		text: "Hello",
		...(later ? { send_at: new Date(Date.now() + 3_600_000).toISOString() } : {}),
	});
	expect(res.status, `writing to ${to}`).toBe(202);
	if (!later) await letLeave(DESK);
	sender.fake.calls.length = 0;
}

/** Everyone an automatic reply went to since the last reset: a person's own message is not one. */
const answered = () =>
	sender.fake.calls
		.filter((call) => call.headers?.["Auto-Submitted"] === "auto-replied")
		.flatMap((call) => call.to ?? []);

const knownRows = () => rows<{ address: string }>(`SELECT address FROM known_addresses`);

describe("an automatic reply for known senders only (ADR-0023)", () => {
	it("answers an address the mailbox wrote to once the message left, and no stranger", async () => {
		await on(KNOWN_ONLY);
		await writeTo("friend@known.test");
		expect(await knownRows()).toEqual([{ address: "friend@known.test" }]);

		await arrives("From a friend", { From: "Friend <friend@known.test>" }, "friend@known.test");
		await arrives("From a stranger", {}, "stranger@unknown.test");
		expect(answered()).toEqual(["friend@known.test"]);
		// The stranger is not held off for seven days either: nobody answered them.
		expect(await rows(`SELECT sender FROM auto_reply_log`)).toEqual([
			{ sender: "friend@known.test" },
		]);
	});

	it("never answers a stranger's envelope sender because the From, Reply-To or Cc is known", async () => {
		await on(KNOWN_ONLY);
		await writeTo("friend@known.test");
		await arrives(
			"Looks like a friend",
			{
				From: "Friend <friend@known.test>",
				"Reply-To": "friend@known.test",
				Cc: "friend@known.test",
			},
			"bounce@stranger.test",
		);
		expect(answered()).toEqual([]);
		expect(await rows(`SELECT 1 FROM auto_reply_log`)).toEqual([]);
	});

	it("does not know an address while the message to it only waits", async () => {
		await on(KNOWN_ONLY);
		await writeTo("waiting@known.test", true);
		// Delivering lets what waits leave afterwards; the reply was decided before that.
		await arrives("Before it left", {}, "waiting@known.test");
		expect(answered()).toEqual([]);
		expect(await rows(`SELECT 1 FROM auto_reply_log`)).toEqual([]);
	});

	it("does not answer an address once it was forgotten, one by one, all at once or by age", async () => {
		await on(KNOWN_ONLY);
		for (const address of ["one@known.test", "all@known.test", "old@known.test"]) {
			await writeTo(address);
		}

		// One by one, from its suggestion.
		const offered = await json<{ addresses: { id: string; address: string }[] }>(
			await as("owner").post(`${M}/known-addresses`, asked(`q=one`)),
		);
		const one = offered.addresses.find((known) => known.address === "one@known.test");
		expect(one).toBeDefined();
		expect(
			(await as("owner").fetch(`${M}/known-addresses/${one?.id}`, { method: "DELETE" })).status,
		).toBe(204);
		await arrives("After one was forgotten", {}, "one@known.test");
		expect(answered()).toEqual([]);

		// By age: two years without use, forgotten at the next send.
		await inMailbox((sql) =>
			sql.exec(
				`UPDATE known_addresses SET last_used_at = ?1 WHERE address = 'old@known.test'`,
				new Date(Date.now() - 3 * 365 * DAY).toISOString(),
			),
		);
		await writeTo("next@known.test");
		await arrives("After old was forgotten", {}, "old@known.test");
		expect(answered()).toEqual([]);

		// The one still known is answered; then all are forgotten at once and nobody is.
		await arrives("Still known", {}, "all@known.test");
		expect(answered()).toEqual(["all@known.test"]);
		sender.fake.calls.length = 0;
		expect((await as("owner").fetch(`${M}/known-addresses`, { method: "DELETE" })).status).toBe(
			204,
		);
		await arrives("After all were forgotten", {}, "next@known.test");
		expect(answered()).toEqual([]);
	});

	it("answers everyone the other refusals allow while the choice is off, as before", async () => {
		await on(REPLY);
		await arrives("A stranger, with the choice off", {}, "stranger@unknown.test");
		expect(answered()).toEqual(["stranger@unknown.test"]);
	});

	it("reads a reply saved before the choice existed as answering everyone", async () => {
		await on(REPLY);
		// The row as an older release wrote it: the object without the field.
		await inMailbox((sql) =>
			sql.exec(
				`UPDATE rules SET body = ?1 WHERE id = 'auto_reply'`,
				JSON.stringify({ ...REPLY, knownSendersOnly: undefined }),
			),
		);
		expect(await read()).toMatchObject({ isEnabled: true, knownSendersOnly: false });
		await arrives("A stranger, to an older reply", {}, "older@unknown.test");
		expect(answered()).toEqual(["older@unknown.test"]);
	});

	it("keeps the choice when a save leaves it out, so an older client does not widen who is answered", async () => {
		await on(KNOWN_ONLY);
		const { knownSendersOnly: _left, ...older } = KNOWN_ONLY;
		await signedInAgain("owner");
		expect(await json(await save({ ...older, subject: "Saved by an older client" }))).toMatchObject(
			{ knownSendersOnly: true, subject: "Saved by an older client" },
		);
		expect(await read()).toMatchObject({ knownSendersOnly: true });
		await arrives("A stranger, after an older client saved", {}, "older-client@unknown.test");
		expect(answered()).toEqual([]);
		// Saying it is off still turns it off.
		await on(REPLY);
		expect(await read()).toMatchObject({ knownSendersOnly: false });
	});

	it("says whether it is on, and whether the mailbox knows anyone, and nothing more", async () => {
		await on(KNOWN_ONLY);
		const before = await read();
		expect(before).toMatchObject({ knownSendersOnly: true, knowsAnyone: false });
		await writeTo("friend@known.test");
		const after = await read();
		expect(after).toMatchObject({ knownSendersOnly: true, knowsAnyone: true });
		// One yes or no: no address and no count.
		expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
		expect(JSON.stringify(after)).not.toContain("known.test");
		// The answer to a save says the same.
		await signedInAgain("owner");
		expect(await json(await save(KNOWN_ONLY))).toMatchObject({
			knownSendersOnly: true,
			knowsAnyone: true,
		});
	});
});

describe("who may change the choice (B4)", () => {
	it("is an owner: a sender and a reader are refused it and it stays as it was", async () => {
		await on(REPLY);
		for (const who of ["sender", "reader"]) {
			await signedInAgain(who);
			expect((await save(KNOWN_ONLY, who)).status, who).toBe(403);
			expect((await read(who)).knownSendersOnly, who).toBe(false);
		}
		await on(KNOWN_ONLY);
		for (const who of ["sender", "reader"]) {
			expect((await save(REPLY, who)).status, who).toBe(403);
		}
		expect((await read()).knownSendersOnly).toBe(true);
	});

	it("tells someone without a membership nothing, whatever they manage", async () => {
		for (const who of ["outsider", "admin"]) {
			await signedInAgain(who);
			expect((await save(KNOWN_ONLY, who)).status, who).toBe(404);
			expect((await as(who).fetch(`${M}/auto-reply`)).status, who).toBe(404);
		}
	});
});
