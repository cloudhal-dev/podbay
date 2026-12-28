/**
 * Helpers for the Workers-runtime tests: a migrated index, seeded people and signed-in requests.
 *
 * People other than the first owner are seeded directly, because accounts are created by
 * invitation and the invitation routes are a later slice. The first owner always goes through
 * the real guarded setup call.
 */
import { applyD1Migrations, env, runInDurableObject, SELF } from "cloudflare:test";
import { expect } from "vitest";
import type { MailboxDO } from "../../modules/mail/worker/durableObject/index.ts";
import { indexMessage } from "../../modules/mail/worker/durableObject/search-index.ts";
import {
	type MailboxName,
	mailboxNamed,
	mailboxStub,
} from "../../modules/mail/worker/lib/mailbox-rpc.ts";
import type { InstanceRole, MailboxRole } from "../../packages/auth/authorize.ts";
import { authFor } from "../../packages/auth/instance.ts";
import { createPasskey, type SoftwarePasskey, totpCode } from "../helpers/authenticator.ts";

export const ORIGIN = "https://podbay.test";
export const PASSWORD = "correct horse battery staple";

interface TestEnv {
	DB: D1Database;
	TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
	SETUP_TOKEN: string;
	AUTH_SECRET: string;
	/** One Durable Object per mailbox; reach one with `objectAt` (ADR-0029). */
	MAILBOX: DurableObjectNamespace;
}
export const testEnv = env as unknown as TestEnv;

export async function migrate(): Promise<void> {
	await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
}

let nextCaller = 0;

/**
 * A client address no other caller has. Every request from `request` that names none comes from
 * one of these, as from a caller of its own, so the per-address limits of the public routes and
 * of sign-in do not couple one request to the next; a test about a limit names its address.
 */
export function freshAddress(): string {
	nextCaller += 1;
	return `2001:db8:${(nextCaller >> 16).toString(16)}:${(nextCaller & 0xffff).toString(16)}::1`;
}

/** An id of the shape every mailbox has, of a mailbox that is not there. */
export const NO_MAILBOX = "mbx_00000000-0000-4000-8000-00000000dead";

/**
 * A path with each `{address}` put as the id of the mailbox at that address, which is what names
 * a mailbox in a path (ADR-0049); of none, an id that names none. So a test speaks of a mailbox
 * by its address and asks by its id, and an address written without the braces is sent as it is.
 */
export async function byId(path: string): Promise<string> {
	let named = path;
	for (const [marked, address = ""] of path.matchAll(/\{([^{}]*@[^{}]*)\}/g)) {
		const row = await testEnv.DB.prepare(`select "id" from "mailboxes" where "address" = ?1`)
			.bind(address)
			.first<{ id: string }>();
		named = named.replace(marked, row?.id ?? NO_MAILBOX);
	}
	return named;
}

/** The body of a search, a completion or an audit filter, written as a query: `query=a&page=2`. */
export function asked(query: string): Record<string, string | number | boolean> {
	const body: Record<string, string | number | boolean> = {};
	for (const [name, value] of new URLSearchParams(query)) {
		if (value === "true" || value === "false") body[name] = value === "true";
		else if (name === "page" || name === "limit") body[name] = Number(value);
		else body[name] = value;
	}
	return body;
}

/** A request from the app's own origin, as the browser sends it. */
export async function request(
	path: string,
	init: RequestInit & { cookie?: string } = {},
): Promise<Response> {
	const headers = new Headers(init.headers);
	if (!headers.has("origin")) headers.set("origin", ORIGIN);
	if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", freshAddress());
	if (init.cookie) headers.set("cookie", init.cookie);
	if (init.body !== undefined && !headers.has("content-type")) {
		headers.set("content-type", "application/json");
	}
	return SELF.fetch(`${ORIGIN}${await byId(path)}`, { ...init, headers });
}

export async function setupOwner(email = "owner@example.com"): Promise<Response> {
	return request("/api/setup/owner", {
		method: "POST",
		body: JSON.stringify({
			token: testEnv.SETUP_TOKEN,
			name: "Olivia Owner",
			email,
			password: PASSWORD,
		}),
	});
}

