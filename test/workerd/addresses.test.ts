// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: a mailbox answers to more than one address (ADR-0036). The routes that give and take
 * an alias (B4), and mail that arrives for one (B1). Sending from an alias, the automatic reply
 * and mute are in test/workerd/addresses-mail.test.ts.
 *
 * - an alias is given and taken by someone who manages the instance, with fresh proof, on a
 *   route of the instance; a mailbox owner, a sender, a reader and a member are refused;
 * - each change is an audit line the mailbox's owners read; managing addresses reaches no mail
 *   and gives no membership;
 * - an address is never two mailboxes': an alias that is another mailbox's address, own or
 *   alias, is refused, and so is making a mailbox at an alias;
 * - mail for an alias, in capitals and with a +tag, is filed in its mailbox by the envelope; a
 *   `To:` header naming an alias moves nothing; mail for a removed alias is refused;
 * - an address in a mailbox's path, its own or an alias, names no mailbox (404);
 * - an alias taken from one mailbox may be given to another at once, and the record says so;
 * - deleting a mailbox takes its aliases with it.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { AddressesAnswer, AliasGiven } from "../../modules/mail/shared/addresses.ts";
import {
	ageSessions,
	asked,
	createMailbox,
	inbound,
	json,
	mailboxName,
	mime,
	seedMembership,
	seedUser,
	testEnv,
} from "./helpers.ts";
import { receive } from "./queue-helpers.ts";
import {
	as,
	audited,
	DESK,
	deliver,
	ids,
	M,
	OTHER,
	path,
	people,
	rows,
	signedInAgain,
	stored,
} from "./rules-helpers.ts";

const R = (mailbox: string) => `/api/v1/registry/mailboxes/{${mailbox}}/addresses`;
const give = (mailbox: string, address: string, who = "admin") =>
	as(who).post(R(mailbox), { address });
const take = (mailbox: string, address: string, who = "admin") =>
	as(who).fetch(R(mailbox), { method: "DELETE", body: JSON.stringify({ address }) });
const listed = async (mailbox: string, who = "admin") =>
	json<AddressesAnswer>(await as(who).fetch(R(mailbox)));
const codeOf = async (res: Response) => (await json<{ code: string }>(res)).code;

/** Every row of the index's table of addresses, for one mailbox's own address. */
const addressRows = async (own: string) =>
	(
		await testEnv.DB.prepare(
			`select a."address", a."own" from "mailbox_addresses" a
			 join "mailboxes" m on m."id" = a."mailbox_id" where m."address" = ?1 order by a."address"`,
		)
			.bind(own)
			.all<{ address: string; own: number }>()
	).results;

/** The address a filed message came to, as its row keeps it. */
const deliveredTo = async (subject: string, mailbox = DESK) =>
	(
		await rows<{ delivered_to: string | null }>(
			`SELECT delivered_to FROM emails WHERE subject = ?1`,
			mailbox,
			subject,
		)
	)[0]?.delivered_to;

const message = (subject: string, to = DESK) =>
	mime({ From: "Ada <ada@sender.test>", To: to, Subject: subject });

beforeAll(async () => {
	await people();
	// An owner of the mailbox who does not manage the instance.
	ids.boxowner = await seedUser("boxowner@example.com", "member");
	await seedMembership(DESK, ids.boxowner, "owner");
	await signedInAgain("boxowner");
});

