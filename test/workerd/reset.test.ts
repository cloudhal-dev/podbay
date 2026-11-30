// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: a recovery address outside Podbay and a link mailed there (ADR-0042, issue #9), every
 * row of the record's security table, with a send binding of the tests in place of the Worker's.
 *
 * - asking answers byte for byte the same whatever is asked, and mails only a proved address
 *   under its caps; the client limit refuses the eleventh request in a quarter-hour;
 * - a link works once, also for two uses at once, not after 30 minutes or a newer link, and every
 *   bad token is answered alike by check and by use;
 * - using it sets the password and ends every session, and the app, the passkeys and the keys stay;
 * - the address needs fresh proof, is refused under the instance's domains, and five wrong codes
 *   end its code; no code and no token is ever in the database or a log;
 * - each mail goes to exactly the recipient from the fixed address, takes a place in the
 *   instance's count and gives it back when refused; the caps of an account and of the instance;
 * - only the person reaches their address; Better Auth's own reset is refused.
 *
 * The days and minutes are not waited for: the rows are aged.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../../workers/app.ts";
import { tokenHash } from "../../workers/auth/people.ts";
import { LIMITED } from "../../workers/auth/public-limits.ts";
import { redeemReset } from "../../workers/auth/reset.ts";
import {
	AUTH,
	ageSessions,
	Browser,
	createMailbox,
	enableApp,
	json,
	migrate,
	nextCode,
	ORIGIN,
	passkeySignIn,
	registerPasskey,
	seedMembership,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";
import { FakeSender, type Handed } from "./sending-helpers.ts";

const FROM = "notices@example.com";
const MAILBOX = "team@example.com";
const NEW_PASSWORD = "a password chosen by a mailed link";
const fake = new FakeSender();
/** The Worker's environment with the send binding of the tests and the instance's address. */
const notices = Object.create(env, {
	EMAIL: { value: fake, enumerable: true },
	NOTICE_FROM: { value: FROM, enumerable: true },
}) as typeof env;

/** Numbers the client addresses of this file's requests, so each counts in a /64 of its own. */
let caller = 0;

/**
 * A day goes by for the caps: every code and every link made so far is a day and an hour old, so
 * a test starts with the caps of an account and of the instance empty. The rows go at the next
 * write, which nothing of an earlier test needs.
 */
async function aDayLater(): Promise<void> {
	const shift = `strftime('%Y-%m-%dT%H:%M:%fZ', "created_at", '-25 hours')`;
	await testEnv.DB.batch([
		testEnv.DB.prepare(`update "resets" set "created_at" = ${shift}`),
		testEnv.DB.prepare(`update "recovery_proofs" set "created_at" = ${shift}`),
	]);
}

/**
 * A request to the Worker with the environment above, and everything it left to do after its
 * answer done: a reset is looked up and mailed after the answer (`ctx.waitUntil`).
 */
async function send(
	path: string,
	init: RequestInit & { cookie?: string; from?: string } = {},
): Promise<Response> {
	const headers = new Headers(init.headers);
	headers.set("origin", ORIGIN);
	caller += 1;
	headers.set("cf-connecting-ip", init.from ?? `2001:db8:7e:${caller.toString(16)}::1`);
	if (init.cookie) headers.set("cookie", init.cookie);
	if (init.body !== undefined) headers.set("content-type", "application/json");
	const ctx = createExecutionContext();
	const res = await worker.fetch(
		new Request(`${ORIGIN}${path}`, { ...init, headers }),
		notices,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

const post = (path: string, body: unknown, more: { cookie?: string; from?: string } = {}) =>
	send(path, { method: "POST", body: JSON.stringify(body), ...more });

const ask = (email: string, from?: string) => post("/api/reset/request", { email }, { from });

const count = async (sql: string, ...values: unknown[]) =>
	(
		await testEnv.DB.prepare(sql)
			.bind(...values)
			.first<{ n: number }>()
	)?.n ?? 0;

/** Every row of every table of the accounts database, as text. */
async function everything(): Promise<string> {
	const tables = await testEnv.DB.prepare(
		`select "name" from "sqlite_master" where "type" = 'table' and "name" not like 'sqlite_%' and "name" not like '_cf_%'`,
	).all<{ name: string }>();
	const dumps: string[] = [];
	for (const { name } of tables.results) {
		const rows = await testEnv.DB.prepare(`select * from "${name}"`).all();
		dumps.push(JSON.stringify(rows.results));
	}
	return dumps.join("\n");
}

/** The calls the binding was given while `run` ran. */
async function mailedDuring(run: () => Promise<void>): Promise<Handed[]> {
	const before = fake.calls.length;
	await run();
	return fake.calls.slice(before);
}

const codeIn = (mail: Handed | undefined) => /\b(\d{8})\b/.exec(mail?.text ?? "")?.[1] ?? "";
const tokenIn = (mail: Handed | undefined) =>
	new RegExp(`${ORIGIN}/reset#([A-Za-z0-9_-]+)`).exec(mail?.text ?? "")?.[1] ?? "";

/** A person signed in a moment ago, with a proved recovery address. */
async function withProvedAddress(
	email: string,
	address: string,
): Promise<{ id: string; browser: Browser }> {
	const id = await seedUser(email, "member");
	const browser = new Browser();
	expect((await browser.signInAsIs(email)).status).toBe(200);
	const [mail] = await mailedDuring(async () => {
		const given = await send("/api/v1/me/recovery-address", {
			method: "PUT",
			body: JSON.stringify({ address }),
			cookie: browser.cookie,
		});
		expect(given.status).toBe(200);
	});
	const proved = await post(
		"/api/v1/me/recovery-address/proof",
		{ code: codeIn(mail) },
		{ cookie: browser.cookie },
	);
	expect(proved.status).toBe(200);
	return { id, browser };
}

/** Asks a reset for `email` and gives the token of the link that was mailed, or "". */
async function resetFor(email: string): Promise<string> {
	const mails = await mailedDuring(async () => {
		expect((await ask(email)).status).toBe(202);
	});
	return tokenIn(mails[0]);
}

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
});

beforeEach(aDayLater);

describe("asking for a link", () => {
	it("answers byte for byte the same whatever is asked, and mails only a proved address under its cap", async () => {
		await seedUser("plain@example.com", "member");
		const unproved = new Browser();
		await seedUser("unproved@example.com", "member");
		expect((await unproved.signInAsIs("unproved@example.com")).status).toBe(200);
		const given = await send("/api/v1/me/recovery-address", {
			method: "PUT",
			body: JSON.stringify({ address: "unproved@elsewhere.test" }),
			cookie: unproved.cookie,
		});
		expect(given.status).toBe(200);
		await withProvedAddress("proved@example.com", "proved@elsewhere.test");
		const capped = await withProvedAddress("capped@example.com", "capped@elsewhere.test");
		// Three resets today already: the cap of the account is reached.
		for (let i = 0; i < 3; i++) {
			await testEnv.DB.prepare(
				`insert into "resets" ("id", "user_id", "token_hash", "created_at", "expires_at", "revoked_at")
				 values (?1, ?2, ?3, ?4, ?4, ?4)`,
			)
				.bind(`rst_old_${i}`, capped.id, `old-${i}`, new Date().toISOString())
				.run();
		}

		const answers: string[] = [];
		const mails = await mailedDuring(async () => {
			for (const email of [
				"nobody@example.com",
				"plain@example.com",
				"unproved@example.com",
				"proved@example.com",
				"capped@example.com",
			]) {
				const res = await ask(email);
				answers.push(`${res.status} ${JSON.stringify([...res.headers])} ${await res.text()}`);
			}
		});
		expect(new Set(answers).size).toBe(1);
		expect(answers[0]).toMatch(/^202 /);
		expect(mails).toHaveLength(1);
		expect(mails[0]?.to).toBe("proved@elsewhere.test");
	});

	it("answers a body that is not an address with the one other answer, which names no account", async () => {
		const res = await ask("not an address");
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "Invalid request", code: "INVALID" });
	});

	it("refuses the eleventh request from one address in a quarter-hour, and serves another", async () => {
		const who = "198.51.100.200";
		const statuses: number[] = [];
		for (let i = 0; i < 11; i++) statuses.push((await ask("nobody@example.com", who)).status);
		expect(statuses.slice(0, 10)).toEqual(Array(10).fill(202));
		expect(statuses[10]).toBe(429);
		const refused = await post("/api/reset/check", { token: "x" }, { from: who });
		expect(refused.status).toBe(429);
		expect(await refused.json()).toEqual(LIMITED);
		expect((await ask("nobody@example.com", "198.51.100.201")).status).toBe(202);
	});
});