/** Create an account on the server and admit it to the instance with a role. Returns its id. */
export async function seedUser(email: string, role: InstanceRole, name = email): Promise<string> {
	const auth = authFor(testEnv, new Request(`${ORIGIN}/`));
	const created = await auth.api.signUpEmail({ body: { name, email, password: PASSWORD } });
	await testEnv.DB.prepare(
		`insert into "instance_roles" ("user_id", "role", "created_at") values (?1, ?2, ?3)`,
	)
		.bind(created.user.id, role, new Date().toISOString())
		.run();
	return created.user.id;
}

export async function seedMembership(
	address: string,
	userId: string,
	role: MailboxRole,
): Promise<void> {
	await testEnv.DB.prepare(
		`insert into "memberships" ("mailbox_id", "user_id", "role", "created_at")
		 select "id", ?2, ?3, ?4 from "mailboxes" where "address" = ?1`,
	)
		.bind(address, userId, role, new Date().toISOString())
		.run();
}

/**
 * Owners and administrators must have the authenticator app (ADR-0041); without it the Worker
 * holds them to setting it up. A test about something else signs such a person in as one who
 * has the app and passed its step, without spending its codes (three a half-minute, each once):
 * the account's flag is off for the password step, so no code is asked, and on afterwards, so the
 * guard finds the app on. Only for an account whose app was never really set up (no `twoFactor`
 * row); one with the app signs in through its code (`enableApp`, `nextCode`), and a test about
 * the rule signs in as the account is (`signInAsIs`).
 */
async function standInFor(email: string): Promise<string | null> {
	const row = await testEnv.DB.prepare(
		`select u."id" from "user" u join "instance_roles" r on r."user_id" = u."id"
		 where u."email" = ?1 and r."role" in ('owner', 'admin')
		 and not exists (select 1 from "twoFactor" t where t."userId" = u."id")`,
	)
		.bind(email.toLowerCase())
		.first<{ id: string }>();
	return row?.id ?? null;
}

async function setAppFlag(userId: string, on: boolean): Promise<void> {
	await testEnv.DB.prepare(`update "user" set "twoFactorEnabled" = ?1 where "id" = ?2`)
		.bind(on ? 1 : 0, userId)
		.run();
}

/** A password sign-in, by an owner or administrator as one who passed the app (`standInFor`). */
async function passwordStep(send: () => Promise<Response>, email: string): Promise<Response> {
	const standIn = await standInFor(email);
	if (standIn === null) return send();
	await setAppFlag(standIn, false);
	try {
		return await send();
	} finally {
		await setAppFlag(standIn, true);
	}
}

/** A password sign-in of the account as it is: an owner without the app is held. */
export function signInAsIs(email: string, password = PASSWORD): Promise<Response> {
	return request("/api/auth/sign-in/email", {
		method: "POST",
		body: JSON.stringify({ email, password }),
	});
}

/** A password sign-in over HTTP, as `signIn` makes it, with its whole answer. */
export function signInAnswer(email: string, password = PASSWORD): Promise<Response> {
	return passwordStep(() => signInAsIs(email, password), email);
}

/** Sign in over HTTP and return the Cookie header for later requests. */
export async function signIn(email: string, password = PASSWORD): Promise<string> {
	const res = await signInAnswer(email, password);
	expect(res.status, `sign-in of ${email}`).toBe(200);
	const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]);
	expect(cookies.length).toBeGreaterThan(0);
	return cookies.join("; ");
}

/**
 * A browser, as far as cookies go: it keeps what a response sets and sends it back. Every
 * browser has its own client address, so the per-address limits of the sign-in endpoints do not
 * couple one test to another.
 */
export class Browser {
	private static next = 0;
	readonly jar = new Map<string, string>();
	readonly address: string;

	/** `address` puts this browser behind the address of another, for a test about a limit. */
	constructor(address?: string) {
		Browser.next += 1;
		this.address = address ?? `203.0.113.${(Browser.next % 250) + 1}`;
	}

