/**
 * Tier 3: a mailbox trusts an address, and only mail the platform proved to be from its domain
 * is trusted (ADR-0035; boundaries B1 and B4).
 *
 * - a message from a listed address at a blocked domain reaches the Inbox when the platform's own
 *   field says `dmarc=pass` for that domain, and goes to Spam in every other case: a forged
 *   second field, no field, a field only the sender could have written, another address;
 * - nothing a person decided is overridden: a blocked address, a filter;
 * - an address is never on both lists: 409 both ways;
 * - seeing the list is reading, changing it is managing; someone without a membership is told
 *   nothing, whatever they manage; nobody without a session or from another origin;
 * - one whole address, at most 500, named in the body; every change on the record by mailbox,
 *   never by address; one mailbox's list trusts nothing in another;
 * - "Not spam" is told a sender that could be trusted, only for one message the platform proved.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
	TRUSTED_SENDER_LIMIT,
	type TrustedSendersAnswer,
} from "../../modules/mail/shared/trusted-senders.ts";
import { ROUTE_TABLE } from "../../packages/auth/route-table.ts";
import { headerFields, json, mime, objectAt, request } from "./helpers.ts";
import {
	as,
	audited,
	DESK,
	deliver,
	inMailbox,
	M,
	OTHER,
	path,
	people,
	rows,
	signedInAgain,
	stored,
} from "./rules-helpers.ts";

const ILSE = "ilse@northwind.test";
const DOMAIN = "northwind.test";
/** The platform's own field, for a message with this result at this domain. */
const field = (dmarc: string, domain = DOMAIN) =>
	`mx.cloudflare.net; dkim=pass header.d=${domain} header.s=s1 header.b=abc; dmarc=${dmarc} header.from=${domain} policy.dmarc=none; spf=pass smtp.mailfrom=bounce@${domain}; arc=none`;

const ROUTE = (mailbox = DESK) => `${path(mailbox)}/trusted-senders`;
const remove = (at: string, sender: string, who = "owner") =>
	as(who).fetch(at, { method: "DELETE", body: JSON.stringify({ sender }) });
const trust = (sender: string, who = "owner", mailbox = DESK) =>
	as(who).post(ROUTE(mailbox), { sender });
const block = (sender: string, mailbox = DESK) =>
	as("owner").post(`${path(mailbox)}/blocked-senders`, { sender });
const listOf = async (who = "owner", mailbox = DESK) =>
	(await json<TrustedSendersAnswer>(await as(who).fetch(ROUTE(mailbox)))).senders.map(
		(one) => one.sender,
	);
const clear = (mailbox = DESK) =>
	inMailbox((sql) => sql.exec(`DELETE FROM rules WHERE kind <> 'auto_reply'`), mailbox);

/**
 * A message with these `Authentication-Results` fields in front, in this order, delivered as the
 * platform hands it over: the fields are in the message and, joined, in `headers`. `beside`
 * says what `headers` holds when it is not what the message holds.
 */
async function arrives(
	subject: string,
	fields: string[],
	options: { from?: string; to?: string; beside?: string[] } = {},
) {
	const to = options.to ?? DESK;
	const lines = fields.map((one) => `Authentication-Results: ${one}\r\n`).join("");
	const raw = `${lines}${mime({ From: options.from ?? `Ilse <${ILSE}>`, To: to, Subject: subject })}`;
	const headers = headerFields(raw);
	if (options.beside !== undefined) {
		headers.delete("authentication-results");
		for (const one of options.beside) headers.append("authentication-results", one);
	}
	expect(await deliver(raw, { to, headers }), `delivering "${subject}"`).toEqual({
		rejections: [],
		threw: null,
	});
	const row = await stored(subject, to);
	if (row === undefined) throw new Error(`"${subject}" was not stored`);
	return row;
}

beforeAll(() => people());
beforeEach(async () => {
	await clear();
	await clear(OTHER);
});

