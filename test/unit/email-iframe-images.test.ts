// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the frame starts with remote content allowed only when the mailbox's answer says so
 * (ADR-0021, decisions 1, 6 and 7; boundary B2). Pressing "Always show images from this sender"
 * asks the mailbox and loads nothing by itself; what loads afterwards is decided by the answer.
 * The browser tests (`apps/podbay/test/e2e/mail-frame.spec.ts`) show what the browser then contacts.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EmailIframe from "../../modules/mail/app/components/EmailIframe";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REMOTE = "https://pictures.example.test/pixel.png";
const BODY = `<p>Hello</p><img src="${REMOTE}" alt="">`;

describe("remote images and the mailbox's answer", () => {
	let host: HTMLElement;
	let root: Root;

	beforeEach(() => {
		host = document.createElement("div");
		document.body.appendChild(host);
		root = createRoot(host);
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		host.remove();
	});

	const show = (props: Parameters<typeof EmailIframe>[0]) =>
		act(async () => root.render(createElement(EmailIframe, props)));
	const frameDocument = () => host.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
	const button = (name: string) =>
		[...host.querySelectorAll("button")].find((one) => one.textContent === name);

	it("without the answer, nothing remote is in the frame, whatever is offered beside it", async () => {
		const always = vi.fn();
		await show({ body: BODY, autoSize: true, onAlwaysShow: always });
		expect(frameDocument()).not.toContain(REMOTE);
		expect(frameDocument()).not.toContain("img-src data: https:");
		expect(button("Show images")).toBeDefined();
		const offered = button("Always show images from this sender");
		expect(offered).toBeDefined();
		await act(async () => offered?.click());
		expect(always).toHaveBeenCalledOnce();
		// Asking the mailbox loads nothing: only its answer does.
		expect(frameDocument()).not.toContain(REMOTE);
	});

	it("offers no list to whoever may not change it, and keeps Show images", async () => {
		await show({ body: BODY, autoSize: true });
		expect(button("Show images")).toBeDefined();
		expect(button("Always show images from this sender")).toBeUndefined();
	});

	it("with the answer, the frame starts with remote images allowed, and says why", async () => {
		const stop = vi.fn();
		await show({ body: BODY, autoSize: true, shownForSender: true, onStopShowing: stop });
		expect(frameDocument()).toContain(REMOTE);
		expect(frameDocument()).toContain("img-src data: https:");
		expect(host.textContent).toContain("Images from this sender are always shown.");
		expect(button("Show images")).toBeUndefined();
		await act(async () => button("Stop showing them")?.click());
		expect(stop).toHaveBeenCalledOnce();
	});

	it("a member who may not change the list is told and offered nothing to change", async () => {
		await show({ body: BODY, autoSize: true, shownForSender: true });
		expect(host.textContent).toContain("Images from this sender are always shown.");
		expect(button("Stop showing them")).toBeUndefined();
	});

	it("a message without remote content has no bar, with or without the answer", async () => {
		await show({ body: "<p>Only words.</p>", autoSize: true, shownForSender: true });
		expect(host.textContent).not.toContain("Images from this sender are always shown.");
		await show({ body: "<p>Only words.</p>", autoSize: true });
		expect(button("Show images")).toBeUndefined();
	});

	it("when the answer goes, the next document holds the images back again", async () => {
		await show({ body: BODY, autoSize: true, shownForSender: true });
		expect(frameDocument()).toContain(REMOTE);
		await show({ body: BODY, autoSize: true, shownForSender: false });
		expect(frameDocument()).not.toContain(REMOTE);
		expect(button("Show images")).toBeDefined();
	});
});
