// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the browser tests' shared session stays fresh through any one test, however long the
 * run is (#43). It is made again once older than `RENEW_AFTER_SECONDS`, so a test starts with a
 * session at most that old and must end before the session is `FRESH_SECONDS` old, with a minute
 * to spare. A test that may run longer, or a fresh window made shorter, fails here first.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	clientAddress,
	freshShared,
	LIMITED_WAIT_MS,
	LONGEST_RENEWAL_MS,
	LONGEST_TEST_SECONDS,
	RENEW_AFTER_SECONDS,
	readShared,
	writeShared,
} from "../../apps/podbay/test/e2e/session.ts";
import { FRESH_SECONDS } from "../../packages/auth/fresh.ts";

const e2e = new URL("../../apps/podbay/test/e2e/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, e2e), "utf8");

/** Seconds of a timeout written as a number of milliseconds, such as `120_000`. */
const seconds = (literal: string) => Number(literal.replaceAll("_", "")) / 1000;

/** Timeouts that are not a number, each with the longest it can be, read by a person. */
const COMPUTED: Record<string, number> = {
	// live.spec.ts: IDLE_SECONDS is 65 unless PODBAY_E2E_IDLE_SECONDS sets it.
	"(IDLE_SECONDS + 60) * 1000": 125,
};

describe("the browser tests' shared session", () => {
	it("is made again early enough to stay fresh through the longest test", () => {
		expect(RENEW_AFTER_SECONDS + LONGEST_TEST_SECONDS + 60).toBeLessThanOrEqual(FRESH_SECONDS);
	});

	it("holds every test's timeout to the longest one", () => {
		const config = /\btimeout: ([\d_]+),/.exec(read("playwright.config.ts"));
		expect(config, "the config's timeout per test").not.toBeNull();
		expect(seconds(config?.[1] ?? "0")).toBeLessThanOrEqual(LONGEST_TEST_SECONDS);

		const computed: string[] = [];
		for (const file of readdirSync(e2e).filter((name) => name.endsWith(".spec.ts"))) {
			for (const [, value] of read(file).matchAll(/test\.setTimeout\(([^;]+)\);/g)) {
				const timeout = (value ?? "").trim();
				if (/^[\d_]+$/.test(timeout)) {
					expect(seconds(timeout), `${file}: test.setTimeout(${timeout})`).toBeLessThanOrEqual(
						LONGEST_TEST_SECONDS,
					);
				} else {
					computed.push(timeout);
					expect(
						COMPUTED[timeout],
						`${file}: test.setTimeout(${timeout}) is not known`,
					).toBeDefined();
					expect(COMPUTED[timeout]).toBeLessThanOrEqual(LONGEST_TEST_SECONDS);
				}
			}
		}
		expect(computed.sort()).toEqual(Object.keys(COMPUTED).sort());
	});
});

describe("renewing the shared session", () => {
	const account = { email: "owner@example.com", password: "not a real one" };
	const stale = { cookie: "old", at: 0 };
	const later = (RENEW_AFTER_SECONDS + 1) * 1000;

	it("signs in once when every worker finds it old at the same moment", async () => {
		const dir = mkdtempSync(join(tmpdir(), "podbay-e2e-session-"));
		try {
			const path = join(dir, "session.json");
			writeShared(path, stale);
			let signIns = 0;
			const renewal = {
				clock: () => later,
				wait: () => new Promise<void>((done) => setTimeout(done, 1)),
				signIn: async () => {
					signIns += 1;
					await new Promise((done) => setTimeout(done, 20));
					return `new-${signIns}`;
				},
			};
			const sessions = await Promise.all(
				Array.from({ length: 5 }, () =>
					freshShared(path, "http://localhost", account, later, renewal),
				),
			);
			expect(signIns).toBe(1);
			expect(new Set(sessions.map((one) => one.cookie))).toEqual(new Set(["new-1"]));
			expect(readShared(path).cookie).toBe("new-1");
			// The lock is let go: the next renewal can take it.
			expect(existsSync(`${path}.lock`)).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("waits out the sign-in limit and tries again, instead of failing the test", async () => {
		const dir = mkdtempSync(join(tmpdir(), "podbay-e2e-session-"));
		try {
			const path = join(dir, "session.json");
			writeShared(path, stale);
			let tries = 0;
			const waited: number[] = [];
			const session = await freshShared(path, "http://localhost", account, later, {
				clock: () => later,
				wait: async (ms) => {
					waited.push(ms);
				},
				signIn: async () => {
					tries += 1;
					if (tries < 3) throw new Error("e2e: signing in answered 429");
					return "after-the-limit";
				},
			});
			expect(session.cookie).toBe("after-the-limit");
			expect(waited.filter((ms) => ms === LIMITED_WAIT_MS)).toHaveLength(2);
			// The test that renews gets the wait on top of the config's timeout, and stays inside
			// the longest test, so the session is still fresh when it ends.
			const config = /\btimeout: ([\d_]+),/.exec(read("playwright.config.ts"));
			expect(seconds(config?.[1] ?? "0") + LONGEST_RENEWAL_MS / 1000).toBeLessThanOrEqual(
				LONGEST_TEST_SECONDS,
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("does not sign in while the session is young enough", async () => {
		const dir = mkdtempSync(join(tmpdir(), "podbay-e2e-session-"));
		try {
			const path = join(dir, "session.json");
			writeShared(path, { cookie: "young", at: later });
			let signIns = 0;
			const session = await freshShared(path, "http://localhost", account, later + 1000, {
				signIn: async () => {
					signIns += 1;
					return "never";
				},
			});
			expect([session.cookie, signIns]).toEqual(["young", 0]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("the browser tests' client addresses", () => {
	it("give every test an address of its own, and the same one each time it runs", () => {
		const ids = Array.from({ length: 200 }, (_, n) => `test-${n}`);
		const addresses = ids.map((id) => clientAddress(id, 0, 0));
		expect(new Set(addresses).size).toBe(ids.length);
		expect(clientAddress("test-7", 0, 0)).toBe(addresses[7]);
		// A retry is another client: a run that ran out the limits does not inherit them.
		expect(clientAddress("test-7", 1, 0)).not.toBe(addresses[7]);
	});

	it("are addresses of a private network, never one of a host that exists", () => {
		for (let n = 0; n < 500; n++) {
			const address = clientAddress(`test-${n}`, n % 3, n % 2);
			expect(address).toMatch(/^10\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
			for (const part of address.split(".").slice(1).map(Number)) {
				expect(part).toBeGreaterThanOrEqual(1);
				expect(part).toBeLessThanOrEqual(254);
			}
		}
	});
});
