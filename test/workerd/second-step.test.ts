/**
 * Tier 3: the second step, passkeys and fresh proof (rule S10).
 *
 * - an authenticator app is enabled with the password and a first code, and from then on every
 *   password sign-in needs a code or a recovery code; there are no trusted devices and no codes
 *   by mail;
 * - a passkey is a complete sign-in, bound to this site, and must verify the person;
 * - sensitive changes need a session that signed in a few minutes ago, and signing in again
 *   replaces the session.
 *
 * The passkey and the authenticator app are software doubles (test/helpers/authenticator.ts);
 * the server's verification is the real one.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { authFor } from "../../packages/auth/instance.ts";
import { authOptions } from "../../packages/auth/options.ts";
import { CLAIM_FAILED_EVENT, USED_CODE_SECONDS } from "../../packages/auth/used-codes.ts";
import { createPasskey, type SoftwarePasskey, totpCode } from "../helpers/authenticator.ts";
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
	PASSWORD,
	passkeySignIn,
	registerPasskey,
	seedMembership,
	seedUser,
	settingsRev,
	setupOwner,
	testEnv,
} from "./helpers.ts";

const MAILBOX = "team@example.com";
const ids: Record<string, string> = {};

async function signedIn(email: string): Promise<Browser> {
	const browser = new Browser();
	expect((await browser.signIn(email)).status).toBe(200);
	return browser;
}

async function sessionsOf(userId: string): Promise<number> {
	const row = await testEnv.DB.prepare(`select count(*) as "n" from "session" where "userId" = ?1`)
		.bind(userId)
		.first<{ n: number }>();
	return row?.n ?? 0;
}

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	const owner = await signedIn("owner@example.com");
	ids.owner = (await owner.me()).id ?? "";
	expect((await createMailbox(owner.cookie, MAILBOX)).status).toBe(201);
	for (const who of [
		"app",
		"codes",
		"limited",
		"key",
		"both",
		"stale",
		"outsider",
		"cached",
		"replay",
		"race",
		"logged",
		"window",
		"swept",
	]) {
		ids[who] = await seedUser(`${who}@example.com`, "member");
	}
	await seedMembership(MAILBOX, ids.stale ?? "", "owner");
	await seedMembership(MAILBOX, ids.cached ?? "", "owner");
});

describe("the authenticator app", () => {
	let uri: string;
	let codes: string[];

	it("is enabled with the password and a first code, and stores nothing readable", async () => {
		const browser = await signedIn("app@example.com");
		const wrong = await browser.post(`${AUTH}/two-factor/enable`, { password: "not the password" });
		expect(wrong.status).toBeGreaterThanOrEqual(400);

		({ uri, codes } = await enableApp(browser));
		expect(codes.length).toBeGreaterThanOrEqual(8);
		// Enabling replaced the session; the browser is still signed in.
		expect((await browser.me()).status).toBe(200);

		const stored = await testEnv.DB.prepare(`select * from "twoFactor" where "userId" = ?1`)
			.bind(ids.app)
			.first<Record<string, unknown>>();
		const text = JSON.stringify(stored);
		expect(text).not.toContain(new URL(uri).searchParams.get("secret"));
		for (const code of codes) expect(text).not.toContain(code);
	});

	it("is not in force before the first code confirms it", async () => {
		const browser = await signedIn("limited@example.com");
		expect((await browser.post(`${AUTH}/two-factor/enable`, { password: PASSWORD })).status).toBe(
			200,
		);
		const again = new Browser();
		const signIn = await json<{ twoFactorRedirect?: boolean }>(
			await again.signIn("limited@example.com"),
		);
		expect(signIn.twoFactorRedirect).toBeUndefined();
		expect((await again.me()).status).toBe(200);
	});

	it("then stands between the password and a session", async () => {
		const browser = new Browser();
		const first = await browser.signIn("app@example.com");
		expect(first.status).toBe(200);
		expect((await json<{ twoFactorRedirect: boolean }>(first)).twoFactorRedirect).toBe(true);
		expect((await browser.me()).status).toBe(401);

		const wrong = await browser.post(`${AUTH}/two-factor/verify-totp`, { code: "000000" });
		expect(wrong.status).toBe(401);
		expect((await browser.me()).status).toBe(401);

		const right = await browser.post(`${AUTH}/two-factor/verify-totp`, {
			code: await nextCode(uri),
		});
		expect(right.status).toBe(200);
		expect((await browser.me()).email).toBe("app@example.com");
	});

	it("cannot be answered without the password step", async () => {
		const browser = new Browser();
		const res = await browser.post(`${AUTH}/two-factor/verify-totp`, { code: await totpCode(uri) });
		expect(res.status).toBe(401);
		expect((await browser.me()).status).toBe(401);
	});

	it("accepts a recovery code once", async () => {
		const browser = new Browser();
		await browser.signIn("app@example.com");
		const used = await browser.post(`${AUTH}/two-factor/verify-backup-code`, { code: codes[0] });
		expect(used.status).toBe(200);
		expect((await browser.me()).status).toBe(200);

		const second = new Browser();
		await second.signIn("app@example.com");
		const reused = await second.post(`${AUTH}/two-factor/verify-backup-code`, { code: codes[0] });
		expect(reused.status).toBe(401);
		expect((await second.me()).status).toBe(401);
	});

	it("has no trusted devices: every sign-in passes the second step", async () => {
		const browser = new Browser();
		await browser.signIn("app@example.com");
		const asked = await browser.post(`${AUTH}/two-factor/verify-totp`, {
			code: await totpCode(uri),
			trustDevice: true,
		});
		expect(asked.status).toBe(400);
		expect((await browser.me()).status).toBe(401);

		expect(
			(await browser.post(`${AUTH}/two-factor/verify-totp`, { code: await nextCode(uri) })).status,
		).toBe(200);
		expect([...browser.jar.keys()].filter((name) => name.includes("trust"))).toEqual([]);

		// The same browser, with every cookie it has, is asked again.
		const again = await browser.signIn("app@example.com");
		expect((await json<{ twoFactorRedirect: boolean }>(again)).twoFactorRedirect).toBe(true);
	});

	it("does not offer codes by mail or text message", async () => {
		const browser = await signedIn("codes@example.com");
		const byMail = await browser.post(`${AUTH}/two-factor/enable`, {
			password: PASSWORD,
			method: "otp",
		});
		expect(byMail.status).toBe(400);
		expect((await browser.post(`${AUTH}/two-factor/send-otp`)).status).toBe(404);
		expect((await browser.post(`${AUTH}/two-factor/verify-otp`, { code: "123456" })).status).toBe(
			404,
		);
		const row = await testEnv.DB.prepare(
			`select "twoFactorEnabled" as "on" from "user" where "id" = ?1`,
		)
			.bind(ids.codes)
			.first<{ on: number | null }>();
		expect(row?.on ?? 0).toBe(0);
	});

	it("limits guesses from one address", async () => {
		const browser = new Browser();
		await browser.signIn("app@example.com");
		const statuses: number[] = [];
		for (let i = 0; i < 5; i++) {
			statuses.push(
				(await browser.post(`${AUTH}/two-factor/verify-totp`, { code: `11111${i}` })).status,
			);
		}
		expect(statuses).toContain(429);
		expect(statuses).not.toContain(200);
	});
});

describe("an authenticator code", () => {
	const verify = (browser: Browser, code: string) =>
		browser.post(`${AUTH}/two-factor/verify-totp`, { code });
	async function passwordStep(email: string): Promise<Browser> {
		const browser = new Browser();
		const first = await browser.signIn(email);
		expect((await json<{ twoFactorRedirect: boolean }>(first)).twoFactorRedirect).toBe(true);
		return browser;
	}
	let uri: string;
	let turnedOn: string;
	let wrong: { status: number; body: unknown };

	beforeAll(async () => {
		const browser = await signedIn("replay@example.com");
		({ uri, confirmedWith: turnedOn } = await enableApp(browser));
		const asked = await passwordStep("replay@example.com");
		const res = await verify(asked, "000000");
		wrong = { status: res.status, body: await res.json() };
		expect(wrong.status).toBe(401);
	});

	it("that turned the app on does not sign in", async () => {
		// Still a code the server would accept by its time, so only its use can refuse it.
		const accepted = await Promise.all(
			[-30_000, 0, 30_000].map((offset) => totpCode(uri, Date.now() + offset)),
		);
		expect(accepted).toContain(turnedOn);
		const browser = await passwordStep("replay@example.com");
		const res = await verify(browser, turnedOn);
		expect({ status: res.status, body: await res.json() }).toEqual(wrong);
		expect((await browser.me()).status).toBe(401);
	});

	it("that signed in once does not sign in again, and the next code does", async () => {
		const code = await nextCode(uri);
		const first = await passwordStep("replay@example.com");
		expect((await verify(first, code)).status).toBe(200);
		expect((await first.me()).email).toBe("replay@example.com");

		const second = await passwordStep("replay@example.com");
		const res = await verify(second, code);
		// Answered as a wrong code is: whoever replays it learns nothing more.
		expect({ status: res.status, body: await res.json() }).toEqual(wrong);
		expect((await second.me()).status).toBe(401);

		expect((await verify(second, await nextCode(uri))).status).toBe(200);
		expect((await second.me()).email).toBe("replay@example.com");
	});

	it("lets in one of two sign-ins that give it at the same moment", async () => {
		const browser = await signedIn("race@example.com");
		const { uri: theirs } = await enableApp(browser);
		const code = await nextCode(theirs);
		const before = await sessionsOf(ids.race ?? "");
		const one = await passwordStep("race@example.com");
		const other = await passwordStep("race@example.com");
		const answers = await Promise.all([verify(one, code), verify(other, code)]);
		expect(answers.map((res) => res.status).sort()).toEqual([200, 401]);
		expect(await sessionsOf(ids.race ?? "")).toBe(before + 1);
	});

	it("is kept used without the code itself", async () => {
		const rows = await testEnv.DB.prepare(
			`select "id", "identifier", "value" from "verification" where "identifier" like 'podbay-used-code-%'`,
		).all<Record<string, string>>();
		expect(rows.results.length).toBeGreaterThan(0);
		const text = JSON.stringify(rows.results);
		expect(text).not.toContain(turnedOn);
		expect(text).not.toContain("000000");
	});
});

/** The claims of used codes stored for a person, with when each runs out. */
async function claimsOf(userId: string): Promise<{ id: string; expiresAt: string }[]> {
	const rows = await testEnv.DB.prepare(
		`select "id", "expiresAt" from "verification"
		 where "identifier" like 'podbay-used-code-%' and "value" = ?1 order by "id"`,
	)
		.bind(userId)
		.all<{ id: string; expiresAt: string }>();
	return rows.results;
}

