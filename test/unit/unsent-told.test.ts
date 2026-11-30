// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A message that came back unsent while nobody had the app open is told the next time it is
 * opened, once (#34), as far as pure code decides it: which failures are new to tell, what is
 * remembered and how much, and what the notice says.
 */

import { afterEach, describe, expect, it } from "vitest";
import { setLanguage } from "../../apps/podbay/app/i18n/index.ts";
import { reasonWords } from "../../modules/mail/app/lib/sending-words.ts";
import {
	readTold,
	TOLD_KEPT,
	toldMark,
	unsentWords,
	untold,
	type WithSubmission,
	withTold,
} from "../../modules/mail/app/lib/unsent-told.ts";

afterEach(() => setLanguage("en"));

const at = "2026-11-28T08:00:00.000Z";
const failed = (id: string, sendAt = at, error: string | null = "right"): WithSubmission => ({
	id,
	submission: { state: "failed", send_at: sendAt, error },
});
const ids = (messages: readonly WithSubmission[]) => messages.map((message) => message.id);

describe("which failures are new to tell", () => {
	it("tells a message that came back unsent and was not told in this browser", () => {
		expect(ids(untold([failed("a"), failed("b")], []))).toEqual(["a", "b"]);
	});

	it("does not tell a failure twice", () => {
		expect(ids(untold([failed("a"), failed("b")], [toldMark("a", at)]))).toEqual(["b"]);
	});

	it("tells a message again when it failed again after being sent again", () => {
		const later = "2026-11-29T08:00:00.000Z";
		expect(ids(untold([failed("a", later)], [toldMark("a", at)]))).toEqual(["a"]);
	});

	it("tells nothing of a draft that never left, of a waiting or a sent message", () => {
		const messages: WithSubmission[] = [
			{ id: "plain" },
			{ id: "waits", submission: { state: "waiting", send_at: at, error: null } },
			{ id: "gone", submission: { state: "sent", send_at: at, error: null } },
		];
		expect(untold(messages, [])).toEqual([]);
	});

	it("leaves a message this tab is watching after Send to the note that watches it", () => {
		expect(ids(untold([failed("a"), failed("b")], [], (id) => id === "a"))).toEqual(["b"]);
	});
});

describe("what this browser remembers", () => {
	it("adds what was told as the newest, each once", () => {
		expect(withTold(["x", "y"], ["y", "z", "z"])).toEqual(["x", "y", "z"]);
	});

	it("is bounded: it keeps the newest and forgets the oldest", () => {
		const many = Array.from({ length: TOLD_KEPT }, (_, n) => `old ${n}`);
		const kept = withTold(many, ["new 1", "new 2"]);
		expect(kept).toHaveLength(TOLD_KEPT);
		expect(kept.slice(-2)).toEqual(["new 1", "new 2"]);
		expect(kept).not.toContain("old 0");
		expect(kept).not.toContain("old 1");
		expect(kept).toContain("old 2");
	});

	it("keeps more than a list can show, so what was just told is never forgotten at once", () => {
		// The notice reads the first page of Drafts, at most a hundred messages.
		expect(TOLD_KEPT).toBeGreaterThanOrEqual(100);
		const page = Array.from({ length: 100 }, (_, n) => toldMark(`m${n}`, at));
		const kept = withTold(
			Array.from({ length: TOLD_KEPT }, (_, n) => `old ${n}`),
			page,
		);
		expect(page.every((mark) => kept.includes(mark))).toBe(true);
	});

	it("reads back only strings, and no more than it may hold", () => {
		expect(readTold("a")).toEqual([]);
		expect(readTold({ a: 1 })).toEqual([]);
		expect(readTold(["a", 1, null, "b"])).toEqual(["a", "b"]);
		const stored = Array.from({ length: TOLD_KEPT + 5 }, (_, n) => `m${n}`);
		expect(readTold(stored)).toEqual(stored.slice(5));
	});
});

describe("what the notice says", () => {
	it("says that one message did not leave, that it is in Drafts again, and why", () => {
		expect(unsentWords([failed("a", at, "late")])).toEqual({
			title: "Message not sent. It is in Drafts again.",
			description: reasonWords("late"),
		});
	});

	it("says how many did not leave, and where each says why", () => {
		expect(unsentWords([failed("a", at, "late"), failed("b", at, "right")])).toEqual({
			title: "2 messages not sent. They are in Drafts again.",
			description: "Each says why when you open it in Drafts.",
		});
	});

	it("says it in Turkish too", () => {
		setLanguage("tr");
		const words = unsentWords([failed("a"), failed("b")]);
		expect(words.title).toBe("2 ileti gönderilmedi. Yeniden Taslaklar'da.");
		expect(words.description).not.toContain("Drafts");
	});
});