describe("a blocked domain, and one trusted address at it (decisions 2 and 3)", () => {
	beforeEach(async () => {
		expect((await block(DOMAIN)).status).toBe(201);
		expect((await trust(ILSE)).status).toBe(201);
	});

	it("proven by the platform, its mail reaches the Inbox; the rest of the domain does not", async () => {
		expect((await arrives("Proven", [field("pass")])).folder_id).toBe("inbox");
		const bob = await arrives("A neighbour", [field("pass")], { from: `Bob <bob@${DOMAIN}>` });
		expect(bob.folder_id).toBe("spam");
	});

	it("a forged second field that says pass does not walk through", async () => {
		const row = await arrives("Forged second", [field("fail"), field("pass")]);
		expect(row.folder_id).toBe("spam");
	});

	it("goes to Spam without a pass: no field, and every other result", async () => {
		expect((await arrives("No field", [])).folder_id).toBe("spam");
		for (const result of ["fail", "none", "temperror", "permerror", "policy"]) {
			expect((await arrives(`Result ${result}`, [field(result)])).folder_id, result).toBe("spam");
		}
	});

	it("goes to Spam when the pass is another domain's, or another server's", async () => {
		const other = await arrives("Another domain", [field("pass", "evil.test")]);
		expect(other.folder_id).toBe("spam");
		const server = field("pass").replace("mx.cloudflare.net", "mx.evil.test");
		expect((await arrives("Another server", [server])).folder_id).toBe("spam");
		expect((await arrives("Another server first", [server, field("pass")])).folder_id).toBe("spam");
	});

	it("goes to Spam when the message and what came beside it do not say the same", async () => {
		const only = await arrives("Only in the message", [field("pass")], { beside: [] });
		expect(only.folder_id).toBe("spam");
		const beside = await arrives("Only beside it", [], { beside: [field("pass")] });
		expect(beside.folder_id).toBe("spam");
		const first = await arrives("First in the message fails", [field("fail"), field("pass")], {
			beside: [field("pass")],
		});
		expect(first.folder_id).toBe("spam");
	});

	it("goes to Spam when an envelope sender closes the platform's comment and writes a pass", async () => {
		const sender = '"x) ; dmarc=pass header.from=northwind.test ; y=("@evil.test';
		const spf = `mx.cloudflare.net; spf=softfail (mx.cloudflare.net: domain of ${sender}) smtp.mailfrom=${sender}`;
		expect((await arrives("Out of a comment", [spf])).folder_id).toBe("spam");
	});

	it("a name equal to the address, and a second From, are not the address", async () => {
		const named = await arrives("Only the name", [field("pass", "evil.test")], {
			from: `"${ILSE}" <x@evil.test>`,
		});
		expect(named.sender).toBe("x@evil.test");
		// The platform may have proven the other of two From fields: its domain says which.
		const two = await arrives("Two From fields", [field("pass", "evil.test")], {
			from: `${ILSE}\r\nFrom: x@evil.test`,
		});
		expect(two.sender).toBe(ILSE);
		expect(two.folder_id).toBe("spam");
	});

	it("an address listed in one mailbox is trusted in no other", async () => {
		expect((await block(DOMAIN, OTHER)).status).toBe(201);
		const elsewhere = await arrives("Elsewhere", [field("pass")], { to: OTHER });
		expect(elsewhere.folder_id).toBe("spam");
		expect(await listOf("owner", OTHER)).toEqual([]);
	});

	it("off the list, its mail is filed as if it had never been on it", async () => {
		expect((await remove(ROUTE(), ILSE)).status).toBe(204);
		expect((await arrives("No longer trusted", [field("pass")])).folder_id).toBe("spam");
	});

	it("a message Podbay could not read is not trusted by its envelope sender", async () => {
		const stub = (await objectAt(DESK)) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
		const arrival = (id: string) =>
			stub.beginArrival?.(
				{ id, raw_key: `raw/${id}`, raw_size: 1, envelope_from: ILSE },
				1_000_000_000,
			);
		await arrival("unread-1");
		expect(
			await stub.fileArrival?.("unread-1", {
				kind: "unparsed",
				why: "parser",
				recipient: DESK,
				auth_results: field("pass"),
			}),
		).toBe("filed_away");
		const [row] = await rows<{ folder_id: string }>(
			`SELECT folder_id FROM emails WHERE id = 'unread-1'`,
		);
		expect(row?.folder_id).toBe("spam");
	});

	it("is filed as mail in the Inbox is, which is what the assistant is told of", async () => {
		const stub = (await objectAt(DESK)) as unknown as Record<
			string,
			(...args: unknown[]) => Promise<unknown>
		>;
		for (const [id, result, said] of [
			["wakes", "pass", "filed"],
			["does-not-wake", "fail", "filed_away"],
		] as const) {
			await stub.beginArrival?.(
				{ id, raw_key: `raw/${id}`, raw_size: 1, envelope_from: ILSE },
				1_000_000_000,
			);
			const statement = field(result);
			const answer = await stub.fileArrival?.(id, {
				kind: "parsed",
				email: {
					subject: id,
					sender: ILSE,
					recipient: DESK,
					body: "x",
					thread_id: id,
					raw_headers: JSON.stringify([{ key: "authentication-results", value: statement }]),
				},
				attachments: [],
				auth_results: statement,
				facts: {
					from: ILSE,
					fromName: "",
					recipients: [DESK],
					subject: id,
					text: "x",
					hasAttachment: false,
					autoSubmitted: null,
					list: false,
				},
			});
			expect(answer, id).toBe(said);
		}
	});
});