describe("the mail", () => {
	it("goes to exactly the proved address, from the fixed address, with nothing else of anyone", async () => {
		await withProvedAddress("ada@example.com", "ada.private@elsewhere.test");
		const mails = await mailedDuring(async () => {
			expect((await ask("ada@example.com")).status).toBe(202);
		});
		expect(mails).toHaveLength(1);
		const mail = mails[0] as Handed;
		expect(mail.to).toBe("ada.private@elsewhere.test");
		expect(mail.from).toBe(FROM);
		expect(mail.cc).toBeUndefined();
		expect(mail.bcc).toBeUndefined();
		expect(mail.headers).toEqual({ "Auto-Submitted": "auto-generated" });
		// No address in it at all, not even the sign-in address the link was asked for.
		for (const part of [mail.subject, mail.text ?? "", mail.html ?? ""]) {
			expect(part).not.toContain("@");
		}
		expect(tokenIn(mail)).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(await count(`select count(*) as "n" from "audit" where "action" = 'reset.sent'`)).toBe(
			2,
		);
	});

	it("takes a place in the instance's count, and gives it back when the service refuses it", async () => {
		await withProvedAddress("bo@example.com", "bo@elsewhere.test");
		const places = () => count(`select count(*) as "n" from "mail_send_log"`);
		const before = await places();
		expect(await resetFor("bo@example.com")).not.toBe("");
		expect(await places()).toBe(before + 1);

		fake.next = [{ code: "E_RECIPIENT_SUPPRESSED", message: "bo@elsewhere.test is suppressed" }];
		const lines: string[] = [];
		const spy = vi.spyOn(console, "warn").mockImplementation((line) => lines.push(String(line)));
		const refused = await mailedDuring(async () => {
			expect((await ask("bo@example.com")).status).toBe(202);
		});
		spy.mockRestore();
		expect(refused).toHaveLength(1);
		expect(await places()).toBe(before + 1);
		// The address is marked unreachable: no more is mailed there, and its person is told.
		expect(await mailedDuring(async () => void (await ask("bo@example.com")))).toHaveLength(0);
		expect(lines.join("\n")).not.toContain("@");
		expect(lines.join("\n")).toContain("E_RECIPIENT_SUPPRESSED");
	});

	it("is not mailed a fourth time in a day to one account, nor an eleventh time in an hour for the instance", async () => {
		await withProvedAddress("cy@example.com", "cy@elsewhere.test");
		const three = await mailedDuring(async () => {
			for (let i = 0; i < 4; i++) expect((await ask("cy@example.com")).status).toBe(202);
		});
		expect(three).toHaveLength(3);
		// A day later the account may be mailed again.
		await testEnv.DB.prepare(
			`update "resets" set "created_at" = ?1 where "user_id" = (select "id" from "user" where "email" = 'cy@example.com')`,
		)
			.bind(new Date(Date.now() - 25 * 3_600_000).toISOString())
			.run();

		// Ten resets of the instance in the last hour, of other people.
		const someone = await seedUser("someone@example.com", "member");
		await testEnv.DB.prepare(`delete from "resets" where "created_at" > ?1`)
			.bind(new Date(Date.now() - 3_600_000).toISOString())
			.run();
		for (let i = 0; i < 10; i++) {
			await testEnv.DB.prepare(
				`insert into "resets" ("id", "user_id", "token_hash", "created_at", "expires_at", "revoked_at")
				 values (?1, ?2, ?3, ?4, ?4, ?4)`,
			)
				.bind(`rst_inst_${i}`, someone, `inst-${i}`, new Date().toISOString())
				.run();
		}
		expect(await mailedDuring(async () => void (await ask("cy@example.com")))).toHaveLength(0);
		// An hour later the instance may send again.
		await testEnv.DB.prepare(`update "resets" set "created_at" = ?1 where "user_id" = ?2`)
			.bind(new Date(Date.now() - 2 * 3_600_000).toISOString(), someone)
			.run();
		expect(await mailedDuring(async () => void (await ask("cy@example.com")))).toHaveLength(1);
	});
});