	get cookie(): string {
		return [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
	}

	/** Drop the cookies whose name contains `part` (for example the cached copy of the session). */
	forget(part: string): void {
		for (const name of [...this.jar.keys()]) if (name.includes(part)) this.jar.delete(name);
	}

	async fetch(path: string, init: RequestInit = {}): Promise<Response> {
		const headers = new Headers(init.headers);
		headers.set("cf-connecting-ip", this.address);
		const res = await request(path, { ...init, headers, cookie: this.cookie || undefined });
		for (const line of res.headers.getSetCookie()) {
			const [pair = "", ...attributes] = line.split(";");
			const at = pair.indexOf("=");
			const name = pair.slice(0, at).trim();
			const value = pair.slice(at + 1);
			const gone = value === "" || attributes.some((a) => /^\s*max-age=0\s*$/i.test(a));
			if (gone) this.jar.delete(name);
			else this.jar.set(name, value);
		}
		return res;
	}

	/**
	 * Reads `path` as the app does: what follows the `?` of a search or a completion goes in the
	 * body, since no URL carries a word of mail or an address (ADR-0049).
	 */
	read(path: string): Promise<Response> {
		const [route = "", query = ""] = path.split("?");
		return /\/(search|known-addresses)$/.test(route)
			? this.post(route, asked(query))
			: this.fetch(path);
	}

	post(path: string, body: unknown = {}): Promise<Response> {
		return this.fetch(path, { method: "POST", body: JSON.stringify(body) });
	}

	/**
	 * Password sign-in. Returns the response: with a second step it holds no session yet. An owner
	 * or administrator whose app was never set up signs in as one who passed it (`standInFor`).
	 */
	signIn(email: string, password = PASSWORD): Promise<Response> {
		return passwordStep(() => this.signInAsIs(email, password), email);
	}

	/** Password sign-in of the account as it is: an owner without the app is held (ADR-0041). */
	signInAsIs(email: string, password = PASSWORD): Promise<Response> {
		return this.post("/api/auth/sign-in/email", { email, password });
	}

	async me(): Promise<{ status: number; id?: string; email?: string }> {
		const res = await this.fetch("/api/v1/me");
		if (res.status !== 200) return { status: res.status };
		const body = (await res.json()) as { user: { id: string; email: string } };
		return { status: 200, id: body.user.id, email: body.user.email };
	}
}

/** Make every session of a person look as if it was created `minutes` ago. */
export async function ageSessions(userId: string, minutes: number): Promise<void> {
	await testEnv.DB.prepare(`update "session" set "createdAt" = ?1 where "userId" = ?2`)
		.bind(new Date(Date.now() - minutes * 60_000).toISOString(), userId)
		.run();
}

export async function createMailbox(
	cookie: string,
	email: string,
	extra: Record<string, unknown> = {},
): Promise<Response> {
	return request("/api/v1/mailboxes", {
		method: "POST",
		cookie,
		body: JSON.stringify({ email, name: email.split("@")[0], ...extra }),
	});
}

export function mime(headers: Record<string, string>, body = "Hello"): string {
	const lines = Object.entries({
		"MIME-Version": "1.0",
		"Content-Type": "text/plain; charset=utf-8",
		...headers,
	}).map(([key, value]) => `${key}: ${value}`);
	return `${lines.join("\r\n")}\r\n\r\n${body}\r\n`;
}

/**
 * The header fields of a message as the platform hands them beside its bytes: every field of
 * the header block, unfolded, under its name. A test about what a header must not decide gives
 * the handler these, so that code reading a header would find it there.
 */
export function headerFields(raw: string): Headers {
	const block = raw.split(/\r?\n\r?\n/, 1)[0] ?? "";
	const fields = new Headers();
	for (const line of block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
		const colon = line.indexOf(":");
		if (colon <= 0) continue;
		fields.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
	}
	return fields;
}

/**
 * A message as the `email` handler is given it. `raw` may be bytes, for a message that is not
 * text; `headers` is what the platform hands over beside the bytes, or `"from-raw"` for the
 * fields of the message's own header block (`headerFields`); `rawSize` is the size the platform
 * declares, when a test wants it to differ from the bytes that come.
 */
export function inbound(
	to: string,
	raw: string | Uint8Array,
	options: { headers?: Headers | "from-raw"; from?: string; rawSize?: number } = {},
) {
	const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
	const rejections: string[] = [];
	/** How many times the handler asked the stream for bytes. */
	const read = { pulls: 0 };
	const headers =
		options.headers === "from-raw"
			? headerFields(typeof raw === "string" ? raw : new TextDecoder().decode(raw))
			: (options.headers ?? new Headers());
	const message = {
		from: options.from ?? "ada@sender.test",
		to,
		headers,
		// Nothing is asked of the stream until the handler reads it.
		raw: new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					read.pulls += 1;
					controller.enqueue(bytes);
					controller.close();
				},
			},
			{ highWaterMark: 0 },
		),
		rawSize: options.rawSize ?? bytes.length,
		setReject(reason: string) {
			rejections.push(reason);
		},
		async forward() {
			throw new Error("forward is not used");
		},
		async reply() {
			throw new Error("reply is not used");
		},
	};
	return { message: message as unknown as ForwardableEmailMessage, rejections, read };
}

