// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A person's own last searches are kept in this browser only (ADR-0026, decisions 4 to 7), as
 * far as pure code decides it: at most ten for a mailbox, the same text once and at the top,
 * forgotten after thirty days without a run, kept apart for each account and mailbox, forgotten
 * one by one and all at once, removed for every other account when a person is signed in, and
 * all of them when a person signs out.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { signOut } from "../../apps/podbay/app/lib/session.ts";
import {
	forgetAllSearches,
	forgetMailboxSearches,
	forgetSearch,
	keepSearchesOf,
	PAST_FOR_MS,
	PAST_KEPT,
	PAST_LONGEST,
	type PastStore,
	pastKey,
	pastSearches,
	readPast,
	rememberSearch,
	withSearch,
} from "../../modules/mail/app/lib/past-searches.ts";

/** A store of the test's own, as the browser's local storage behaves. */
function aStore(): PastStore & { keys: () => string[] } {
	const items = new Map<string, string>();
	return {
		get length() {
			return items.size;
		},
		key: (at: number) => [...items.keys()][at] ?? null,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key),
		keys: () => [...items.keys()],
	};
}

const DAY = 86_400_000;
const now = Date.UTC(2026, 10, 29, 9, 0, 0);
const texts = (past: readonly { q: string }[]) => past.map((one) => one.q);

afterEach(() => vi.unstubAllGlobals());

describe("what is kept", () => {
	it("keeps a search as it was typed, trimmed, newest first", () => {
		const past = withSearch(withSearch([], "  from:ada@example.com  ", now), "plan", now + 1);
		expect(texts(past)).toEqual(["plan", "from:ada@example.com"]);
	});

	it("does not keep an empty search", () => {
		expect(withSearch([], "   ", now)).toEqual([]);
	});

	it("keeps a search of 200 characters and not a longer one", () => {
		const longest = "a".repeat(PAST_LONGEST);
		expect(PAST_LONGEST).toBe(200);
		expect(texts(withSearch([], longest, now))).toEqual([longest]);
		expect(withSearch([], `${longest}b`, now)).toEqual([]);
		// A letter outside the basic plane is one character.
		expect(texts(withSearch([], "😀".repeat(PAST_LONGEST), now))).toHaveLength(1);
	});

	it("moves the same text again to the top and keeps it once", () => {
		let past = withSearch([], "one", now);
		past = withSearch(past, "two", now + 1);
		past = withSearch(past, "one", now + 2);
		expect(texts(past)).toEqual(["one", "two"]);
		expect(past[0]?.at).toBe(now + 2);
	});

	it("keeps at most ten for a mailbox: the eleventh pushes out the oldest", () => {
		expect(PAST_KEPT).toBe(10);
		let past = withSearch([], "search 1", now);
		for (let n = 2; n <= 11; n += 1) past = withSearch(past, `search ${n}`, now + n);
		expect(past).toHaveLength(10);
		expect(texts(past)[0]).toBe("search 11");
		expect(texts(past)).not.toContain("search 1");
		expect(texts(past)).toContain("search 2");
	});

	it("reads back only well-formed entries, newest first, each once, at most ten", () => {
		const saved = [
			{ q: "old", at: now - 5 },
			{ q: "new", at: now },
			{ q: "new", at: now - 9 },
			{ q: 4, at: now },
			{ q: "no time" },
			{ q: "  ", at: now },
			{ q: "x".repeat(PAST_LONGEST + 1), at: now },
			null,
			"text",
			...Array.from({ length: 12 }, (_, n) => ({ q: `more ${n}`, at: now - 100 - n })),
		];
		const past = readPast(saved);
		expect(past).toHaveLength(10);
		expect(texts(past).slice(0, 2)).toEqual(["new", "old"]);
		expect(readPast("not a list")).toEqual([]);
		expect(readPast({ q: "one", at: now })).toEqual([]);
	});
});

describe("for how long", () => {
	it("forgets a search not run for 30 days when the box is next opened, in the store too", () => {
		const store = aStore();
		rememberSearch("acct", "box@example.com", "stale", now - 31 * DAY, store);
		rememberSearch("acct", "box@example.com", "recent", now - 29 * DAY, store);
		expect(PAST_FOR_MS).toBe(30 * DAY);
		expect(texts(pastSearches("acct", "box@example.com", now, store))).toEqual(["recent"]);
		const kept = JSON.parse(store.getItem(pastKey("acct", "box@example.com")) ?? "[]");
		expect(texts(kept)).toEqual(["recent"]);
	});

	it("keeps a search that was run again within 30 days", () => {
		const store = aStore();
		rememberSearch("acct", "box@example.com", "again", now - 40 * DAY, store);
		rememberSearch("acct", "box@example.com", "again", now - 2 * DAY, store);
		expect(texts(pastSearches("acct", "box@example.com", now, store))).toEqual(["again"]);
	});
});

