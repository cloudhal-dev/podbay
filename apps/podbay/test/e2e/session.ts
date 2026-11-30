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
import { createHash, createHmac } from "node:crypto";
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

/** The `name=value` pairs a response sets, joined over the ones a client held before. */
function cookiesAfter(before: string, answer: Response): string {
	const jar = new Map<string, string>();
	for (const pair of before.split("; ").filter(Boolean)) {
		const at = pair.indexOf("=");
		jar.set(pair.slice(0, at), pair.slice(at + 1));
	}
	for (const line of answer.headers.getSetCookie()) {
		const pair = line.split(";")[0] ?? "";
		const at = pair.indexOf("=");
		const value = pair.slice(at + 1);
		if (value === "" || /max-age=0/i.test(line)) jar.delete(pair.slice(0, at));
		else jar.set(pair.slice(0, at), value);
	}
	return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

/**
 * Signs in with a password and gives the session's cookie. An owner must have the authenticator
 * app (ADR-0041): when the password step asks for its code, `code` gives one.
 */
export async function signInFor(
	base: string,
	email: string,
	password: string,
	code?: () => Promise<string>,
): Promise<string> {
	const answer = await fetch(`${base}/api/auth/sign-in/email`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: base },
		body: JSON.stringify({ email, password }),
	});
	if (answer.status !== 200) throw new Error(`e2e: signing in answered ${answer.status}`);
	const cookie = cookiesAfter("", answer);
	const asked = ((await answer.json().catch(() => ({}))) as { twoFactorRedirect?: boolean })
		.twoFactorRedirect;
	if (asked !== true) return cookie;
	if (code === undefined) throw new Error("e2e: signing in asked for a code, and none was given");
	const second = await fetch(`${base}/api/auth/two-factor/verify-totp`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: base, cookie },
		body: JSON.stringify({ code: await code() }),
	});
	if (second.status !== 200) throw new Error(`e2e: the code answered ${second.status}`);
	return cookiesAfter(cookie, second);
}

/** The code an authenticator app shows for a base32 secret at a time (RFC 6238, SHA-1, 30 s). */
export function totp(secret: string, at = Date.now()): string {
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
	let bits = "";
	for (const char of secret.toUpperCase())
		bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
	const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
	const counter = Buffer.alloc(8);
	counter.writeUInt32BE(Math.floor(at / 30_000), 4);
	const mac = createHmac("sha1", key).update(counter).digest();
	const offset = (mac[19] ?? 0) & 0x0f;
	return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

/** How long the server keeps a code as used (`USED_CODE_SECONDS`), with room to spare. */
const CODE_KEPT_MS = 3 * 60_000;

/**
 * A code of the run's owner's app that no worker of the run used yet (ADR-0041 makes the owner
 * have the app; a code is used once, issue #12). The server takes the code of this half-minute
 * and of the next, so there are two a half-minute; the ones given are written in `ledger`, under
 * a lock as the shared session is, and when both were given the call waits for the next step.
 */
export async function nextAppCode(
	secret: string,
	ledger: string,
	clock: () => number = Date.now,
): Promise<string> {
	const lock = `${ledger}.lock`;
	for (let tries = 0; tries < 1200; tries++) {
		let held: number;
		try {
			held = openSync(lock, "wx");
		} catch {
			await new Promise((done) => setTimeout(done, 50));
			continue;
		}
		try {
			const now = clock();
			const given = (() => {
				try {
					return JSON.parse(readFileSync(ledger, "utf8")) as Record<string, number>;
				} catch {
					return {} as Record<string, number>;
				}
			})();
			for (const [code, at] of Object.entries(given)) {
				if (now - at > CODE_KEPT_MS) delete given[code];
			}
			const left = 30_000 - (now % 30_000);
			// The code of this step only while it has a few seconds left to be sent in.
			const steps = left > 5_000 ? [now, now + 30_000] : [now + 30_000];
			const free = steps.map((at) => totp(secret, at)).find((code) => given[code] === undefined);
			if (free !== undefined) {
				given[free] = now;
				writeFileSync(ledger, JSON.stringify(given), { mode: 0o600 });
				return free;
			}
		} finally {
			closeSync(held);
			rmSync(lock, { force: true });
		}
		await new Promise((done) => setTimeout(done, 1_000));
	}
	throw new Error("e2e: no unused code of the app came within the time");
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
	account: { email: string; password: string; code?: () => Promise<string> },
	now = Date.now(),
	renewal: Renewal = {},
): Promise<SharedSession> {
	const signIn =
		renewal.signIn ??
		((at: string, email: string, password: string) => signInFor(at, email, password, account.code));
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