describe("the link", () => {
	beforeAll(async () => {
		await withProvedAddress("dee@example.com", "dee@elsewhere.test");
	});

	it("works once, also for two uses at once", async () => {
		const token = await resetFor("dee@example.com");
		expect((await post("/api/reset/check", { token })).status).toBe(200);
		const [first, second] = await Promise.all([
			post("/api/reset/use", { token, password: NEW_PASSWORD }),
			post("/api/reset/use", { token, password: `${NEW_PASSWORD} two` }),
		]);
		expect([first.status, second.status].sort()).toEqual([200, 410]);
		expect((await post("/api/reset/use", { token, password: NEW_PASSWORD })).status).toBe(410);
		expect(await count(`select count(*) as "n" from "audit" where "action" = 'reset.used'`)).toBe(
			1,
		);
	});

	it("is taken by one of two uses in the same millisecond, and only that one sets the password", async () => {
		const token = await resetFor("dee@example.com");
		const row = await testEnv.DB.prepare(
			`select "id", "user_id" from "resets" where "token_hash" = ?1`,
		)
			.bind(await tokenHash(token))
			.first<{ id: string; user_id: string }>();
		const now = Date.now();
		const results = await Promise.all(
			["hash-of-the-first", "hash-of-the-second"].map((passwordHash) =>
				redeemReset(testEnv.DB, {
					id: row?.id ?? "",
					userId: row?.user_id ?? "",
					passwordHash,
					now,
				}),
			),
		);
		expect(results.filter(Boolean)).toHaveLength(1);
		const winner = results[0] ? "hash-of-the-first" : "hash-of-the-second";
		const stored = await testEnv.DB.prepare(
			`select "password" from "account" where "userId" = ?1 and "providerId" = 'credential'`,
		)
			.bind(row?.user_id)
			.first<{ password: string }>();
		expect(stored?.password).toBe(winner);
		expect(
			await count(
				`select count(*) as "n" from "audit" where "action" = 'reset.used' and "at" = ?1`,
				new Date(now).toISOString(),
			),
		).toBe(1);
	});

	it("does not use itself up on a password that is too short", async () => {
		const token = await resetFor("dee@example.com");
		expect((await post("/api/reset/use", { token, password: "short" })).status).toBe(400);
		expect((await post("/api/reset/check", { token })).status).toBe(200);
	});

	it("says the same of a token unknown, used, replaced, run out or malformed, to check and to use", async () => {
		const used = await resetFor("dee@example.com");
		expect((await post("/api/reset/use", { token: used, password: NEW_PASSWORD })).status).toBe(
			200,
		);
		const replaced = await resetFor("dee@example.com");
		const expired = await resetFor("dee@example.com");
		await testEnv.DB.prepare(
			`update "resets" set "created_at" = ?2, "expires_at" = ?2 where "token_hash" = ?1`,
		)
			.bind(await tokenHash(expired), new Date(Date.now() - 1000).toISOString())
			.run();
		const bodies = new Set<string>();
		for (const token of ["x".repeat(43), used, replaced, expired, "", "a".repeat(400)]) {
			for (const path of ["/api/reset/check", "/api/reset/use"]) {
				const res = await post(path, { token, password: NEW_PASSWORD });
				bodies.add(`${res.status} ${await res.text()}`);
			}
		}
		expect([...bodies]).toEqual([
			`410 ${JSON.stringify({ error: "This link is not valid any more", code: "RESET_GONE" })}`,
		]);
	});

	it("is a link of thirty minutes, its token in the fragment", async () => {
		const mails = await mailedDuring(async () => void (await ask("dee@example.com")));
		expect(mails[0]?.text).toContain(`${ORIGIN}/reset#`);
		const row = await testEnv.DB.prepare(
			`select "created_at", "expires_at" from "resets" order by "created_at" desc limit 1`,
		).first<{ created_at: string; expires_at: string }>();
		expect(Date.parse(row?.expires_at ?? "") - Date.parse(row?.created_at ?? "")).toBe(30 * 60_000);
	});
});