// ── the second step and passkeys, as a person's browser and devices do them ──

export const AUTH = "/api/auth";

export async function json<T>(res: Response): Promise<T> {
	return (await res.json()) as T;
}

/** Enable the authenticator app for a signed-in browser. Returns what the person keeps. */
const handedOut = new Map<string, Set<string>>();

/** The length of one step of the authenticator app, in milliseconds. */
const STEP_MS = 30_000;
/** The least time a code handed out must stay acceptable, for the request that sends it. */
const CODE_LIFE_MS = 10_000;

/**
 * A code the app would accept now that no earlier call handed out for the same secret. A code
 * is used once (issue #12), and the server accepts the step before and after the present one,
 * so a person has three codes at a time.
 *
 * The code of the step before stops being accepted when the present step ends. Handed out in
 * the last seconds of a step it can be refused by the time it is sent (CI run 46209861986), so
 * then the helper waits for the next step, at most `CODE_LIFE_MS`, and asks again: the step
 * after it is a code not handed out yet. A test that needs more than that fails.
 */
export async function nextCode(uri: string): Promise<string> {
	const used = handedOut.get(uri) ?? new Set<string>();
	handedOut.set(uri, used);
	for (let waited = false; ; waited = true) {
		const now = Date.now();
		const left = STEP_MS - (now % STEP_MS);
		for (const offset of [0, STEP_MS, -STEP_MS]) {
			const code = await totpCode(uri, now + offset);
			if (used.has(code)) continue;
			if (offset < 0 && left < CODE_LIFE_MS && !waited) break;
			used.add(code);
			return code;
		}
		if (waited || left >= CODE_LIFE_MS) break;
		await new Promise((done) => setTimeout(done, left + 50));
	}
	throw new Error("Every code the app would accept now was handed out already.");
}

export async function enableApp(
	browser: Browser,
): Promise<{ uri: string; codes: string[]; confirmedWith: string }> {
	const enabled = await browser.post(`${AUTH}/two-factor/enable`, { password: PASSWORD });
	expect(enabled.status).toBe(200);
	const { totpURI, backupCodes } = await json<{ totpURI: string; backupCodes: string[] }>(enabled);
	const confirmedWith = await nextCode(totpURI);
	const confirmed = await browser.post(`${AUTH}/two-factor/verify-totp`, { code: confirmedWith });
	expect(confirmed.status).toBe(200);
	return { uri: totpURI, codes: backupCodes, confirmedWith };
}