/** Every line written to the console while `run` runs. */
async function linesDuring(run: () => Promise<void>): Promise<string[]> {
	const lines: string[] = [];
	const keep = (line: unknown) => {
		lines.push(String(line));
	};
	const spies = [
		vi.spyOn(console, "log").mockImplementation(keep),
		vi.spyOn(console, "warn").mockImplementation(keep),
		vi.spyOn(console, "error").mockImplementation(keep),
	];
	try {
		await run();
	} finally {
		for (const spy of spies) spy.mockRestore();
	}
	return lines;
}

describe("a claim of a used code", () => {
	const verify = (browser: Browser, code: string) =>
		browser.post(`${AUTH}/two-factor/verify-totp`, { code });
	async function passwordStep(email: string): Promise<Browser> {
		const browser = new Browser();
		const first = await browser.signIn(email);
		expect((await json<{ twoFactorRedirect: boolean }>(first)).twoFactorRedirect).toBe(true);
		return browser;
	}
	/** Another browser with the same cookies, and so the same session, from its own address. */
	function sameSession(browser: Browser): Browser {
		const other = new Browser();
		for (const [name, value] of browser.jar) other.jar.set(name, value);
		return other;
	}

	let loggedUri: string;
	let wrongAnswer: { status: number; body: unknown };

	beforeAll(async () => {
		({ uri: loggedUri } = await enableApp(await signedIn("logged@example.com")));
		const wrong = await verify(await passwordStep("logged@example.com"), "000000");
		wrongAnswer = { status: wrong.status, body: await wrong.json() };
		expect(wrongAnswer.status).toBe(401);
	});

	it("that cannot be written refuses the code as a wrong one, and is logged once without the code or the key", async () => {
		const before = await claimsOf(ids.logged ?? "");
		// The database refuses this one write, and quotes what it was given while refusing.
		await testEnv.DB.prepare(
			`create trigger "refuse_claims" before insert on "verification"
			 when new."identifier" like 'podbay-used-code-%'
			 begin select raise(abort, 'refused ' || new."id" || ' for ' || new."value"); end`,
		).run();
		const code = await nextCode(loggedUri);
		const asked = await passwordStep("logged@example.com");
		let answer: { status: number; body: unknown } = { status: 0, body: null };
		let lines: string[] = [];
		try {
			lines = await linesDuring(async () => {
				const res = await verify(asked, code);
				answer = { status: res.status, body: await res.json() };
			});
		} finally {
			await testEnv.DB.prepare(`drop trigger "refuse_claims"`).run();
		}
		expect(answer).toEqual(wrongAnswer);
		expect((await asked.me()).status).toBe(401);
		expect(await claimsOf(ids.logged ?? "")).toEqual(before);

		const failed = lines.filter((line) => line.includes(`"event":"${CLAIM_FAILED_EVENT}"`));
		expect(failed).toHaveLength(1);
		const line = failed[0] ?? "";
		// The operator is told what the database said, and nothing that could be used.
		expect(line).toContain("refused");
		expect(line).not.toContain(code);
		expect(line).not.toContain("podbay-used-code-");
		expect(line).not.toMatch(/[0-9a-f]{16,}/i);
		expect(line).not.toContain("logged@example.com");

		// The write works again: the code was never claimed, so it signs in now.
		const again = await passwordStep("logged@example.com");
		expect((await verify(again, code)).status).toBe(200);
		expect((await again.me()).email).toBe("logged@example.com");
	});

	it("that is refused because the code was used is not logged", async () => {
		const code = await nextCode(loggedUri);
		expect((await verify(await passwordStep("logged@example.com"), code)).status).toBe(200);
		const replayed = await passwordStep("logged@example.com");
		const lines = await linesDuring(async () => {
			const res = await verify(replayed, code);
			expect({ status: res.status, body: await res.json() }).toEqual(wrongAnswer);
		});
		expect(lines.filter((line) => line.includes(CLAIM_FAILED_EVENT))).toEqual([]);
	});

	it("lasts as long as Better Auth accepts the code, by the period and window it is configured with", async () => {
		const browser = await signedIn("window@example.com");
		const enabled = await browser.post(`${AUTH}/two-factor/enable`, { password: PASSWORD });
		expect(enabled.status).toBe(200);
		const { totpURI: uri } = await json<{ totpURI: string }>(enabled);
		// The period: what the options set, else Better Auth's own, which the link to the app says.
		const plugin = authOptions({
			database: testEnv.DB,
			baseURL: ORIGIN,
			secret: "x".repeat(32),
		}).plugins?.find((p) => p.id === "two-factor") as
			| { options?: { totpOptions?: { period?: number } } }
			| undefined;
		const period = Number(new URL(uri).searchParams.get("period"));
		expect(period).toBeGreaterThan(0);
		expect(plugin?.options?.totpOptions?.period ?? period).toBe(period);

		// The window: Better Auth 1.7.25 has no option for it, so it is measured, as the steps
		// before and after the present one the endpoint still takes. A probe counts only when the
		// step did not change while it was asked. Each comes from an address of its own, so the
		// endpoint's limit of three tries in ten seconds is not met; the cookies it is given back
		// are kept, since the first code accepted turns the app on and replaces the session.
		async function accepted(steps: number): Promise<boolean> {
			for (;;) {
				const step = Math.floor(Date.now() / (period * 1000));
				const code = await totpCode(uri, Date.now() + steps * period * 1000);
				const probe = sameSession(browser);
				const status = (await verify(probe, code)).status;
				browser.jar.clear();
				for (const [name, value] of probe.jar) browser.jar.set(name, value);
				if (Math.floor(Date.now() / (period * 1000)) === step) return status === 200;
			}
		}
		let span = 0;
		while (span < 10 && (await accepted(span + 1)) && (await accepted(-(span + 1)))) span += 1;
		expect(span).toBeGreaterThan(0);

		// A code is taken from the start of the earliest step that accepts it to the end of the
		// latest; its claim must last at least that long.
		expect((2 * span + 1) * period).toBeLessThanOrEqual(USED_CODE_SECONDS);
	});

	it("that ran out is removed by Better Auth's own clean-up when it next looks a row up", async () => {
		const browser = await signedIn("swept@example.com");
		const { uri } = await enableApp(browser);
		expect((await verify(sameSession(browser), await nextCode(uri))).status).toBe(200);
		const [old, current] = await claimsOf(ids.swept ?? "");
		expect(old).toBeDefined();
		expect(current).toBeDefined();
		// One claim ran out a moment ago; the other has not.
		await testEnv.DB.prepare(`update "verification" set "expiresAt" = ?1 where "id" = ?2`)
			.bind(new Date(Date.now() - 1000).toISOString(), old?.id ?? "")
			.run();

		// Better Auth cleans at most once a minute for each instance. An instance made as the
		// Worker makes its own, for an origin no request used yet, is due at its first look.
		const auth = authFor(testEnv, new Request("https://clean-up.podbay.test/"));
		const context = await auth.$context;
		expect(await context.internalAdapter.findVerificationValue("nothing-by-this-name")).toBeNull();

		expect((await claimsOf(ids.swept ?? "")).map((row) => row.id)).toEqual([current?.id]);
	});
});