describe("who gives and takes an alias (decision 7)", () => {
	it("is someone who manages the instance, with fresh proof, and nobody else", async () => {
		for (const who of ["boxowner", "sender", "reader", "outsider"]) {
			expect((await as(who).fetch(R(DESK))).status, `${who} reads`).toBe(403);
			expect((await give(DESK, "nope@example.com", who)).status, `${who} gives`).toBe(403);
			expect((await take(DESK, DESK, who)).status, `${who} takes`).toBe(403);
		}
		expect(await addressRows(DESK)).toEqual([{ address: DESK, own: 1 }]);
		const given = await give(DESK, "help@example.com");
		expect(given.status).toBe(201);
		expect(await json<AliasGiven>(given)).toEqual({
			address: "help@example.com",
			wasAnothers: false,
		});
		expect(await addressRows(DESK)).toEqual([
			{ address: DESK, own: 1 },
			{ address: "help@example.com", own: 0 },
		]);
	});

	it("tells someone who may not ask nothing about which mailboxes exist", async () => {
		const there = await as("outsider").fetch(R(DESK));
		const missing = await as("outsider").fetch(R("nobody@example.com"));
		expect(missing.status).toBe(there.status);
		expect(await missing.text()).toBe(await there.text());
	});

	it("needs fresh proof to give or take, and writes nothing without it", async () => {
		await ageSessions(ids.admin ?? "", 30);
		const stale = await give(DESK, "late@example.com");
		expect(stale.status).toBe(403);
		expect(await codeOf(stale)).toBe("SESSION_NOT_FRESH");
		const staleTake = await take(DESK, "help@example.com");
		expect(staleTake.status).toBe(403);
		expect((await addressRows(DESK)).map((row) => row.address)).toEqual([DESK, "help@example.com"]);
		// Reading them is not a change: it needs no fresh proof.
		expect((await as("admin").fetch(R(DESK))).status).toBe(200);
		await signedInAgain("admin");
	});

	it("gives the manager no membership and no way to the mail", async () => {
		const memberships = await testEnv.DB.prepare(
			`select count(*) as "n" from "memberships" where "user_id" = ?1`,
		)
			.bind(ids.admin ?? "")
			.first<{ n: number }>();
		expect(memberships?.n).toBe(0);
		expect((await as("admin").fetch(`${M}/emails?folder=inbox`)).status).toBe(404);
		expect((await as("admin").fetch(M)).status).toBe(404);
	});

	it("is a line of the record, which the mailbox's owners read", async () => {
		expect(await audited("mailbox.address_added")).toEqual([
			{ actor_user_id: ids.admin, target: DESK, detail: "address: help@example.com, as: manager" },
		]);
		const history = await json<{ change: string; address?: string; by: string }[]>(
			await as("boxowner").fetch(`${M}/members/history`),
		);
		expect(history).toContainEqual(
			expect.objectContaining({
				change: "address_added",
				address: "help@example.com",
				by: "admin@example.com",
				wasAnothers: false,
				// Given by someone who manages the instance and is not an owner of it (#13).
				asManager: true,
			}),
		);
	});

	it("says what the instance was told and has seen, nothing more (decision 12)", async () => {
		const answer = await listed(DESK);
		expect(answer.mailbox).toBe(DESK);
		expect(answer.limit).toBe(20);
		expect(answer.addresses.map((one) => [one.address, one.own, one.configured])).toEqual([
			[DESK, true, true],
			["help@example.com", false, true],
		]);
		const alias = answer.addresses[1];
		expect(alias?.givenBy).toBe("admin@example.com");
		expect([alias?.arrivedOn, alias?.leftOn, alias?.refused]).toEqual([null, null, null]);
		expect(Object.keys(alias ?? {}).sort()).toEqual([
			"address",
			"arrivedOn",
			"configured",
			"givenAt",
			"givenBy",
			"leftOn",
			"own",
			"refused",
		]);
	});
});