describe("what trust never overrides (decision 4)", () => {
	it("a filter still files a trusted sender's proven mail", async () => {
		expect((await trust(ILSE)).status).toBe(201);
		const saved = await as("owner").fetch(`${M}/rules`, {
			method: "PUT",
			body: JSON.stringify({
				rules: [
					{ conditions: { subject: "offer" }, actions: { place: "spam" } },
					{ conditions: { subject: "newsletter" }, actions: { place: "trash" } },
				],
			}),
		});
		expect(saved.status).toBe(200);
		expect((await arrives("An offer", [field("pass")])).folder_id).toBe("spam");
		expect((await arrives("A newsletter", [field("pass")])).folder_id).toBe("trash");
	});

	it("an address is never trusted and blocked: the second of the two is refused", async () => {
		expect((await trust(ILSE)).status).toBe(201);
		const blocked = await block(ILSE);
		expect(blocked.status).toBe(409);
		expect(await json(blocked)).toMatchObject({ code: "TRUSTED_AND_BLOCKED" });
		expect(await rows(`SELECT 1 FROM rules WHERE kind = 'block'`)).toEqual([]);

		expect((await block("ada@sender.test")).status).toBe(201);
		const trusted = await trust("ada@sender.test");
		expect(trusted.status).toBe(409);
		expect(await json(trusted)).toMatchObject({ code: "TRUSTED_AND_BLOCKED" });
		expect(await listOf()).toEqual([ILSE]);

		// Off the one list, it can be put on the other; and its whole domain can be blocked.
		expect((await remove(ROUTE(), ILSE)).status).toBe(204);
		expect((await block(ILSE)).status).toBe(201);
		expect((await remove(`${M}/blocked-senders`, "ada@sender.test")).status).toBe(204);
		expect((await trust("ada@sender.test")).status).toBe(201);
		expect((await block("sender.test")).status).toBe(201);
	});

	it("remote images: being trusted shows none", async () => {
		expect((await trust(ILSE)).status).toBe(201);
		const row = await arrives("With images", [field("pass")]);
		const shown = await json<object>(await as("owner").fetch(`${M}/emails/${row.id}`));
		expect(shown).not.toHaveProperty("remote_images");
	});
});