describe("a passkey", () => {
	let passkey: SoftwarePasskey;

	it("is registered by a signed-in person and then signs them in by itself", async () => {
		const browser = await signedIn("key@example.com");
		passkey = await registerPasskey(browser);
		const listed = await json<{ name: string }[]>(
			await browser.fetch(`${AUTH}/passkey/list-user-passkeys`),
		);
		expect(listed.map((p) => p.name)).toEqual(["Laptop"]);

		const fresh = new Browser();
		expect((await passkeySignIn(fresh, passkey)).status).toBe(200);
		expect((await fresh.me()).email).toBe("key@example.com");
	});

	it("cannot be registered without a session", async () => {
		const browser = new Browser();
		const res = await browser.fetch(`${AUTH}/passkey/generate-register-options`);
		expect(res.status).toBe(401);
	});

	it("is refused when the person was not verified (a touch without PIN or biometrics)", async () => {
		const browser = new Browser();
		expect(
			(await passkeySignIn(browser, passkey, { verified: false })).status,
		).toBeGreaterThanOrEqual(400);
		expect((await browser.me()).status).toBe(401);
	});

	it("is refused when the answer was made for another site", async () => {
		const other = new Browser();
		expect(
			(await passkeySignIn(other, passkey, { origin: "https://podbay.example" })).status,
		).toBeGreaterThanOrEqual(400);
		expect((await other.me()).status).toBe(401);

		const otherId = new Browser();
		expect(
			(await passkeySignIn(otherId, passkey, { rpId: "podbay.example" })).status,
		).toBeGreaterThanOrEqual(400);
		expect((await otherId.me()).status).toBe(401);
	});

	it("is refused when it was never registered", async () => {
		const browser = new Browser();
		const unknown = await createPasskey();
		// A passkey that was made for this site and this person's id, but never stored here.
		await unknown.register(
			{ challenge: "unused", rp: { id: new URL(ORIGIN).hostname }, user: { id: "someone" } },
			ORIGIN,
		);
		expect((await passkeySignIn(browser, unknown)).status).toBeGreaterThanOrEqual(400);
		expect((await browser.me()).status).toBe(401);
	});

	it("answers one challenge once", async () => {
		const browser = new Browser();
		const options = await browser.fetch(`${AUTH}/passkey/generate-authenticate-options`);
		const response = await passkey.assert(await json(options), ORIGIN);
		expect((await browser.post(`${AUTH}/passkey/verify-authentication`, { response })).status).toBe(
			200,
		);

		// The same answer again: from the same browser, and from one that only saw the answer.
		const replay = new Browser();
		for (const [name, value] of browser.jar)
			if (!name.includes("session")) replay.jar.set(name, value);
		expect(
			(await replay.post(`${AUTH}/passkey/verify-authentication`, { response })).status,
		).toBeGreaterThanOrEqual(400);
		expect((await replay.me()).status).toBe(401);
	});

	it("is a complete sign-in for a person who also has an authenticator app", async () => {
		const browser = await signedIn("both@example.com");
		const mine = await registerPasskey(browser, "Phone");
		await enableApp(browser);

		const withPassword = new Browser();
		const first = await json<{ twoFactorRedirect?: boolean }>(
			await withPassword.signIn("both@example.com"),
		);
		expect(first.twoFactorRedirect).toBe(true);

		const withPasskey = new Browser();
		expect((await passkeySignIn(withPasskey, mine)).status).toBe(200);
		expect((await withPasskey.me()).email).toBe("both@example.com");
	});
});