export async function registerPasskey(browser: Browser, name = "Laptop"): Promise<SoftwarePasskey> {
	const passkey = await createPasskey();
	const options = await browser.fetch(`${AUTH}/passkey/generate-register-options`);
	expect(options.status).toBe(200);
	const verified = await browser.post(`${AUTH}/passkey/verify-registration`, {
		response: await passkey.register(await json(options), ORIGIN),
		name,
	});
	expect(verified.status).toBe(200);
	return passkey;
}

/** One passkey sign-in attempt in a browser. */
export async function passkeySignIn(
	browser: Browser,
	passkey: SoftwarePasskey,
	how: { origin?: string; verified?: boolean; rpId?: string } = {},
): Promise<Response> {
	const options = await browser.fetch(`${AUTH}/passkey/generate-authenticate-options`);
	expect(options.status).toBe(200);
	return browser.post(`${AUTH}/passkey/verify-authentication`, {
		response: await passkey.assert(await json(options), how.origin ?? ORIGIN, how),
	});
}

/**
 * The `rev` a mailbox's settings are at, read from the index. A save of the settings names it
 * (#32); a test that saves them reads it here, whatever session it holds.
 */
export async function settingsRev(address: string): Promise<number> {
	const row = await testEnv.DB.prepare(`select "rev" from "mailboxes" where "address" = ?1`)
		.bind(address)
		.first<{ rev: number }>();
	if (row === null) throw new Error(`no mailbox ${address}`);
	return row.rev;
}

/**
 * A mailbox's row in the index, as naming its objects needs it (ADR-0029). A test that looks at
 * a mailbox's object after the mailbox was deleted keeps the row from before.
 */
export async function mailboxName(address: string): Promise<MailboxName> {
	const row = await mailboxNamed(testEnv.DB, address);
	if (row !== null) {
		lastSeen.set(address, row);
		return row;
	}
	const before = lastSeen.get(address);
	if (before === undefined) throw new Error(`no mailbox ${address} in the index`);
	return before;
}
/**
 * The row each address had when it was last looked up: a test that looks at a mailbox's object
 * after the mailbox was deleted reaches the object it had. Made again, the new row is found.
 */
const lastSeen = new Map<string, MailboxName>();

/** The key a file's row names in the mailbox's object (ADR-0029: read from the row, never built). */
export async function storedKey(mailbox: string | MailboxName, fileId: string): Promise<string> {
	const found = await runInDurableObject(await objectAt(mailbox), (_object, state) => [
		...state.storage.sql.exec(`SELECT storage_key FROM attachments WHERE id = ?1`, fileId),
	]);
	const key = found[0]?.storage_key;
	if (typeof key !== "string") throw new Error(`no key for the file ${fileId}`);
	return key;
}

/** A mailbox's object, reached as the Worker reaches it: from its row, by the one function. */
export async function objectAt(
	mailbox: string | MailboxName,
): Promise<DurableObjectStub<MailboxDO>> {
	const row = typeof mailbox === "string" ? await mailboxName(mailbox) : mailbox;
	return mailboxStub(env as unknown as Parameters<typeof mailboxStub>[0], row);
}

/**
 * Makes a mailbox one made before ADR-0029: its row forgets its object's name, so the Worker
 * reaches the object named after its address, with no jurisdiction, as it did then.
 */
export async function makeOld(address: string): Promise<void> {
	await testEnv.DB.prepare(`update "mailboxes" set "object_name" = null where "address" = ?1`)
		.bind(address)
		.run();
}

/**
 * Mail a test puts straight into a mailbox's database gets its row in the search index, as every
 * message Podbay stores does (ADR-0031, decision 5). Without it the row would be mail from before
 * the index, which the mailbox's alarm indexes by itself, at a time of its own: a test about the
 * alarm's times would see that time too. A test about mail from before the index leaves it out.
 */
export function indexStraight(sql: SqlStorage): void {
	const waiting = [
		...sql.exec(
			`SELECT id FROM emails e WHERE NOT EXISTS (SELECT 1 FROM search_rows r WHERE r.email_id = e.id)`,
		),
	];
	for (const row of waiting) indexMessage(sql, String(row.id));
}
