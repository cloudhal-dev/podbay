/**
 * Helpers for the tests of the connection on which a mailbox tells the open app that something
 * changed (ADR-0013): a tab that connects as a browser does and keeps what it is told.
 */
import { runInDurableObject, SELF } from "cloudflare:test";
import { expect } from "vitest";
import {
	LIVE_KINDS,
	LIVE_LIMITS,
	type LiveKind,
	type LiveState,
	readLiveMessage,
} from "../../modules/mail/shared/live.ts";
import type { Browser } from "./helpers.ts";
import { byId, ORIGIN, objectAt } from "./helpers.ts";

export const livePath = (mailbox: string) => `/api/v1/mailboxes/{${mailbox}}/live`;

/**
 * A handshake as a browser sends it, from the app's own page unless the test says otherwise.
 * `origin: null` sends none at all, as a program does.
 */
export async function handshake(
	mailbox: string,
	options: { cookie?: string; origin?: string | null; upgrade?: boolean } = {},
): Promise<Response> {
	const headers = new Headers();
	if (options.upgrade !== false) {
		headers.set("upgrade", "websocket");
		headers.set("connection", "Upgrade");
	}
	if (options.origin !== null) headers.set("origin", options.origin ?? ORIGIN);
	if (options.cookie) headers.set("cookie", options.cookie);
	return SELF.fetch(`${ORIGIN}${await byId(`${livePath(mailbox)}`)}`, { headers });
}

/** One open connection, as a tab holds it: every text it was sent, and how it ended. */
export class Tab {
	readonly texts: string[] = [];
	closed: { code: number; reason: string } | null = null;

	constructor(readonly socket: WebSocket) {
		socket.accept();
		socket.addEventListener("message", (event) => {
			this.texts.push(typeof event.data === "string" ? event.data : "<bytes>");
		});
		socket.addEventListener("close", (event) => {
			this.closed = { code: event.code, reason: event.reason };
		});
	}

	/** The states it was told, in order. A text that is not a state fails the test. */
	get states(): LiveState[] {
		return this.texts
			.filter((text) => text !== "pong")
			.map((text) => {
				const read = readLiveMessage(text);
				expect(read.is, text).toBe("state");
				const state = read.is === "state" ? read.state : {};
				expect(Object.keys(state).sort()).toEqual([...LIVE_KINDS].sort());
				return state as LiveState;
			});
	}

	get last(): LiveState {
		const state = this.states.at(-1);
		if (state === undefined) throw new Error("the tab was told nothing");
		return state;
	}

	say(text: string): void {
		this.socket.send(text);
	}
}

/** Opens a connection for a signed-in browser and waits for the state every connection gets. */
export async function open(browser: Browser, mailbox: string): Promise<Tab> {
	const res = await handshake(mailbox, { cookie: browser.cookie });
	expect(res.status, "the handshake").toBe(101);
	const socket = res.webSocket;
	if (socket === null) throw new Error("the handshake gave no connection");
	const tab = new Tab(socket);
	await settled(() => tab.texts.length >= 1);
	return tab;
}

/** Waits, a turn at a time and never for long, until something that is on its way is there. */
export async function settled(done: () => boolean, what = "what was awaited"): Promise<void> {
	for (let turn = 0; turn < 200 && !done(); turn++) {
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	expect(done(), what).toBe(true);
}

/** Lets everything that is on its way arrive, for a test that says nothing more may come. */
export async function quiet(): Promise<void> {
	for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 5));
}

/** The mailbox's object, from its row in the index (ADR-0029). */
export const mailboxStub = (mailbox: string) => objectAt(mailbox);

/** Runs inside the mailbox object, with its state. */
export async function inObject<T>(
	mailbox: string,
	run: (state: DurableObjectState) => T,
): Promise<T> {
	return runInDurableObject(await mailboxStub(mailbox), (_object, state) => run(state));
}

/** The counters as the mailbox's database has them. */
export function counters(mailbox: string): Promise<Record<LiveKind, number>> {
	return inObject(mailbox, (state) => {
		const found = Object.fromEntries(
			[...state.storage.sql.exec(`SELECT kind, value FROM states`)].map((row) => [
				String(row.kind),
				Number(row.value),
			]),
		);
		return found as Record<LiveKind, number>;
	});
}

/**
 * Makes every connection of a mailbox look as if the guard allowed it `minutes` ago. The time
 * is in the connection's attachment, so the data is aged instead of the clock.
 */
export function ageConnections(mailbox: string, minutes: number): Promise<number> {
	return inObject(mailbox, (state) => {
		const sockets = state.getWebSockets();
		for (const ws of sockets) {
			const held = ws.deserializeAttachment() as { at: number; sent: string };
			ws.serializeAttachment({ ...held, at: held.at - minutes * 60_000 });
		}
		return sockets.length;
	});
}

export const GOOD_FOR_MINUTES = LIVE_LIMITS.goodForMs / 60_000;

/** The one shape of what a mailbox tells a tab: a version and four counters (ADR-0013). */
export const SHAPE =
	/^\{"v":1,"type":"state","state":\{"delivery":"\d+","mail":"\d+","labels":"\d+","settings":"\d+"\}\}$/;

/** Every text a tab was sent is the one shape, small, and free of anything that is mail. */
export function expectOnlyCounters(tab: Tab, address: string, mark: string) {
	expect(tab.texts.length).toBeGreaterThan(0);
	for (const text of tab.texts) {
		expect(text).toMatch(SHAPE);
		expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(LIVE_LIMITS.messageBytes);
		expect(text).not.toContain(mark);
		expect(text.toLowerCase()).not.toContain(mark.toLowerCase());
		expect(text).not.toContain("@");
		expect(text).not.toContain(address);
	}
	// Never the same state twice, and no counter ever went back.
	const states = tab.states;
	for (let n = 1; n < states.length; n++) {
		const before = states[n - 1] as LiveState;
		const after = states[n] as LiveState;
		expect(after, `message ${n + 1}`).not.toEqual(before);
		for (const kind of LIVE_KINDS) {
			expect(Number(after[kind]), `${kind} in message ${n + 1}`).toBeGreaterThanOrEqual(
				Number(before[kind]),
			);
		}
	}
}