describe("fresh proof for sensitive changes", () => {
	const NOT_FRESH = { error: "Confirm it is you to continue.", code: "SESSION_NOT_FRESH" };
	const M = `/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`;
	let browser: Browser;

	// A save of the settings names the copy it was made on (#32): the stored one, here.
	const put = async (path: string, body: object) =>
		browser.fetch(path, {
			method: "PUT",
			body: JSON.stringify({ ...body, rev: await settingsRev(MAILBOX) }),
		});
	const settings = (forwardTo: string) => ({
		settings: {
			fromName: "Team",
			forwarding: { enabled: forwardTo !== "", email: forwardTo },
			signature: { enabled: true, text: "Regards" },
			autoReply: { enabled: false, subject: "", message: "" },
		},
	});

	beforeAll(async () => {
		browser = await signedIn("stale@example.com");
		expect((await put(M, settings(""))).status).toBe(200);
		await ageSessions(ids.stale ?? "", 11);
		// The copy of the session cached in the cookie has run out as well.
		browser.forget("session_data");
	});

	it("still lets an older session read and do ordinary work", async () => {
		expect((await browser.me()).status).toBe(200);
		expect((await browser.fetch(`${M}/emails?folder=inbox`)).status).toBe(200);
		expect((await put(M, settings(""))).status).toBe(200);
	});

	it.each([
		["creating a key", "POST", "/api/v1/keys", { name: "k", access: "read", mailboxes: [MAILBOX] }],
		["changing a member", "PUT", `${M}/members/someone`, { role: "reader" }],
		["removing a member", "DELETE", `${M}/members/someone`, undefined],
		["deleting the mailbox", "DELETE", M, undefined],
		["turning forwarding on", "PUT", M, settings("elsewhere@outside.test")],
	] as const)("refuses %s", async (_what, method, path, body) => {
		const sent =
			method === "PUT" && path === M ? { ...body, rev: await settingsRev(MAILBOX) } : body;
		const res = await browser.fetch(path, {
			method,
			body: sent === undefined ? undefined : JSON.stringify(sent),
		});
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual(NOT_FRESH);
	});

	it("left everything as it was", async () => {
		const mailbox = await json<{ settings: { forwarding: { enabled: boolean } } }>(
			await browser.fetch(M),
		);
		expect(mailbox.settings.forwarding.enabled).toBe(false);
		const keys = await json<unknown[]>(await browser.fetch("/api/v1/keys"));
		expect(keys).toEqual([]);
	});

	it.each([
		["enabling the authenticator app", "/two-factor/enable", { password: PASSWORD }],
		["turning it off", "/two-factor/disable", { password: PASSWORD }],
		["new recovery codes", "/two-factor/generate-backup-codes", { password: PASSWORD }],
		["reading the app's secret again", "/two-factor/get-totp-uri", { password: PASSWORD }],
		["removing a passkey", "/passkey/delete-passkey", { id: "any" }],
		[
			"changing the password",
			"/change-password",
			{ currentPassword: PASSWORD, newPassword: `${PASSWORD}!` },
		],
		["ending other sessions", "/revoke-other-sessions", {}],
	] as const)("refuses %s", async (_what, path, body) => {
		const res = await browser.post(`${AUTH}${path}`, body);
		expect(res.status).toBe(403);
		expect((await json<{ code: string }>(res)).code).toBe("SESSION_NOT_FRESH");
	});

	it("refuses registering a passkey", async () => {
		const res = await browser.fetch(`${AUTH}/passkey/generate-register-options`);
		expect(res.status).toBe(403);
		expect((await json<{ code: string }>(res)).code).toBe("SESSION_NOT_FRESH");
	});

	it("tells an older session nothing about a mailbox it may not manage", async () => {
		const outsider = await signedIn("outsider@example.com");
		await ageSessions(ids.outsider ?? "", 11);
		outsider.forget("session_data");
		const res = await outsider.fetch(M, { method: "DELETE" });
		expect(res.status).toBe(404);
	});

	it("is given by signing in again, which replaces the session", async () => {
		const before = browser.cookie;
		const count = await sessionsOf(ids.stale ?? "");
		expect((await browser.signIn("stale@example.com")).status).toBe(200);
		expect(await sessionsOf(ids.stale ?? "")).toBe(count);

		const old = new Browser();
		for (const pair of before.split("; ")) {
			const at = pair.indexOf("=");
			if (!pair.includes("session_data")) old.jar.set(pair.slice(0, at), pair.slice(at + 1));
		}
		expect((await old.me()).status).toBe(401);

		const key = await browser.post("/api/v1/keys", {
			name: "after signing in again",
			access: "read",
			mailboxes: [MAILBOX],
		});
		expect(key.status).toBe(201);
		expect((await put(M, settings("elsewhere@outside.test"))).status).toBe(200);
	});
});