describe("whose they are", () => {
	it("offers a search only to the account and the mailbox it was run in", () => {
		const store = aStore();
		rememberSearch("ada", "shared@example.com", "from:grace@example.com", now, store);
		expect(texts(pastSearches("ada", "shared@example.com", now, store))).toEqual([
			"from:grace@example.com",
		]);
		// Another member of the same mailbox, on the same browser, is offered none of it.
		expect(pastSearches("grace", "shared@example.com", now, store)).toEqual([]);
		// Nor is the same person in another mailbox.
		expect(pastSearches("ada", "other@example.com", now, store)).toEqual([]);
	});

	it("keeps no account's list inside another's, whatever the ids", () => {
		const store = aStore();
		rememberSearch("a", "b/c@example.com", "first", now, store);
		rememberSearch("a/b", "c@example.com", "second", now, store);
		expect(texts(pastSearches("a", "b/c@example.com", now, store))).toEqual(["first"]);
		expect(texts(pastSearches("a/b", "c@example.com", now, store))).toEqual(["second"]);
		keepSearchesOf("a", store);
		expect(texts(pastSearches("a", "b/c@example.com", now, store))).toEqual(["first"]);
		expect(pastSearches("a/b", "c@example.com", now, store)).toEqual([]);
	});

	it("removes the lists of every other account when a person is signed in, and nothing else", () => {
		const store = aStore();
		store.setItem("podbay.display", "{}");
		rememberSearch("ada", "one@example.com", "ada's", now, store);
		rememberSearch("ada", "two@example.com", "ada's too", now, store);
		rememberSearch("grace", "one@example.com", "grace's", now, store);
		keepSearchesOf("grace", store);
		expect(pastSearches("ada", "one@example.com", now, store)).toEqual([]);
		expect(pastSearches("ada", "two@example.com", now, store)).toEqual([]);
		expect(texts(pastSearches("grace", "one@example.com", now, store))).toEqual(["grace's"]);
		expect(store.keys()).toEqual(["podbay.display", pastKey("grace", "one@example.com")]);
	});
});

describe("forgetting", () => {
	it("forgets one past search and leaves the others", () => {
		const store = aStore();
		rememberSearch("ada", "one@example.com", "keep", now, store);
		rememberSearch("ada", "one@example.com", "forget", now + 1, store);
		expect(texts(forgetSearch("ada", "one@example.com", "forget", store))).toEqual(["keep"]);
		expect(texts(pastSearches("ada", "one@example.com", now, store))).toEqual(["keep"]);
	});

	it("forgets all of them for one mailbox and leaves the other mailboxes", () => {
		const store = aStore();
		rememberSearch("ada", "one@example.com", "a", now, store);
		rememberSearch("ada", "one@example.com", "b", now, store);
		rememberSearch("ada", "two@example.com", "c", now, store);
		forgetMailboxSearches("ada", "one@example.com", store);
		expect(pastSearches("ada", "one@example.com", now, store)).toEqual([]);
		expect(texts(pastSearches("ada", "two@example.com", now, store))).toEqual(["c"]);
		expect(store.keys()).toEqual([pastKey("ada", "two@example.com")]);
	});

	it("forgets every past search at sign-out and leaves what is not a past search", () => {
		const store = aStore();
		store.setItem("podbay.display", "{}");
		rememberSearch("ada", "one@example.com", "a", now, store);
		rememberSearch("ada", "two@example.com", "b", now, store);
		forgetAllSearches(store);
		expect(store.keys()).toEqual(["podbay.display"]);
	});

	it("signing out forgets them before the session is ended", async () => {
		const store = aStore();
		vi.stubGlobal("window", { localStorage: store });
		rememberSearch("ada", "one@example.com", "a", now);
		expect(store.keys()).toHaveLength(1);
		let keptWhenAsked = -1;
		vi.stubGlobal("fetch", async () => {
			keptWhenAsked = store.keys().length;
			return new Response("{}", { status: 200 });
		});
		await signOut();
		expect(keptWhenAsked).toBe(0);
		expect(store.keys()).toEqual([]);
	});
});

describe("a browser that refuses storage", () => {
	it("remembers nothing and does not fail", () => {
		const refusing: PastStore = {
			length: 1,
			key: () => {
				throw new Error("refused");
			},
			getItem: () => {
				throw new Error("refused");
			},
			setItem: () => {
				throw new Error("refused");
			},
			removeItem: () => {
				throw new Error("refused");
			},
		};
		expect(rememberSearch("ada", "one@example.com", "a", now, refusing)).toEqual([
			{ q: "a", at: now },
		]);
		expect(pastSearches("ada", "one@example.com", now, refusing)).toEqual([]);
		expect(() => forgetAllSearches(refusing)).not.toThrow();
		expect(() => keepSearchesOf("ada", refusing)).not.toThrow();
		expect(() => forgetMailboxSearches("ada", "one@example.com", refusing)).not.toThrow();
		// Without a window at all (no browser), nothing is kept either.
		expect(pastSearches("ada", "one@example.com", now, null)).toEqual([]);
	});
});
