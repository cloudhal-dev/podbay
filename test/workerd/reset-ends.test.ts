// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: what ends a link mailed to a recovery address before its time (ADR-0042, and the
 * review of its build): a recovery link, removing or changing the address, and the address no
 * longer being the proved one; a code proves only the address it was mailed to; a person held for
 * want of the authenticator app is told no mailbox and no recovery address; and the address the
 * instance's notices come from is no mailbox's. With a send binding of the tests.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leaveNotice } from "../../modules/mail/worker/durableObject/leaving.ts";
import { tokenHash } from "../../packages/auth/people.ts";
import {
	Browser,
	createMailbox,
	json,
	migrate,
	seedMembership,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";
import {
	aDayLater,
	ask,
	checkStatus,
	codeIn,
	count,
	FROM,
	giveAddress,
	MAILBOX,
	mailedDuring,
	NEW_PASSWORD,
	notices,
	post,
	resetFor,
	send,
	withProvedAddress,
} from "./reset-helpers.ts";

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	const owner = new Browser();
	expect((await owner.signIn("owner@example.com")).status).toBe(200);
	expect((await createMailbox(owner.cookie, MAILBOX)).status).toBe(201);
});

beforeEach(aDayLater);

/**
 * Whether the link of a token was ended by the step that ended it. A link is also refused when its
 * address is no longer the proved one, so the row itself is asked.
 */
async function revoked(token: string): Promise<boolean> {
	const row = await testEnv.DB.prepare(`select "revoked_at" from "resets" where "token_hash" = ?1`)
		.bind(await tokenHash(token))
		.first<{ revoked_at: string | null }>();
	return typeof row?.revoked_at === "string";
}

describe("what ends a link that waits", () => {
	it("a recovery link removes the address outside Podbay, its codes and the links that wait", async () => {
		const { id } = await withProvedAddress("lea@example.com", "lea@elsewhere.test");
		const token = await resetFor("lea@example.com");
		expect(await checkStatus(token)).toBe(200);
		const owner = new Browser();
		expect((await owner.signIn("owner@example.com")).status).toBe(200);
		const issued = await owner.post(`/api/v1/users/${id}/recovery`);
		expect(issued.status).toBe(201);
		const link = ((await issued.json()) as { link: string }).link.split("/").pop() ?? "";
		const used = await post(`/api/recovery/${link}`, { password: NEW_PASSWORD });
		expect(used.status).toBe(200);
		expect(await checkStatus(token)).toBe(410);
		expect(await revoked(token)).toBe(true);
		expect(
			(await post("/api/reset/use", { token, password: `${NEW_PASSWORD} again` })).status,
		).toBe(410);
		for (const table of ["recovery_addresses", "recovery_proofs"]) {
			expect(await count(`select count(*) as "n" from "${table}" where "user_id" = ?1`, id)).toBe(
				0,
			);
		}
		// Nothing is mailed for the account any more.
		expect(await mailedDuring(async () => void (await ask("lea@example.com")))).toHaveLength(0);
	});

	it("removing the address ends the links that wait", async () => {
		const { browser } = await withProvedAddress("mo@example.com", "mo@elsewhere.test");
		const token = await resetFor("mo@example.com");
		const removed = await send("/api/v1/me/recovery-address", {
			method: "DELETE",
			cookie: browser.cookie,
		});
		expect(removed.status).toBe(204);
		expect(await checkStatus(token)).toBe(410);
		expect(await revoked(token)).toBe(true);
	});

	it("giving another address, or the same one again, ends the links that wait", async () => {
		const { browser } = await withProvedAddress("ned@example.com", "ned@elsewhere.test");
		const first = await resetFor("ned@example.com");
		expect((await giveAddress(browser, "ned.new@elsewhere.test")).status).toBe(200);
		expect(await checkStatus(first)).toBe(410);
		expect(await revoked(first)).toBe(true);

		const { browser: other } = await withProvedAddress("ola@example.com", "ola@elsewhere.test");
		const second = await resetFor("ola@example.com");
		expect((await giveAddress(other, "ola@elsewhere.test")).status).toBe(200);
		expect(await checkStatus(second)).toBe(410);
		expect(await revoked(second)).toBe(true);
	});

	it("a link works only while the address it was mailed to is still the proved one", async () => {
		const { id } = await withProvedAddress("pia@example.com", "pia@elsewhere.test");
		const token = await resetFor("pia@example.com");
		const moveTo = (address: string) =>
			testEnv.DB.prepare(`update "recovery_addresses" set "address" = ?1 where "user_id" = ?2`)
				.bind(address, id)
				.run();
		// The row changed by another way than the routes, which end the links themselves.
		await moveTo("pia.moved@elsewhere.test");
		expect(await checkStatus(token)).toBe(410);
		expect((await post("/api/reset/use", { token, password: NEW_PASSWORD })).status).toBe(410);
		await moveTo("pia@elsewhere.test");
		expect(await checkStatus(token)).toBe(200);
	});

	it("a code proves only the address it was mailed to", async () => {
		const id = await seedUser("quin@example.com", "member");
		const browser = new Browser();
		expect((await browser.signInAsIs("quin@example.com")).status).toBe(200);
		const [mail] = await mailedDuring(async () => {
			expect((await giveAddress(browser, "quin@elsewhere.test")).status).toBe(200);
		});
		await testEnv.DB.prepare(`update "recovery_addresses" set "address" = ?1 where "user_id" = ?2`)
			.bind("quin.other@elsewhere.test", id)
			.run();
		const proved = await post(
			"/api/v1/me/recovery-address/proof",
			{ code: codeIn(mail) },
			{ cookie: browser.cookie },
		);
		expect(proved.status).toBe(400);
		expect(
			await count(
				`select count(*) as "n" from "recovery_addresses" where "user_id" = ?1 and "proven_at" is not null`,
				id,
			),
		).toBe(0);
	});
});