describe("forwarding, which needs fresh proof only when it changes", () => {
	const M = `/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`;
	const settings = (forwardTo: string, signature = "Regards") => ({
		settings: {
			fromName: "Team",
			forwarding: { enabled: forwardTo !== "", email: forwardTo },
			signature: { enabled: true, text: signature },
			autoReply: { enabled: false, subject: "", message: "" },
		},
	});
	const put = async (browser: Browser, body: object) =>
		browser.fetch(M, {
			method: "PUT",
			body: JSON.stringify({ ...body, rev: await settingsRev(MAILBOX) }),
		});
	const forwarding = async (browser: Browser) =>
		(
			await json<{ settings: { forwarding: { enabled: boolean; email: string } } }>(
				await browser.fetch(M),
			)
		).settings.forwarding;

	it("is decided on the session in the database, not on the copy in the cookie", async () => {
		const browser = await signedIn("cached@example.com");
		expect((await put(browser, settings(""))).status).toBe(200);
		// The database says the session is old; the copy cached in the cookie, made at sign-in,
		// still says it is new. Only the database may decide.
		await ageSessions(ids.cached ?? "", 11);
		const res = await put(browser, settings("elsewhere@outside.test"));
		expect(res.status).toBe(403);
		expect((await json<{ code: string }>(res)).code).toBe("SESSION_NOT_FRESH");
		expect(await forwarding(browser)).toEqual({ enabled: false, email: "" });
		// The other settings are still saved by an older session.
		expect((await put(browser, settings("", "Kind regards"))).status).toBe(200);
	});

	it("is refused to a session ended a moment ago, whose copy is still in the cookie", async () => {
		const browser = await signedIn("cached@example.com");
		await testEnv.DB.prepare(`delete from "session" where "userId" = ?1`).bind(ids.cached).run();
		// An ordinary read may still pass on the cookie's copy for up to a minute.
		expect((await browser.fetch(`${M}/emails?folder=inbox`)).status).toBe(200);
		expect((await put(browser, settings("elsewhere@outside.test"))).status).toBe(401);
		const owner = await signedIn("cached@example.com");
		expect(await forwarding(owner)).toEqual({ enabled: false, email: "" });
	});

	it("is stored as it was compared, whatever form it is sent in", async () => {
		const browser = await signedIn("cached@example.com");
		expect((await put(browser, settings(""))).status).toBe(200);
		await ageSessions(ids.cached ?? "", 11);
		browser.forget("session_data");
		// Not a change by the comparison, so an older session may save it; what is kept is the
		// compared value, never a form a later reader could take for "on".
		const odd = settings("");
		odd.settings.forwarding = { enabled: 1, email: ["elsewhere@outside.test"] } as never;
		expect((await put(browser, odd)).status).toBe(200);
		const stored = await testEnv.DB.prepare(
			`select "settings" from "mailboxes" where "address" = ?1`,
		)
			.bind(MAILBOX)
			.first<{ settings: string }>();
		expect(JSON.parse(stored?.settings ?? "{}").forwarding).toEqual({ enabled: false, email: "" });
	});

	it("is never set by creating a mailbox", async () => {
		const owner = await signedIn("owner@example.com");
		const address = "new-box@example.com";
		const made = await createMailbox(owner.cookie, address, {
			settings: { forwarding: { enabled: true, email: "elsewhere@outside.test" } },
		});
		expect(made.status).toBe(201);
		// A new mailbox's settings carry no forwarding at all (ADR-0008, decision 12).
		const read = await owner.fetch(`/api/v1/mailboxes/${encodeURIComponent(address)}`);
		expect(await forwarding(owner)).toEqual({ enabled: false, email: "" });
		expect((await json<{ settings: { forwarding?: unknown } }>(read)).settings.forwarding).toBe(
			undefined,
		);
	});

	it("is changed by a session that signed in a moment ago", async () => {
		const browser = await signedIn("cached@example.com");
		expect((await put(browser, settings("elsewhere@outside.test"))).status).toBe(200);
		expect(await forwarding(browser)).toEqual({ enabled: true, email: "elsewhere@outside.test" });
		expect((await put(browser, settings(""))).status).toBe(200);
	});
});
