// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The run's shared session (#43). The tests share one sign-in instead of signing in each time,
 * which the sign-in rate limit would refuse. A session is fresh for `FRESH_SECONDS` after it was
 * made, and a route that needs fresh proof refuses a stale one; so the shared session is made
 * again once it is older than `RENEW_AFTER_SECONDS`, and no test depends on how long the run is.
 * `test/unit/e2e-session.test.ts` holds that a test started with the oldest session still ends
 * inside the fresh window.
 */
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";

/** A shared session is made again once it is this old. */
export const RENEW_AFTER_SECONDS = 300;
/** A renewal refused by the sign-in limit tries again this often, and this many times. */
export const LIMITED_WAIT_MS = 10_000;
export const LIMITED_TRIES = 9;
/** The longest a browser test may run (`test.setTimeout`), held by the unit test. */
export const LONGEST_TEST_SECONDS = 180;

export interface SharedSession {
	cookie: string;
	/** When it was made, in milliseconds. */
	at: number;
}

/** Signs in with a password and gives the session's cookie. */
export async function signInFor(base: string, email: string, password: string): Promise<string> {
	const answer = await fetch(`${base}/api/auth/sign-in/email`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: base },
		body: JSON.stringify({ email, password }),
	});
	if (answer.status !== 200) throw new Error(`e2e: signing in answered ${answer.status}`);
	return answer.headers
		.getSetCookie()
		.map((line) => line.split(";")[0])
		.join("; ");
}

export const readShared = (path: string): SharedSession =>
	JSON.parse(readFileSync(path, "utf8")) as SharedSession;

export const writeShared = (path: string, shared: SharedSession): void =>
	writeFileSync(path, JSON.stringify(shared), { mode: 0o600 });

/** Whether the shared session must be made again before it is used. */
export const isStale = (path: string, now = Date.now()): boolean =>
	now - readShared(path).at > RENEW_AFTER_SECONDS * 1000;

/** The longest a renewal can wait out the sign-in limit, in milliseconds. */
export const LONGEST_RENEWAL_MS = (LIMITED_TRIES - 1) * LIMITED_WAIT_MS + 10_000;

/** How the renewal signs in, and waits: the real ones, or stand-ins in the unit test. */
export interface Renewal {
	signIn?: (base: string, email: string, password: string) => Promise<string>;
	wait?: (ms: number) => Promise<void>;
	clock?: () => number;
}

/**
 * The shared session, made again first when it is too old to stay fresh through a test.
 *
 * Several workers find it old at the same moment. Only one of them signs in: it holds a lock file
 * (`<path>.lock`, made with `wx`, which only one can make), and the others wait for the file to
 * hold a session made since. Every worker signing in at once went over the sign-in limit of ten a
 * minute when the suite grew (CI run 46239372879: three tests answered 429).
 */
export async function freshShared(
	path: string,
	base: string,
	account: { email: string; password: string },
	now = Date.now(),
	renewal: Renewal = {},
): Promise<SharedSession> {
	const signIn = renewal.signIn ?? signInFor;
	const wait = renewal.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
	const clock = renewal.clock ?? Date.now;
	const young = (shared: SharedSession, at: number) => at - shared.at <= RENEW_AFTER_SECONDS * 1000;
	/**
	 * Signs in, and waits out the limit when the minute's sign-ins are spent: other tests sign in
	 * through the page, and the renewal must not be the one that fails (CI run 46244504626). Ten
	 * seconds apart, nine tries: a minute and a half, inside the longest test.
	 */
	const signInPatiently = async (): Promise<string> => {
		for (let attempt = 1; ; attempt++) {
			try {
				return await signIn(base, account.email, account.password);
			} catch (error) {
				if (attempt >= LIMITED_TRIES || !/\b429\b/.test(String(error))) throw error;
				await wait(LIMITED_WAIT_MS);
			}
		}
	};

	const shared = readShared(path);
	if (young(shared, now)) return shared;
	const lock = `${path}.lock`;
	// Up to a minute: a sign-in takes well under a second.
	for (let tries = 0; tries < 600; tries++) {
		let held: number;
		try {
			held = openSync(lock, "wx");
		} catch {
			await wait(100);
			const theirs = readShared(path);
			if (young(theirs, clock())) return theirs;
			continue;
		}
		try {
			// Another worker may have renewed it between our look and our lock.
			const now2 = clock();
			const again = readShared(path);
			if (young(again, now2)) return again;
			const renewed = { cookie: await signInPatiently(), at: now2 };
			writeShared(path, renewed);
			return renewed;
		} finally {
			closeSync(held);
			rmSync(lock, { force: true });
		}
	}
	throw new Error("e2e: the shared session was not renewed within a minute");
}

/**
 * The client address of one test, as Cloudflare would give it in `cf-connecting-ip`. The sign-in
 * limits count by address (ten sign-ins a minute, five accounts made), and the whole run signing
 * in from one address ran them out (CI run 46260201575): every test is a client of its own, as at
 * tier 3. Made from the test's id, so a test keeps its address and two tests do not share one.
 */
export function clientAddress(testId: string, retry: number, repeat: number): string {
	const digest = createHash("sha256").update(`${testId}:${retry}:${repeat}`).digest();
	const part = (index: number) => 1 + ((digest[index] ?? 0) % 254);
	return `10.${part(0)}.${part(1)}.${part(2)}`;
}
