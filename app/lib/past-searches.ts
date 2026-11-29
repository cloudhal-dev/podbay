// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A person's own last searches, kept in this browser only (ADR-0026, decisions 4 to 7). Nothing
 * of it is on the server: no route, no table. A list is kept under a key that names the account
 * and the mailbox, so another account on the same browser is offered none of it, and the lists
 * of every other account are removed when a person is signed in. Signing out forgets them all.
 *
 * The list is a convenience of this browser: when storage is refused, nothing is remembered.
 */

/** Past searches kept for one mailbox; the eleventh pushes out the oldest (decision 5). */
export const PAST_KEPT = 10;
/** A past search not run for this long is forgotten when the box is next opened (decision 6). */
export const PAST_FOR_MS = 30 * 86_400_000;
/** The longest search that is kept, in characters; a longer one is not kept (decision 5). */
export const PAST_LONGEST = 200;

/** One past search: the text as it was run, and when it was last run (ms since the epoch). */
export interface PastSearch {
	q: string;
	at: number;
}

/** How many characters a search has: a letter outside the basic plane counts once. */
const lengthOf = (text: string) => [...text].length;

/**
 * The list with a search that was just run: trimmed, at the top, kept once, and no longer than
 * `PAST_KEPT`. An empty search, and one longer than `PAST_LONGEST`, leave the list as it was.
 */
export function withSearch(past: readonly PastSearch[], typed: string, now: number): PastSearch[] {
	const q = typed.trim();
	if (q === "" || lengthOf(q) > PAST_LONGEST) return [...past];
	return [{ q, at: now }, ...past.filter((one) => one.q !== q)].slice(0, PAST_KEPT);
}

/** The list without what was not run for `PAST_FOR_MS`. */
export function stillFresh(past: readonly PastSearch[], now: number): PastSearch[] {
	return past.filter((one) => now - one.at <= PAST_FOR_MS);
}

/** The list without one search. */
export function withoutSearch(past: readonly PastSearch[], q: string): PastSearch[] {
	return past.filter((one) => one.q !== q);
}

/** What was kept, read back: only well-formed entries, newest first, each once, at most ten. */
export function readPast(saved: unknown): PastSearch[] {
	if (!Array.isArray(saved)) return [];
	const seen = new Set<string>();
	const past: PastSearch[] = [];
	for (const one of saved) {
		if (one === null || typeof one !== "object") continue;
		const { q, at } = one as { q?: unknown; at?: unknown };
		if (typeof q !== "string" || typeof at !== "number" || !Number.isFinite(at)) continue;
		const text = q.trim();
		if (text === "" || lengthOf(text) > PAST_LONGEST || seen.has(text)) continue;
		seen.add(text);
		past.push({ q: text, at });
	}
	return past.sort((a, b) => b.at - a.at).slice(0, PAST_KEPT);
}

// ── This browser ───────────────────────────────────────────────────

/** The part of the browser's storage this module uses; a test hands in its own. */
export type PastStore = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const PREFIX = "podbay.searches/";
/** Every list of one account begins with this. The parts are encoded, so no id is a prefix of another. */
const accountPrefix = (accountId: string) => `${PREFIX}${encodeURIComponent(accountId)}/`;
/** The key of one account's list for one mailbox. */
export const pastKey = (accountId: string, mailboxId: string) =>
	`${accountPrefix(accountId)}${encodeURIComponent(mailboxId)}`;

function browserStore(): PastStore | null {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

function read(store: PastStore | null, key: string): PastSearch[] {
	try {
		return readPast(JSON.parse(store?.getItem(key) ?? "[]"));
	} catch {
		return [];
	}
}

function write(store: PastStore | null, key: string, past: readonly PastSearch[]): void {
	try {
		if (past.length === 0) store?.removeItem(key);
		else store?.setItem(key, JSON.stringify(past));
	} catch {
		// Private windows and blocked storage: nothing is remembered.
	}
}

/** Every key this module keeps in the store. */
function pastKeys(store: PastStore | null): string[] {
	const keys: string[] = [];
	try {
		if (store === null) return keys;
		for (let at = 0; at < store.length; at += 1) {
			const key = store.key(at);
			if (key?.startsWith(PREFIX)) keys.push(key);
		}
	} catch {
		// Nothing can be read, so nothing is offered either.
	}
	return keys;
}

/**
 * The past searches of one account in one mailbox, newest first. What was not run for thirty
 * days is forgotten here, in the store too: this is read when the box is opened.
 */
export function pastSearches(
	accountId: string,
	mailboxId: string,
	now: number,
	store: PastStore | null = browserStore(),
): PastSearch[] {
	const key = pastKey(accountId, mailboxId);
	const kept = read(store, key);
	const fresh = stillFresh(kept, now);
	if (fresh.length !== kept.length) write(store, key, fresh);
	return fresh;
}

/** Remembers a search that was run. Returns the list as it is now. */
export function rememberSearch(
	accountId: string,
	mailboxId: string,
	typed: string,
	now: number,
	store: PastStore | null = browserStore(),
): PastSearch[] {
	const key = pastKey(accountId, mailboxId);
	const past = withSearch(stillFresh(read(store, key), now), typed, now);
	write(store, key, past);
	return past;
}

/** Forgets one past search. Returns the list as it is now. */
export function forgetSearch(
	accountId: string,
	mailboxId: string,
	q: string,
	store: PastStore | null = browserStore(),
): PastSearch[] {
	const key = pastKey(accountId, mailboxId);
	const past = withoutSearch(read(store, key), q);
	write(store, key, past);
	return past;
}

/** Forgets every past search of one account in one mailbox, in this browser. */
export function forgetMailboxSearches(
	accountId: string,
	mailboxId: string,
	store: PastStore | null = browserStore(),
): void {
	write(store, pastKey(accountId, mailboxId), []);
}

/** Removes the past searches of every account but this one: called when a person is signed in. */
export function keepSearchesOf(accountId: string, store: PastStore | null = browserStore()): void {
	const own = accountPrefix(accountId);
	for (const key of pastKeys(store)) if (!key.startsWith(own)) write(store, key, []);
}

/**
 * Forgets every past search kept in this browser: called when a person signs out. Only the
 * account signing out has any here, since signing in removed every other account's.
 */
export function forgetAllSearches(store: PastStore | null = browserStore()): void {
	for (const key of pastKeys(store)) write(store, key, []);
}