describe("what an alias may be (decisions 2 and 3)", () => {
	it.each([
		["another mailbox's own address", DESK, OTHER],
		["another mailbox's alias", OTHER, "help@example.com"],
		["another mailbox's alias, in capitals", OTHER, "HELP@example.com"],
		["the mailbox's own address", DESK, DESK],
		["an alias it already has", DESK, "help@example.com"],
	])("is never %s", async (_what, mailbox, address) => {
		const res = await give(mailbox, address);
		expect(res.status).toBe(409);
		expect(await codeOf(res)).toBe("ADDRESS_TAKEN");
		expect(await addressRows(OTHER)).toEqual([{ address: OTHER, own: 1 }]);
		expect((await addressRows(DESK)).length).toBe(2);
	});

	it("is not where a mailbox can then be made", async () => {
		const res = await createMailbox(as("owner").cookie, "help@example.com");
		expect(res.status).toBe(409);
		expect(await codeOf(res)).toBe("MAILBOX_EXISTS");
	});

	it.each([
		["a +tag", "help+x@example.com", "MAILBOX_ADDRESS"],
		["no address", "help", "MAILBOX_ADDRESS"],
		["a path", "../x@example.com", "MAILBOX_ADDRESS"],
		["a domain the instance was not set up for", "help@evil.test", "DOMAIN_NOT_HANDLED"],
		["a subdomain of it", "help@mail.example.com", "DOMAIN_NOT_HANDLED"],
	])("is not %s", async (_what, address, code) => {
		const res = await give(DESK, address);
		expect(res.status).toBe(400);
		expect(await codeOf(res)).toBe(code);
	});

	it("refuses a body with more than the address", async () => {
		const res = await as("admin").post(R(DESK), { address: "x@example.com", mailbox: OTHER });
		expect(res.status).toBe(400);
	});

	it("is given to a mailbox the path names by its own address, never by an alias", async () => {
		expect((await give("help@example.com", "x@example.com")).status).toBe(404);
		expect((await as("admin").fetch(R("help@example.com"))).status).toBe(404);
		expect((await give("nobody@example.com", "x@example.com")).status).toBe(404);
	});

	it("is at most twenty for a mailbox", async () => {
		const many = "many@example.com";
		expect((await createMailbox(as("owner").cookie, many)).status).toBe(201);
		for (let n = 1; n <= 20; n++) {
			expect((await give(many, `many-${n}@example.com`)).status, `alias ${n}`).toBe(201);
		}
		const one = await give(many, "many-21@example.com");
		expect(one.status).toBe(409);
		expect(await codeOf(one)).toBe("TOO_MANY_ADDRESSES");
		expect((await addressRows(many)).length).toBe(21);
	});

	it("never removes or changes the own address (decision 4)", async () => {
		const res = await take(DESK, DESK);
		expect(res.status).toBe(409);
		expect(await codeOf(res)).toBe("OWN_ADDRESS");
		const notHis = await take(DESK, OTHER);
		expect(notHis.status).toBe(404);
		expect(await codeOf(notHis)).toBe("NOT_AN_ALIAS");
		expect((await addressRows(OTHER)).length).toBe(1);
	});
});

describe("mail for an alias (decision 4, B1)", () => {
	it("is filed in its mailbox by the envelope, in capitals and with a +tag", async () => {
		const result = await deliver(message("To the alias", "Someone <else@elsewhere.test>"), {
			to: "Help+Urgent@Example.COM",
		});
		expect(result).toEqual({ rejections: [], threw: null });
		const filed = await stored("To the alias");
		expect(filed?.folder_id).toBe("inbox");
		expect(await stored("To the alias", OTHER)).toBeUndefined();
		// It says which address it came to, from the envelope, as routing read it (decision 5),
		// and the answer a member reads says it too.
		expect(await deliveredTo("To the alias")).toBe("help@example.com");
		const shown = await json<{ delivered_to: string | null }>(
			await as("reader").fetch(`${M}/emails/${filed?.id}`),
		);
		expect(shown.delivered_to).toBe("help@example.com");
		// What the instance has seen of the alias: mail arrived today, told to a member of the
		// mailbox who manages the instance.
		const mine = await listed(DESK, "owner");
		expect(mine.observed).toBe(true);
		const alias = mine.addresses.find((one) => one.address === "help@example.com");
		expect(alias?.arrivedOn).toBe(new Date().toISOString().slice(0, 10));
	});

	it("is not told to a manager who is not a member: managing is not reading", async () => {
		const theirs = await listed(DESK, "admin");
		expect(theirs.observed).toBe(false);
		for (const one of theirs.addresses) {
			expect([one.arrivedOn, one.leftOn, one.refused], one.address).toEqual([null, null, null]);
		}
		// What the instance was told is the same for both.
		expect(theirs.addresses.map((one) => [one.address, one.own, one.configured])).toEqual(
			(await listed(DESK, "owner")).addresses.map((one) => [one.address, one.own, one.configured]),
		);
	});

	it("is not moved by a To header that names an alias of another mailbox", async () => {
		// The header is in the bytes and among the header fields the platform hands over.
		const { message: arriving, rejections } = inbound(
			OTHER,
			message("Header names the alias", "help@example.com"),
			{ headers: new Headers({ to: "help@example.com", "delivered-to": "help@example.com" }) },
		);
		const ctx = createExecutionContext();
		await receive(arriving, env as unknown as Parameters<typeof receive>[1], ctx);
		await waitOnExecutionContext(ctx);
		expect(rejections).toEqual([]);
		expect((await stored("Header names the alias", OTHER))?.folder_id).toBe("inbox");
		expect(await stored("Header names the alias")).toBeUndefined();
		// The address it came to is the envelope's, never the header's.
		expect(await deliveredTo("Header names the alias", OTHER)).toBe(OTHER);
	});

	it("says it came to the own address when it did", async () => {
		const result = await deliver(message("To the own address", "help@example.com"), {
			to: "DESK+x@example.com",
		});
		expect(result).toEqual({ rejections: [], threw: null });
		expect(await deliveredTo("To the own address")).toBe(DESK);
	});

	it("names no mailbox in a path: an alias there is not found, for a member too", async () => {
		const alias = `/api/v1/mailboxes/${encodeURIComponent("help@example.com")}`;
		for (const who of ["owner", "boxowner", "reader"]) {
			expect((await as(who).fetch(alias)).status, who).toBe(404);
			expect((await as(who).fetch(`${alias}/emails?folder=inbox`)).status, who).toBe(404);
		}
		// The mailbox has one name in a path: its id.
		const box = await json<{ id: string; email: string; addresses: string[] }>(
			await as("reader").fetch(M),
		);
		expect(box.id).toBe((await mailboxName(DESK)).id);
		expect(box.addresses).toEqual([DESK, "help@example.com"]);
	});

	it("shows every member the mailbox's addresses, own first", async () => {
		const mine = await json<{ email: string; addresses: string[] }[]>(
			await as("reader").fetch("/api/v1/mailboxes"),
		);
		expect(mine.find((one) => one.email === DESK)?.addresses).toEqual([DESK, "help@example.com"]);
	});
});

