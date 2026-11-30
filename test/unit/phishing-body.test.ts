// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: a message reported as phishing opens under a warning with its links and pictures off,
 * whoever sent it (ADR-0034, decisions 4 to 6; boundary B2). The real body, frame and renderer,
 * in jsdom; only the app's question is answered by the test. The browser tests
 * (`apps/podbay/test/e2e/phishing.spec.ts`) show what the browser then contacts and opens.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MessageBody from "../../modules/mail/app/components/MessageBody";
import type { Email } from "../../modules/mail/app/types/index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The app's own question, answered by the test: how often it was asked, and what to say. */
const question = vi.hoisted(() => ({ asked: 0, yes: false }));
vi.mock("@podbay/ui/confirm", () => ({
	useConfirm: () => async () => {
		question.asked += 1;
		return question.yes;
	},
}));

const LINK = "https://bank.example.test/sign-in";
const REMOTE = "https://pictures.example.test/logo.png";
const BODY = `<p>Your account is locked. <a href="${LINK}">Sign in here</a></p><img src="${REMOTE}" alt="">`;
const MARK = { at: "2026-11-30T10:00:00.000Z" };

type Shown = Pick<Email, "id" | "body" | "attachments" | "remote_images" | "phishing">;

describe("a message reported as phishing", () => {
	let host: HTMLElement;
	let root: Root;

	beforeEach(() => {
		question.asked = 0;
		question.yes = false;
		host = document.createElement("div");
		document.body.appendChild(host);
		root = createRoot(host);
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		host.remove();
	});

	const show = (email: Shown, actions?: Parameters<typeof MessageBody>[0]["actions"]) =>
		act(async () =>
			root.render(
				createElement(
					QueryClientProvider,
					{ client: new QueryClient() },
					createElement(MessageBody, {
						email,
						mailboxId: "desk@example.com",
						autoSize: true,
						actions,
					}),
				),
			),
		);
	const frameDocument = () => host.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
	const button = (name: string) =>
		[...host.querySelectorAll("button")].find((one) => one.textContent === name);
	const message = (more: Partial<Shown> = {}): Shown => ({
		id: "m1",
		body: BODY,
		phishing: MARK,
		...more,
	});

	it("opens under the warning with no link and nothing remote, even for an always-shown sender", async () => {
		const always = vi.fn();
		await show(message({ remote_images: "sender" }), {
			onAlwaysShowImages: always,
			onStopShowingImages: always,
		});
		expect(host.textContent).toContain("Reported as phishing on");
		expect(host.textContent).toContain("Its links and pictures are off.");
		expect(frameDocument()).toContain("Sign in here");
		expect(frameDocument()).not.toContain(LINK);
		expect(frameDocument()).not.toMatch(/href=/);
		// What was a link reads as text: no <a> is left for a link style to apply to.
		expect(frameDocument()).not.toMatch(/<a[\s>]/i);
		expect(frameDocument()).not.toContain(REMOTE);
		expect(frameDocument()).not.toContain("img-src data: https:");
		// Neither way to load the pictures is offered: the warning's question is the only one.
		for (const name of [
			"Show images",
			"Always show images from this sender",
			"Stop showing them",
		]) {
			expect(button(name), name).toBeUndefined();
		}
		expect(host.textContent).not.toContain("Images from this sender are always shown.");
		expect(button("Turn on links and pictures")).toBeDefined();
	});

	it("asks first, and a no leaves both off", async () => {
		await show(message());
		await act(async () => button("Turn on links and pictures")?.click());
		expect(question.asked).toBe(1);
		expect(frameDocument()).not.toContain(LINK);
		expect(frameDocument()).not.toContain(REMOTE);
	});

	it("after a yes, links and pictures are on for this message, and the warning stays", async () => {
		question.yes = true;
		await show(message());
		await act(async () => button("Turn on links and pictures")?.click());
		expect(question.asked).toBe(1);
		expect(frameDocument()).toContain(LINK);
		expect(frameDocument()).toContain(REMOTE);
		expect(frameDocument()).toContain("img-src data: https:");
		expect(host.textContent).toContain("You turned its links and pictures on for now.");
		expect(button("Turn on links and pictures")).toBeUndefined();
	});

	it("opened again, or another message in its place, starts with both off", async () => {
		question.yes = true;
		await show(message());
		await act(async () => button("Turn on links and pictures")?.click());
		expect(frameDocument()).toContain(LINK);
		await show(message({ id: "m2" }));
		expect(frameDocument()).not.toContain(LINK);
		await act(async () => root.unmount());
		root = createRoot(host);
		await show(message());
		expect(frameDocument()).not.toContain(LINK);
		expect(frameDocument()).not.toContain(REMOTE);
	});

	it("offers Not phishing only to whoever is handed it: an owner", async () => {
		await show(message());
		expect(button("Not phishing")).toBeUndefined();
		const clear = vi.fn();
		await show(message(), { onNotPhishing: clear });
		await act(async () => button("Not phishing")?.click());
		expect(clear).toHaveBeenCalledOnce();
	});

	it("control: a message with no mark keeps its links and offers Show images", async () => {
		await show(message({ phishing: null }));
		expect(host.textContent).not.toContain("Reported as phishing");
		expect(frameDocument()).toContain(LINK);
		expect(frameDocument()).not.toContain(REMOTE);
		expect(button("Show images")).toBeDefined();
	});
});