describe("a person held for want of the authenticator app", () => {
	it("is told no mailbox and no recovery address, and what they need to set the app up", async () => {
		const { id, browser } = await withProvedAddress("ray@example.com", "ray@elsewhere.test");
		await seedMembership(MAILBOX, id, "reader");
		const before = await json<{ mailboxes: unknown[]; recovery: { address: string | null } }>(
			await send("/api/v1/me", { cookie: browser.cookie }),
		);
		expect(before.mailboxes).toHaveLength(1);
		expect(before.recovery.address).toBe("ray@elsewhere.test");
		await testEnv.DB.prepare(`update "instance_roles" set "role" = 'admin' where "user_id" = ?1`)
			.bind(id)
			.run();
		const me = await json<{
			mailboxes: unknown[];
			recovery: { address: string | null; proven: boolean };
			security: { required: boolean; graceUntil: string | null; authenticatorApp: boolean };
		}>(await send("/api/v1/me", { cookie: browser.cookie }));
		expect(me.mailboxes).toEqual([]);
		expect(me.recovery).toEqual({ address: null, proven: true, unreachable: false });
		expect(me.security).toMatchObject({
			required: true,
			graceUntil: null,
			authenticatorApp: false,
		});
		expect(JSON.stringify(me)).not.toContain("elsewhere.test");
		expect(JSON.stringify(me)).not.toContain(MAILBOX);
	});
});

describe("the address notices come from", () => {
	it("is no mailbox's: one is not made there, and while one has it nothing is offered or mailed", async () => {
		const owner = new Browser();
		expect((await owner.signIn("owner@example.com")).status).toBe(200);
		const refused = await send("/api/v1/mailboxes", {
			method: "POST",
			body: JSON.stringify({ email: FROM, name: "notices" }),
			cookie: owner.cookie,
		});
		expect(refused.status).toBe(400);
		expect(((await refused.json()) as { code: string }).code).toBe("NOTICE_ADDRESS");

		await withProvedAddress("sal@example.com", "sal@elsewhere.test");
		const { browser } = await withProvedAddress("tam@example.com", "tam@elsewhere.test");
		// A mailbox made at that address while the setting named no address.
		expect((await createMailbox(owner.cookie, FROM)).status).toBe(201);
		const me = await json<{ recovery: unknown }>(
			await send("/api/v1/me", { cookie: browser.cookie }),
		);
		expect(me.recovery).toBeNull();
		const mails = await mailedDuring(async () => {
			expect((await ask("sal@example.com")).status).toBe(202);
			expect((await giveAddress(browser, "tam.new@elsewhere.test")).status).toBe(404);
		});
		expect(mails).toHaveLength(0);

		// Asked directly, a notice does not leave either: it reads its sender itself, and finds none.
		const places = () => count(`select count(*) as "n" from "mail_send_log"`);
		const before = await places();
		const left = await mailedDuring(async () => {
			expect(
				await leaveNotice(notices, {
					kind: "reset",
					to: "tam@elsewhere.test",
					subject: "s",
					text: "t",
					html: "<p>t</p>",
				}),
			).toEqual({ left: false, code: "no-sender" });
		});
		expect(left).toHaveLength(0);
		expect(await places()).toBe(before);
	});
});
