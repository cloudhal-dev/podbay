// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What every browser test gets: a signed-in page that is watched from the outside.
 *
 * The watch is the point. A hostile message must not be able to run a script, load anything
 * from anywhere, open a window, show a dialog or move the page. So every request that leaves
 * the app's origin is caught and counted, every `postMessage` to the page is kept, content
 * policy violations are collected in the page and in its frames, and dialogs and new windows
 * are recorded. A test then says what it expects of each.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test as base, expect, type Frame, type Locator, type Page } from "@playwright/test";
import { BROWSER_OWN } from "./engines.ts";
import type { Account } from "./global-setup.ts";
import { PROXY } from "./proxy-address.ts";
import { clientAddress, freshShared, isStale, LONGEST_RENEWAL_MS, nextAppCode } from "./session.ts";

export { expect };
export const BASE = "http://localhost:4174";
/**
 * How long a test waits for the note that a message was sent. A message leaves when its undo
 * window is over (ADR-0016): ten seconds when nobody chose, two more in the mailbox, and the
 * app says "sent" when the mailbox does, not at the press.
 */
export const SENT_WITHIN = { timeout: 30_000 } as const;

/** The ids of the mailboxes this process has met, by address. */
const ids = new Map<string, string>();

/**
 * The id of a mailbox: what a page or a request names it by, never its address (ADR-0049). It
 * knows the run's own mailbox and each one `makeMailbox` or `ownersMailbox` made.
 */
export function idOf(address: string): string {
	const { mailbox, mailboxId } = runAccount();
	const id = address === mailbox ? mailboxId : ids.get(address);
	if (id === undefined) throw new Error(`no test made the mailbox ${address}`);
	return id;
}

/** Keeps the id of a mailbox that was made (201), or was there already (409). */
async function keepId(
	email: string,
	status: number,
	made: () => Promise<unknown>,
	list: () => Promise<unknown>,
): Promise<string> {
	expect([201, 409], `making the mailbox ${email}`).toContain(status);
	const boxes = (status === 201 ? [await made()] : await list()) as { id: string; email: string }[];
	const id = boxes.find((one) => one.email === email)?.id;
	if (id === undefined) throw new Error(`the instance does not list the mailbox ${email}`);
	ids.set(email, id);
	return email;
}

/**
 * Makes a mailbox of the instance as the person signed in on the page (the owner), with the
 * page's own session, and returns its address; one made before is fine. A test never reads the
 * session from its file to send it itself (#63): the browser holds it, as it holds a person's.
 */
export async function makeMailbox(page: Page, email: string, name: string): Promise<string> {
	const made = await page.request.post(`${BASE}/api/v1/mailboxes`, {
		data: { email, name },
		headers: { origin: BASE },
	});
	return keepId(
		email,
		made.status(),
		() => made.json(),
		async () => (await page.request.get(`${BASE}/api/v1/mailboxes`)).json(),
	);
}

/**
 * Chooses an option of one of Kumo's selects, as a person does: the trigger (role `combobox`)
 * opens a list (role `listbox`), and the option is pressed by its name. A native `<select>` and
 * `selectOption` are gone from the app (issue #82).
 */
export async function choose(select: Locator, option: string): Promise<void> {
	await select.click();
	await select
		.page()
		.getByRole("listbox")
		.getByRole("option", { name: option, exact: true })
		.click();
	await expect(select).toHaveText(option);
}
const root = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

/** A 1x1 PNG: what every request to another origin is answered with, so nothing really leaves. */
const PIXEL = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
	"base64",
);

export interface Part {
	filename: string;
	type: string;
	content: string | Buffer;
	/** Set for an image the message embeds: the Content-ID, without angle brackets. */
	cid?: string;
	/**
	 * `7bit` sends text content as it is, in lines, for a file too large to arrive once base64
	 * has made it a third larger (a message is at most 25 MiB).
	 */
	encoding?: "7bit";
}

let sequence = 0;