describe("using a link", () => {
	it("sets the password and ends every session; the app, the passkeys, the keys and a recovery link stay", async () => {
		const owner = new Browser();
		expect((await owner.signIn("owner@example.com")).status).toBe(200);
		expect((await createMailbox(owner.cookie, MAILBOX)).status).toBe(201);
		const { id, browser } = await withProvedAddress("eve@example.com", "eve@elsewhere.test");
		await seedMembership(MAILBOX, id, "sender");
		const app = await enableApp(browser);
		const passkey = await registerPasskey(browser);
		const key = await browser.post("/api/v1/keys", {
			name: "program",
			access: "read",
			mailboxes: [MAILBOX],
		});
		expect(key.status).toBe(201);
		const issued = await owner.post(`/api/v1/users/${id}/recovery`);
		expect(issued.status).toBe(201);

		const token = await resetFor("eve@example.com");
		expect((await post("/api/reset/use", { token, password: NEW_PASSWORD })).status).toBe(200);

		// Every session of before is gone.
		browser.forget("session_data");
		expect((await browser.me()).status).toBe(401);
		expect(await count(`select count(*) as "n" from "session" where "userId" = ?1`, id)).toBe(0);
		// The old password is refused; the new one asks for the app's code.
		expect((await new Browser().signInAsIs("eve@example.com")).status).toBe(401);
		const next = new Browser();
		const signedIn = await next.signInAsIs("eve@example.com", NEW_PASSWORD);
		expect(signedIn.status).toBe(200);
		expect(await signedIn.json()).toMatchObject({ twoFactorRedirect: true });
		expect((await next.me()).status).toBe(401);
		expect(
			(await next.post(`${AUTH}/two-factor/verify-totp`, { code: await nextCode(app.uri) })).status,
		).toBe(200);
		expect((await next.me()).status).toBe(200);
		// The passkey and the key are there, and the recovery link that waited still works.
		expect((await passkeySignIn(new Browser(), passkey)).status).toBe(200);
		expect(
			await count(
				`select count(*) as "n" from "api_keys" where "user_id" = ?1 and "revoked_at" is null`,
				id,
			),
		).toBe(1);
		const link = ((await issued.json()) as { link: string }).link.split("/").pop() ?? "";
		expect((await send(`/api/recovery/${link}`)).status).toBe(200);
	});
});