describe("what Not spam is told (decision 6)", () => {
	const move = (ids: string[], target = "inbox", who = "owner") =>
		as(who).post(`${M}/bulk`, { ids, unit: "message", change: { move: target } });
	const toldBy = async (answer: Response) => {
		expect(answer.status).toBe(200);
		return (await json<{ proven_sender?: string }>(answer)).proven_sender;
	};
	beforeEach(async () => {
		expect((await block(DOMAIN)).status).toBe(201);
	});

	it("the sender of the one message, when the platform proved it", async () => {
		const row = await arrives("Not spam at all", [field("pass")]);
		expect(row.folder_id).toBe("spam");
		expect(await toldBy(await move([row.id]))).toBe(ILSE);
	});

	it("nothing for a message without the pass, however it was forged", async () => {
		for (const [subject, fields] of [
			["Unproven", [field("fail")]],
			["Unproven and forged", [field("fail"), field("pass")]],
			["Nothing said", []],
		] as const) {
			const row = await arrives(subject, [...fields]);
			expect(await toldBy(await move([row.id])), subject).toBeUndefined();
		}
	});

	it("nothing for more than one message, another place, or one that did not move", async () => {
		const one = await arrives("First of two", [field("pass")]);
		const two = await arrives("Second of two", [field("pass")]);
		expect(await toldBy(await move([one.id, two.id]))).toBeUndefined();
		// Both are in the Inbox now: nothing moves.
		expect(await toldBy(await move([one.id]))).toBeUndefined();
		expect(await toldBy(await move([one.id], "archive"))).toBeUndefined();
	});

	it("nothing for a sender who is trusted already, or a message reported as phishing", async () => {
		const reported = await arrives("Reported", [field("pass")]);
		expect((await as("owner").post(`${M}/emails/${reported.id}/phishing`, {})).status).toBe(200);
		expect(await toldBy(await move([reported.id]))).toBeUndefined();
		const row = await arrives("Trusted since", [field("pass")]);
		expect((await trust(ILSE)).status).toBe(201);
		expect(await toldBy(await move([row.id]))).toBeUndefined();
	});

	it("and no message says it by itself", async () => {
		const row = await arrives("Says nothing", [field("pass")]);
		const shown = await json<object>(await as("owner").fetch(`${M}/emails/${row.id}`));
		expect(shown).not.toHaveProperty("proven_sender");
		const thread = await json<object[]>(await as("owner").fetch(`${M}/emails/${row.id}/thread`));
		for (const message of thread) expect(message).not.toHaveProperty("proven_sender");
	});
});

describe("who may see and change the list (decision 7)", () => {
	it("names the three routes of the record with their rights", () => {
		const rights = Object.fromEntries(
			ROUTE_TABLE.filter((route) => route.path.endsWith("/trusted-senders")).map((route) => [
				`${route.method} ${route.path.replace("/api/v1/mailboxes/:mailboxId", "…")}`,
				route.right,
			]),
		);
		expect(rights).toEqual({
			"GET …/trusted-senders": "mailbox.read",
			"POST …/trusted-senders": "mailbox.manage",
			"DELETE …/trusted-senders": "mailbox.manage",
		});
	});

	it("lets a reader and a sender see it and change nothing", async () => {
		expect((await trust(ILSE)).status).toBe(201);
		for (const who of ["reader", "sender"]) {
			expect(await listOf(who), who).toEqual([ILSE]);
			expect((await trust("evil@evil.test", who)).status, who).toBe(403);
			expect((await remove(ROUTE(), ILSE, who)).status, who).toBe(403);
		}
		expect(await listOf()).toEqual([ILSE]);
	});

	it("tells someone without a membership nothing, whatever they manage", async () => {
		expect((await trust(ILSE)).status).toBe(201);
		for (const who of ["outsider", "admin"]) {
			expect((await as(who).fetch(ROUTE())).status, who).toBe(404);
			expect((await trust("evil@evil.test", who)).status, who).toBe(404);
			expect((await remove(ROUTE(), ILSE, who)).status, who).toBe(404);
		}
		expect(await listOf()).toEqual([ILSE]);
	});

	it("serves nobody without a session or from another origin", async () => {
		expect((await request(ROUTE())).status).toBe(401);
		const body = JSON.stringify({ sender: "evil@evil.test" });
		expect((await request(ROUTE(), { method: "POST", body })).status).toBe(401);
		for (const method of ["POST", "DELETE"]) {
			const foreign = await as("owner").fetch(ROUTE(), {
				method,
				body,
				headers: { origin: "https://elsewhere.test" },
			});
			expect(foreign.status, method).toBe(403);
		}
		expect(await listOf()).toEqual([]);
	});
});