describe("taking an alias (decision 6)", () => {
	it("refuses later mail for it and loses nothing that arrived through it", async () => {
		expect((await take(DESK, "help@example.com")).status).toBe(204);
		expect(await audited("mailbox.address_removed")).toEqual([
			{ actor_user_id: ids.admin, target: DESK, detail: "address: help@example.com, as: manager" },
		]);
		const before = (await rows(`SELECT id FROM emails`)).length;
		const result = await deliver(message("After it was taken"), { to: "help@example.com" });
		expect(result.rejections).toEqual(["Unknown recipient"]);
		expect((await rows(`SELECT id FROM emails`)).length).toBe(before);
		expect((await rows(`SELECT id FROM arrivals`)).length).toBe(0);
		expect((await stored("To the alias"))?.folder_id).toBe("inbox");
		// What arrived through it keeps the address it came to.
		expect(await deliveredTo("To the alias")).toBe("help@example.com");
	});

	it("may give it to another mailbox at once, and the record says it was another's", async () => {
		const res = await give(OTHER, "help@example.com");
		expect(res.status).toBe(201);
		expect(await json<AliasGiven>(res)).toEqual({ address: "help@example.com", wasAnothers: true });
		expect((await audited("mailbox.address_added")).at(-1)).toEqual({
			actor_user_id: ids.admin,
			target: OTHER,
			detail: "address: help@example.com, was: another mailbox, as: manager",
		});
		const result = await deliver(message("Now the other's"), { to: "help@example.com" });
		expect(result).toEqual({ rejections: [], threw: null });
		expect((await stored("Now the other's", OTHER))?.folder_id).toBe("inbox");
		expect(await stored("Now the other's")).toBeUndefined();
		// Given back to the first mailbox, it says the same.
		expect((await take(OTHER, "help@example.com")).status).toBe(204);
		const back = await json<AliasGiven>(await give(DESK, "help@example.com"));
		expect(back.wasAnothers).toBe(true);
	});
});