/** A raw message. Every one has its own subject and Message-ID, so tests do not meet. */
export function mime(input: {
	subject: string;
	to: string;
	html?: string;
	text?: string;
	parts?: Part[];
	/** The Message-ID this message answers, so that several messages are one conversation. */
	inReplyTo?: string;
	/** Further header lines, as a mailing list adds them. */
	headers?: Record<string, string>;
}): string {
	sequence += 1;
	const id = `e2e-${Date.now()}-${sequence}@sender.test`;
	const body =
		input.html !== undefined
			? ["Content-Type: text/html; charset=utf-8", "", input.html]
			: ["Content-Type: text/plain; charset=utf-8", "", input.text ?? ""];
	const head = [
		"From: Ada <ada@sender.test>",
		`To: ${input.to}`,
		`Subject: ${input.subject}`,
		`Message-ID: <${id}>`,
		"MIME-Version: 1.0",
		...(input.inReplyTo
			? [`In-Reply-To: <${input.inReplyTo}>`, `References: <${input.inReplyTo}>`]
			: []),
		...Object.entries(input.headers ?? {}).map(([name, value]) => `${name}: ${value}`),
	];
	if (!input.parts?.length) return [...head, ...body, ""].join("\r\n");
	const boundary = `b-${sequence}`;
	const lines = [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, ""];
	lines.push(`--${boundary}`, ...body);
	for (const part of input.parts) {
		lines.push(
			`--${boundary}`,
			`Content-Type: ${part.type}; name="${part.filename}"`,
			`Content-Disposition: ${part.cid ? "inline" : "attachment"}; filename="${part.filename}"`,
			...(part.cid ? [`Content-ID: <${part.cid}>`] : []),
			`Content-Transfer-Encoding: ${part.encoding ?? "base64"}`,
			"",
			part.encoding === "7bit"
				? String(part.content)
				: Buffer.from(part.content).toString("base64"),
		);
	}
	lines.push(`--${boundary}--`, "");
	return lines.join("\r\n");
}

export interface Watch {
	/**
	 * Requests to other origins that the test could see and answer itself, as
	 * `<resource type> <url>`. Not the whole picture: see `App.contacted`.
	 */
	readonly external: string[];
	/** The `Referer` each of those requests carried; empty when it carried none. */
	readonly referers: string[];
	readonly dialogs: string[];
	readonly popups: Page[];
	/** Console errors and uncaught exceptions of the page. */
	readonly errors: string[];
	/** Every address the app asked its own API for, sockets included. No test may find one that
	 * names a mailbox by its address or carries what was searched (ADR-0049). */
	readonly asked: string[];
}

export interface App {
	readonly account: Account;
	readonly watch: Watch;
	/** Use the session the run signed in with once. A test about signing in does that itself. */
	signIn(): Promise<void>;
	/** Deliver a raw message to the instance's local mail endpoint. */
	deliver(raw: string): Promise<void>;
	/** Open the mailbox, then the message with this subject. Returns the mail frame. */
	openMessage(subject: string): Promise<Frame>;
	/**
	 * Every host other than the app's that the browser tried to reach during this test, sorted.
	 * This is the whole picture: what the test answered itself and what reached the proxy.
	 */
	contacted(): Promise<string[]>;
	/** Content policy violations and messages seen by the page itself. */
	seen(): Promise<{ violations: string[]; messages: unknown[] }>;
	/** Content policy violations inside a frame. */
	frameViolations(frame: Frame): Promise<string[]>;
}

/** Runs in every document before its own scripts: the page and each frame keep their own record. */
function record(): void {
	const state = { violations: [] as string[], messages: [] as unknown[] };
	(window as unknown as { __watch: typeof state }).__watch = state;
	document.addEventListener("securitypolicyviolation", (event) => {
		state.violations.push(`${event.violatedDirective} ${event.blockedURI}`);
	});
	window.addEventListener("message", (event) => {
		const data = event.data as { __emailIframeHeight?: boolean } | null;
		// The one message the mail frame is meant to send is its height. The frame is sandboxed, so
		// its origin says "null": the same message from any other origin is written down.
		const height = data !== null && typeof data === "object" && data.__emailIframeHeight === true;
		if (event.origin === "null" && height) return;
		state.messages.push(event.data);
	});
}

/** Whether a request's address holds an e-mail address, or what somebody searches for. */
export const saysTooMuch = (asked: string): boolean =>
	/@|%40/i.test(asked) || /\/(search|known-addresses|audit)\?/.test(asked);