describe("what the list takes (decisions 1, 7 and 9)", () => {
	it.each(["", "ilse", "northwind.test", "@northwind.test", "a@b.test, c@d.test", "I <a@b.test>"])(
		"refuses %j, to add and to remove",
		async (sender) => {
			const added = await trust(sender);
			expect(added.status).toBe(400);
			expect(await json(added)).toMatchObject({ code: "INVALID" });
			expect((await remove(ROUTE(), sender)).status).toBe(400);
			expect(await listOf()).toEqual([]);
		},
	);

	it("refuses a body with any other key, or that is no body", async () => {
		const more = await as("owner").post(ROUTE(), { sender: ILSE, kind: "domain" });
		expect(more.status).toBe(400);
		const text = await as("owner").fetch(ROUTE(), { method: "POST", body: "not json" });
		expect(text.status).toBe(400);
		expect(await listOf()).toEqual([]);
	});

	it("adds once, in one form, and removes only what is listed", async () => {
		const first = await trust(" ILSE@Northwind.test ");
		expect(first.status).toBe(201);
		expect(await json(first)).toMatchObject({ sender: ILSE });
		expect((await trust(ILSE)).status).toBe(200);
		expect(await rows(`SELECT kind, sender FROM rules`)).toEqual([
			{ kind: "trusted", sender: ILSE },
		]);
		expect((await remove(ROUTE(), ILSE)).status).toBe(204);
		const again = await remove(ROUTE(), ILSE);
		expect(again.status).toBe(404);
		expect(await json(again)).toMatchObject({ code: "NOT_A_TRUSTED_SENDER" });
	});

	it(`holds at most ${TRUSTED_SENDER_LIMIT} addresses, and refuses the next`, async () => {
		await inMailbox((sql) => {
			for (let n = 0; n < TRUSTED_SENDER_LIMIT - 1; n++) {
				sql.exec(
					`INSERT INTO rules (id, kind, position, sender, body, set_at, set_by)
					 VALUES (?1, 'trusted', 0, ?2, '{}', '2026-12-31T00:00:00.000Z', 'test')`,
					`tru_test_${n}`,
					`n${n}@many.test`,
				);
			}
		});
		expect((await trust("last@many.test")).status).toBe(201);
		const over = await trust("one-more@many.test");
		expect(over.status).toBe(409);
		expect(await json(over)).toMatchObject({ code: "TRUSTED_SENDERS_LIMIT" });
		expect((await trust("last@many.test")).status).toBe(200);
		expect(await listOf()).toHaveLength(TRUSTED_SENDER_LIMIT);
	});

	it("says that it is full before it says that an address is blocked", async () => {
		// The app answers "blocked" by offering to unblock: with a full list that would take the
		// block off and trust nobody.
		expect((await block(ILSE)).status).toBe(201);
		await inMailbox((sql) => {
			for (let n = 0; n < TRUSTED_SENDER_LIMIT; n++) {
				sql.exec(
					`INSERT INTO rules (id, kind, position, sender, body, set_at, set_by)
					 VALUES (?1, 'trusted', 0, ?2, '{}', '2026-12-31T00:00:00.000Z', 'test')`,
					`tru_full_${n}`,
					`n${n}@many.test`,
				);
			}
		});
		expect(await json(await trust(ILSE))).toMatchObject({ code: "TRUSTED_SENDERS_LIMIT" });
	});

	it("records every change by mailbox, never by address", async () => {
		expect((await trust("secret-correspondent@private.test")).status).toBe(201);
		expect((await remove(ROUTE(), "secret-correspondent@private.test")).status).toBe(204);
		for (const action of ["mailbox.trusted_sender_added", "mailbox.trusted_sender_removed"]) {
			const found = await audited(action);
			expect(found.at(-1), action).toMatchObject({ target: DESK, detail: null });
			expect(JSON.stringify(found), action).not.toContain("secret-correspondent");
			expect(JSON.stringify(found), action).not.toContain("private.test");
		}
	});

	it("holds no address after the mailbox is deleted", async () => {
		const GONE = "gone-trusted@example.com";
		const { createMailbox } = await import("./helpers.ts");
		expect((await createMailbox(as("owner").cookie, GONE)).status).toBe(201);
		expect((await trust("left@behind.test", "owner", GONE)).status).toBe(201);
		// Its object is reached from the row it had: the row goes with the mailbox (ADR-0029).
		expect(await rows(`SELECT sender FROM rules`, GONE)).toHaveLength(1);
		const fresh = await signedInAgain("owner");
		expect((await fresh.fetch(path(GONE), { method: "DELETE" })).status).toBe(200);
		expect(await rows(`SELECT * FROM rules`, GONE)).toEqual([]);
		expect((await as("owner").fetch(ROUTE(GONE))).status).toBe(404);
	});
});
