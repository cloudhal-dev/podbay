// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Helpers of the Workers-runtime tests of ADR-0042: the Worker's environment with a send binding
 * of the tests and `NOTICE_FROM`, a request that waits for what its answer left to
 * `ctx.waitUntil`, and a person with a proved recovery address. Nothing reaches a sending service.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { expect } from "vitest";
import worker from "../../apps/podbay/workers/app.ts";
import { Browser, byId, ORIGIN, seedUser, testEnv } from "./helpers.ts";
import { FakeSender, type Handed } from "./sending-helpers.ts";

export const FROM = "notices@example.com";
export const MAILBOX = "team@example.com";
export const NEW_PASSWORD = "a password chosen by a mailed link";
export const fake = new FakeSender();
/** The Worker's environment with the send binding of the tests and the instance's address. */
export const notices = Object.create(env, {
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
export async function aDayLater(): Promise<void> {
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
export async function send(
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
		new Request(`${ORIGIN}${await byId(path)}`, { ...init, headers }),
		notices,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}

export const post = (path: string, body: unknown, more: { cookie?: string; from?: string } = {}) =>
	send(path, { method: "POST", body: JSON.stringify(body), ...more });

/** The status of checking a link. */
export const checkStatus = async (token: string) =>
	(await post("/api/reset/check", { token })).status;

/** Gives a signed-in person a recovery address, with the environment that offers one. */
export const giveAddress = (browser: Browser, address: string) =>
	send("/api/v1/me/recovery-address", {
		method: "PUT",
		body: JSON.stringify({ address }),
		cookie: browser.cookie,
	});

export const ask = (email: string, from?: string) =>
	post("/api/reset/request", { email }, { from });

export const count = async (sql: string, ...values: unknown[]) =>
	(
		await testEnv.DB.prepare(sql)
			.bind(...values)
			.first<{ n: number }>()
	)?.n ?? 0;

/** Every row of every table of the accounts database, as text. */
export async function everything(): Promise<string> {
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
export async function mailedDuring(run: () => Promise<void>): Promise<Handed[]> {
	const before = fake.calls.length;
	await run();
	return fake.calls.slice(before);
}

export const codeIn = (mail: Handed | undefined) => /\b(\d{8})\b/.exec(mail?.text ?? "")?.[1] ?? "";
export const tokenIn = (mail: Handed | undefined) =>
	new RegExp(`${ORIGIN}/reset#([A-Za-z0-9_-]+)`).exec(mail?.text ?? "")?.[1] ?? "";

/** A person signed in a moment ago, with a proved recovery address. */
export async function withProvedAddress(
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
export async function resetFor(email: string): Promise<string> {
	const mails = await mailedDuring(async () => {
		expect((await ask(email)).status).toBe(202);
	});
	return tokenIn(mails[0]);
}