export const test = base.extend<{ app: App }>({
	// Every context a test makes, the second person's included, sends the test's own address.
	extraHTTPHeaders: async ({ extraHTTPHeaders }, use, testInfo) => {
		const address = clientAddress(testInfo.testId, testInfo.retry, testInfo.repeatEachIndex);
		await use({ ...extraHTTPHeaders, "cf-connecting-ip": address });
	},
	app: async ({ page, context, browserName }, use) => {
		const account = runAccount();
		const watch: Watch = {
			external: [],
			referers: [],
			dialogs: [],
			popups: [],
			errors: [],
			asked: [],
		};

		// A request to another origin that the test can see is answered here with a pixel. One it
		// cannot see (the mail frame runs in a process of its own) reaches the proxy, which writes
		// the host down and refuses it. `contacted()` reads both.
		await fetch(`${PROXY}/__reset`, { method: "POST" });
		await context.route("**/*", async (route) => {
			const request = route.request();
			const url = request.url();
			if (url.startsWith(BASE)) return route.continue();
			watch.external.push(`${request.resourceType()} ${url}`);
			watch.referers.push(request.headers().referer ?? "");
			return route.fulfill({ status: 200, contentType: "image/png", body: PIXEL });
		});
		await context.addInitScript(record);
		const note = (url: string) => {
			const { pathname, search } = new URL(url);
			if (/^\/(api|agents)\//.test(pathname)) watch.asked.push(`${pathname}${search}`);
		};
		context.on("request", (request) => note(request.url()));
		page.on("websocket", (socket) => note(socket.url()));
		page.on("dialog", (dialog) => {
			watch.dialogs.push(`${dialog.type()}: ${dialog.message()}`);
			void dialog.dismiss();
		});
		context.on("page", (popup) => {
			if (popup !== page) watch.popups.push(popup);
		});
		page.on("pageerror", (error) => watch.errors.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error") watch.errors.push(message.text());
		});

		const watchOf = (target: Page | Frame) =>
			target.evaluate(
				() =>
					(window as unknown as { __watch?: { violations: string[]; messages: unknown[] } })
						.__watch ?? { violations: ["the watch did not start"], messages: [] },
			);

		await use({
			account,
			watch,
			async signIn() {
				const cookie = await sharedCookie();
				await context.addCookies(
					cookie.split("; ").map((pair) => {
						const at = pair.indexOf("=");
						return { name: pair.slice(0, at), value: pair.slice(at + 1), url: BASE };
					}),
				);
				// The tests share one person, and a person's choices are kept with their account
				// (ADR-0012): what one test chose is taken back, so the next starts from the defaults.
				const headers = { cookie, origin: BASE, "content-type": "application/json" };
				const kept = (await (await fetch(`${BASE}/api/v1/me/choices`, { headers })).json()) as {
					choices: Record<string, unknown>;
				};
				const chosen = Object.keys(kept.choices).filter((key) => key !== "v");
				if (chosen.length > 0) {
					const res = await fetch(`${BASE}/api/v1/me/choices`, {
						method: "PUT",
						headers,
						body: JSON.stringify(Object.fromEntries(chosen.map((key) => [key, null]))),
					});
					expect(res.status, "taking back the choices of the test before").toBe(200);
				}
			},
			deliver: deliverToRun,
			async openMessage(subject) {
				await page.goto(`/mailbox/${account.mailboxId}/emails/inbox`);
				await page.getByText(subject, { exact: false }).first().click();
				const element = page.locator('iframe[title="Email content"]').first();
				await expect(element).toBeVisible();
				// A click into the frame before it said its height can be lost (#43): the message is
				// open once the frame stands at its size.
				await expect(element).toHaveAttribute("data-sized", "true");
				// The frame element is replaced when the body changes (embedded images arriving), so
				// the document is asked for until a live one answers.
				let frame: Frame | null = null;
				await expect
					.poll(async () => {
						frame = (await (await element.elementHandle())?.contentFrame()) ?? null;
						return frame !== null && !frame.isDetached();
					})
					.toBe(true);
				const live = frame as Frame | null;
				if (live === null) throw new Error("the mail frame has no document");
				await live.waitForLoadState("load");
				return live;
			},
			async contacted() {
				// The browser's own calls (BROWSER_OWN, this engine's only) are left out of what reached
				// the proxy: they are not a page's requests, so the fixture's route never sees them. A
				// request the route answered is a page's, and is always counted.
				const own = BROWSER_OWN[browserName];
				const viaProxy = ((await (await fetch(`${PROXY}/__contacts`)).json()) as string[]).filter(
					(host) => own === null || !own.test(host),
				);
				const answered = watch.external.map((entry) => new URL(entry.split(" ")[1] ?? "").hostname);
				return [...new Set([...viaProxy, ...answered])].sort();
			},
			seen: () => watchOf(page),
			async frameViolations(frame) {
				return (await watchOf(frame)).violations;
			},
		});
		// A URL is written down by whatever it passes, so none of the app's requests may carry an
		// address or the words of a search (ADR-0049). Held for every test of the suite.
		expect(watch.asked.filter(saysTooMuch), "requests whose URL says too much").toEqual([]);
	},
});

