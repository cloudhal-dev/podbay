// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A tab where one person was signed in and another signs in, without the page being loaded again:
 * nothing the first one had read is left for the second (`sessionChanged`, `forgetMail`).
 */
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUIStore } from "../../modules/mail/app/hooks/useUIStore.ts";

// The session's module takes these from mail's entry, which would load every mail screen.
vi.mock("@podbay/mail/app", async () => ({
	useUIStore: (await import("../../modules/mail/app/hooks/useUIStore.ts")).useUIStore,
	closeLive: () => {},
	forgetAllSearches: () => {},
}));
const { sessionChanged, sessionKeys } = await import("~/lib/session");

const MESSAGE = { id: "m1", subject: "For the first person only", body: "<p>private</p>" };
const MAIL = ["emails", "first@example.com"];

/** The first person's tab: an answer open, a message read, and "who am I" on the screen. */
function firstPersonsTab() {
	const client = new QueryClient();
	client.setQueryData(MAIL, [MESSAGE]);
	const asked = vi.fn(async () => ({ email: "second@example.com" }));
	client.setQueryData(sessionKeys.me, { email: "first@example.com" });
	const leave = new QueryObserver(client, {
		queryKey: sessionKeys.me,
		queryFn: asked,
		staleTime: 60_000,
	}).subscribe(() => {});
	useUIStore.getState().selectEmail(MESSAGE.id);
	useUIStore.getState().startCompose({ mode: "reply", originalEmail: MESSAGE as never });
	useUIStore.setState({ lastUndo: () => {}, dragged: [MESSAGE as never] });
	return { client, asked, leave };
}

describe("when someone signs in where another person was", () => {
	beforeEach(() => useUIStore.getState().forgetMail());

	it("the message the first was answering is gone, with all the mail screens held of it", async () => {
		const { client, leave } = firstPersonsTab();
		await sessionChanged(client);
		const state = useUIStore.getState();
		expect(state.isComposing).toBe(false);
		expect(state.selectedEmailId).toBeNull();
		expect(state.lastUndo).toBeNull();
		expect(JSON.stringify(state)).not.toContain(MESSAGE.subject);
		leave();
	});

	it("what the first had read is dropped, and what is on the screen is asked again", async () => {
		const { client, asked, leave } = firstPersonsTab();
		await sessionChanged(client);
		expect(client.getQueryData(MAIL)).toBeUndefined();
		expect(asked).toHaveBeenCalledTimes(1);
		expect(client.getQueryData(sessionKeys.me)).toEqual({ email: "second@example.com" });
		leave();
	});

	it("a change of the same person's session keeps their message and their mail", async () => {
		const { client, leave } = firstPersonsTab();
		await sessionChanged(client, sessionKeys.me);
		expect(useUIStore.getState().isComposing).toBe(true);
		expect(client.getQueryData(MAIL)).toEqual([MESSAGE]);
		leave();
	});
});