describe("the address", () => {
	it("is set and removed only with fresh proof", async () => {
		const id = await seedUser("fay@example.com", "member");
		const browser = new Browser();
		expect((await browser.signInAsIs("fay@example.com")).status).toBe(200);
		await ageSessions(id, 11);
		browser.forget("session_data");
		const mails = await mailedDuring(async () => {
			const set = await send("/api/v1/me/recovery-address", {
				method: "PUT",
				body: JSON.stringify({ address: "fay@elsewhere.test" }),
				cookie: browser.cookie,
			});
			expect(set.status).toBe(403);
			expect(((await set.json()) as { code: string }).code).toBe("SESSION_NOT_FRESH");
			const removed = await send("/api/v1/me/recovery-address", {
				method: "DELETE",
				cookie: browser.cookie,
			});
			expect(removed.status).toBe(403);
		});
		expect(mails).toHaveLength(0);
		expect(
			await count(`select count(*) as "n" from "recovery_addresses" where "user_id" = ?1`, id),
		).toBe(0);
	});

	it("is refused under one of the instance's domains, by its domain alone", async () => {
		await seedUser("gus@example.com", "member");
		const browser = new Browser();
		expect((await browser.signInAsIs("gus@example.com")).status).toBe(200);
		const answers = new Set<string>();
		const mails = await mailedDuring(async () => {
			// A mailbox that exists and one that does not: the same answer.
			for (const address of [MAILBOX, "nobody-here@example.com", "GUS@Example.com"]) {
				const res = await send("/api/v1/me/recovery-address", {
					method: "PUT",
					body: JSON.stringify({ address }),
					cookie: browser.cookie,
				});
				answers.add(`${res.status} ${await res.text()}`);
			}
		});
		expect([...answers]).toEqual([
			`400 ${JSON.stringify({ error: "A recovery address is outside Podbay", code: "RECOVERY_ADDRESS_INSIDE" })}`,
		]);
		expect(mails).toHaveLength(0);
	});

	it("is proved by the code mailed to it, which five wrong tries end; an unproved address gets no link", async () => {
		await seedUser("hal@example.com", "member");
		const browser = new Browser();
		expect((await browser.signInAsIs("hal@example.com")).status).toBe(200);
		const [mail] = await mailedDuring(async () => {
			const res = await send("/api/v1/me/recovery-address", {
				method: "PUT",
				body: JSON.stringify({ address: "hal@elsewhere.test" }),
				cookie: browser.cookie,
			});
			expect(await res.json()).toMatchObject({
				recovery: { address: "hal@elsewhere.test", proven: false, unreachable: false },
				mailed: true,
			});
		});
		expect(mail?.to).toBe("hal@elsewhere.test");
		expect(mail?.from).toBe(FROM);
		const code = codeIn(mail);
		expect(code).toMatch(/^\d{8}$/);
		const wrong = code === "00000000" ? "11111111" : "00000000";
		for (let i = 0; i < 5; i++) {
			const res = await post(
				"/api/v1/me/recovery-address/proof",
				{ code: wrong },
				{ cookie: browser.cookie },
			);
			expect(res.status).toBe(400);
			expect(((await res.json()) as { code: string }).code).toBe("RECOVERY_CODE_WRONG");
		}
		// The right code after five wrong ones proves nothing: the code has ended.
		expect(
			(await post("/api/v1/me/recovery-address/proof", { code }, { cookie: browser.cookie }))
				.status,
		).toBe(400);
		expect(await mailedDuring(async () => void (await ask("hal@example.com")))).toHaveLength(0);

		// A new code works, and is not accepted after fifteen minutes.
		const [again] = await mailedDuring(async () => {
			await send("/api/v1/me/recovery-address", {
				method: "PUT",
				body: JSON.stringify({ address: "hal@elsewhere.test" }),
				cookie: browser.cookie,
			});
		});
		await testEnv.DB.prepare(`update "recovery_proofs" set "expires_at" = ?1`)
			.bind(new Date(Date.now() - 1000).toISOString())
			.run();
		expect(
			(
				await post(
					"/api/v1/me/recovery-address/proof",
					{ code: codeIn(again) },
					{ cookie: browser.cookie },
				)
			).status,
		).toBe(400);
	});

	it("is mailed at most three codes a day, and a fourth changes nothing", async () => {
		await seedUser("ivy@example.com", "member");
		const browser = new Browser();
		expect((await browser.signInAsIs("ivy@example.com")).status).toBe(200);
		const give = (address: string) =>
			send("/api/v1/me/recovery-address", {
				method: "PUT",
				body: JSON.stringify({ address }),
				cookie: browser.cookie,
			});
		const mails = await mailedDuring(async () => {
			for (let i = 0; i < 3; i++) expect((await give(`ivy${i}@elsewhere.test`)).status).toBe(200);
			const fourth = await give("ivy-last@elsewhere.test");
			expect(fourth.status).toBe(429);
			expect(await fourth.json()).toEqual(LIMITED);
		});
		expect(mails).toHaveLength(3);
		const me = await json<{ recovery: { address: string } }>(
			await send("/api/v1/me", { cookie: browser.cookie }),
		);
		expect(me.recovery.address).toBe("ivy2@elsewhere.test");
	});

	it("says why a code could not be mailed, and gives the place back", async () => {
		await seedUser("jo@example.com", "member");
		const browser = new Browser();
		expect((await browser.signInAsIs("jo@example.com")).status).toBe(200);
		const places = () => count(`select count(*) as "n" from "mail_send_log"`);
		const before = await places();
		fake.next = [{ code: "E_RECIPIENT_PLAN_RESTRICTED" }];
		const res = await send("/api/v1/me/recovery-address", {
			method: "PUT",
			body: JSON.stringify({ address: "jo@elsewhere.test" }),
			cookie: browser.cookie,
		});
		expect(await res.json()).toMatchObject({
			mailed: false,
			reason: "E_RECIPIENT_PLAN_RESTRICTED",
		});
		expect(await places()).toBe(before);
	});

	it("is the person's alone: no route of people carries it, and nobody reaches another's", async () => {
		const owner = new Browser();
		expect((await owner.signIn("owner@example.com")).status).toBe(200);
		for (const path of ["/api/v1/users", "/api/v1/registry/mailboxes", "/api/v1/audit"]) {
			const text = await (await send(path, { cookie: owner.cookie })).text();
			expect(text, path).not.toContain("elsewhere.test");
		}
		// The owner's own answer names no one else's address, and a body naming another person
		// sets the owner's own.
		const me = await json<{ recovery: { address: string | null } }>(
			await send("/api/v1/me", { cookie: owner.cookie }),
		);
		expect(me.recovery.address).toBeNull();
		const ada = await testEnv.DB.prepare(
			`select "id" from "user" where "email" = 'ada@example.com'`,
		).first<{
			id: string;
		}>();
		await send("/api/v1/me/recovery-address", {
			method: "PUT",
			body: JSON.stringify({ address: "owner@elsewhere.test", userId: ada?.id }),
			cookie: owner.cookie,
		});
		expect(
			await count(
				`select count(*) as "n" from "recovery_addresses" where "user_id" = ?1 and "address" = 'ada.private@elsewhere.test'`,
				ada?.id,
			),
		).toBe(1);
	});
});