/**
 * The run's own files (`.e2e/`, written by the app's server and the global setup) are read here
 * and nowhere else, and so are the requests that carry what they hold (#63): a test file takes
 * the account, the session and the state directory from these helpers. Code scanning judges a
 * read of a file sent to a server once, here, and a new test file does not raise it again.
 * `test/unit/e2e-files.test.ts` fails when a test file names `.e2e/` itself.
 */
const run = (name: string) => root(`.e2e/${name}`);

/** The run's local state directory (D1, the Durable Objects, R2), for `wrangler --persist-to`. */
export const RUN_STATE = run("state");

/** The run's account: the owner the global setup made, their password and their one mailbox. */
export function runAccount(): Account {
	return JSON.parse(readFileSync(run("account.json"), "utf8")) as Account;
}

/**
 * The cookie of the run's one session, made again first when it is too old to stay fresh
 * through this test (`freshShared`). A renewal may wait out the sign-in limit: the test or hook
 * that renews gets that time too.
 */
async function sharedCookie(): Promise<string> {
	const path = run("session.json");
	if (isStale(path)) test.info().setTimeout(test.info().timeout + LONGEST_RENEWAL_MS);
	return (await freshShared(path, BASE, { ...runAccount(), code: runAppCode })).cookie;
}

/**
 * A code of the run's owner's authenticator app that the run has not used (ADR-0041: an owner
 * must have the app). For a test that signs the owner in through the page, after the password.
 */
export function runAppCode(): Promise<string> {
	return nextAppCode(runAccount().appSecret, run("codes.json"));
}

/**
 * The run's owner signs in through the page: the password, then a code of the app. For a test
 * that needs a session made a moment ago, or one of its own.
 */
export async function ownerSignsIn(page: Page): Promise<void> {
	const account = runAccount();
	await page.goto("/sign-in");
	await page.getByLabel("Email").fill(account.email);
	await page.getByLabel("Password").fill(account.password);
	await page.getByRole("button", { name: "Sign in" }).click();
	await page.getByLabel("Code from your authenticator app").fill(await runAppCode());
	await page.getByRole("button", { name: "Continue" }).click();
}

/** The cookie of the run's shared session, for requests a test makes from Node as the owner. */
export function ownerCookie(): Promise<string> {
	return sharedCookie();
}

/** Delivers a raw message to the run's mailbox at the instance's local mail endpoint. */
export async function deliverToRun(raw: string): Promise<void> {
	const res = await fetch(
		`${BASE}/cdn-cgi/local/email?from=ada@sender.test&to=${encodeURIComponent(runAccount().mailbox)}`,
		{ method: "POST", body: raw },
	);
	expect(res.status, "delivering a message").toBe(200);
}

/**
 * A JSON request to the app as the run's owner, with the shared session and the app's own
 * `Origin`, for a hook that has no page (`beforeAll`) or a request the page would not make.
 */
export async function asOwner(path: string, method: string, body: unknown): Promise<Response> {
	return fetch(`${BASE}${path}`, {
		method,
		headers: { cookie: await sharedCookie(), origin: BASE, "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

/** Makes a mailbox as the run's owner, for a hook that has no page; one made before is fine. */
export async function ownersMailbox(email: string, name: string): Promise<string> {
	const made = await asOwner("/api/v1/mailboxes", "POST", { email, name });
	return keepId(
		email,
		made.status,
		() => made.json(),
		async () => (await asOwner("/api/v1/mailboxes", "GET", undefined)).json(),
	);
}