describe("deleting a mailbox", () => {
	it("takes its aliases with it, on the record, and refuses mail for them afterwards", async () => {
		const gone = "gone@example.com";
		expect((await createMailbox(as("owner").cookie, gone)).status).toBe(201);
		expect((await give(gone, "gone-alias@example.com")).status).toBe(201);
		const owner = await signedInAgain("owner");
		expect((await owner.fetch(path(gone), { method: "DELETE" })).status).toBe(200);
		const left = await testEnv.DB.prepare(
			`select count(*) as "n" from "mailbox_addresses" where "address" in (?1, ?2)`,
		)
			.bind(gone, "gone-alias@example.com")
			.first<{ n: number }>();
		expect(left?.n).toBe(0);
		expect(await audited("mailbox.address_removed")).toContainEqual({
			actor_user_id: expect.any(String),
			target: gone,
			detail: "address: gone-alias@example.com",
		});
		const result = await deliver(message("For a deleted mailbox"), {
			to: "gone-alias@example.com",
		});
		expect(result.rejections).toEqual(["Unknown recipient"]);
		// Given again, the record says it was another mailbox's.
		const again = await json<AliasGiven>(await give(OTHER, "gone-alias@example.com"));
		expect(again.wasAnothers).toBe(true);
	});
});

describe("when two ask at once (decision 2)", () => {
	const rowsFor = async (address: string) =>
		(
			await testEnv.DB.prepare(
				`select count(*) as "n" from "mailbox_addresses" where "address" = ?1`,
			)
				.bind(address)
				.first<{ n: number }>()
		)?.n ?? 0;

	it("gives one address to one mailbox when it is given to two at once", async () => {
		const address = "race-one@example.com";
		const answers = await Promise.all([give(DESK, address), give(OTHER, address)]);
		expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
		expect(await rowsFor(address)).toBe(1);
	});

	it("lets one win when an alias is given while a mailbox is made at the address", async () => {
		const address = "race-two@example.com";
		const [given, made] = await Promise.all([
			give(DESK, address),
			createMailbox(as("owner").cookie, address),
		]);
		expect([given.status, made.status].sort()).toEqual([201, 409]);
		expect(await rowsFor(address)).toBe(1);
		const mailboxes = await testEnv.DB.prepare(
			`select count(*) as "n" from "mailboxes" where "address" = ?1`,
		)
			.bind(address)
			.first<{ n: number }>();
		// Either the mailbox was made with its own row, or the alias was given and no mailbox.
		expect(mailboxes?.n).toBe(made.status === 201 ? 1 : 0);
	});
});

describe("a mailbox whose own address has no row", () => {
	const LOST = "lost@example.com";
	const ownRow = async () =>
		testEnv.DB.prepare(`select "own" from "mailbox_addresses" where "address" = ?1 and "own" = 1`)
			.bind(LOST)
			.first<{ own: number }>();

	it("cannot have its address given as an alias, and gets the row back when a member reaches it", async () => {
		expect((await createMailbox(as("owner").cookie, LOST)).status).toBe(201);
		await testEnv.DB.prepare(`delete from "mailbox_addresses" where "address" = ?1`)
			.bind(LOST)
			.run();
		expect(await ownRow()).toBeNull();
		const refused = await give(OTHER, LOST);
		expect(refused.status).toBe(409);
		expect(await codeOf(refused)).toBe("ADDRESS_TAKEN");
		expect(await ownRow()).toBeNull();
		// The guard writes it again after the answer; it is looked for until it is there.
		expect((await as("owner").fetch(path(LOST))).status).toBe(200);
		for (let tries = 0; tries < 50 && (await ownRow()) === null; tries++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		expect(await ownRow()).toEqual({ own: 1 });
		const result = await deliver(message("After the repair", LOST), { to: LOST });
		expect(result).toEqual({ rejections: [], threw: null });
		expect((await stored("After the repair", LOST))?.folder_id).toBe("inbox");
	});
});

describe("the instance's audit log", () => {
	it("answers an address row with its address and whether it was another's, nothing more", async () => {
		const answer = await json<{ rows: { action: string; detail: Record<string, unknown> }[] }>(
			await as("admin").post("/api/v1/audit", asked("action=mailbox.address_added")),
		);
		expect(answer.rows.length).toBeGreaterThan(0);
		for (const row of answer.rows) {
			expect(Object.keys(row.detail).sort()).toEqual(["address", "wasAnothers"]);
		}
		expect(answer.rows.map((row) => row.detail)).toContainEqual({
			address: "help@example.com",
			wasAnothers: true,
		});
	});
});