describe("what is kept", () => {
	it("holds no code, no token and no address in the audit log; only digests", async () => {
		await withProvedAddress("kim@example.com", "kim@elsewhere.test");
		const mails = await mailedDuring(async () => void (await ask("kim@example.com")));
		const token = tokenIn(mails[0]);
		expect(token).not.toBe("");
		const kept = await everything();
		expect(kept).not.toContain(token);
		for (const mail of fake.calls) {
			const code = codeIn(mail);
			if (code !== "" && !mail.text?.includes("/reset#")) expect(kept).not.toContain(code);
		}
		const audit = await testEnv.DB.prepare(
			`select "target", "detail" from "audit" where "action" like 'recovery_address.%' or "action" like 'reset.%'`,
		).all<{ target: string; detail: string | null }>();
		expect(audit.results.length).toBeGreaterThan(0);
		expect(JSON.stringify(audit.results)).not.toContain("@");
	});
});

describe("Better Auth's own reset", () => {
	it("is refused, and writes nothing", async () => {
		const before = await count(`select count(*) as "n" from "verification"`);
		for (const [method, path, body] of [
			["POST", "/request-password-reset", { email: "ada@example.com" }],
			["POST", "/reset-password", { newPassword: NEW_PASSWORD, token: "x" }],
			["GET", "/reset-password/x", undefined],
		] as const) {
			const res = await send(`${AUTH}${path}`, {
				method,
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			});
			expect(res.status, path).toBe(404);
		}
		expect(await count(`select count(*) as "n" from "verification"`)).toBe(before);
	});
});
