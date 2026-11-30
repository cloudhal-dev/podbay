// @vitest-environment jsdom
// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 0: the files of a message and the picture viewer (ADR-0028, boundary B2), with the
 * network and the browser's `blob:` addresses replaced by doubles. Nothing is fetched until the
 * reader asks, only the picture asked for is, Spam offers none, the picture is made with the
 * app's own type, and every address the app made is revoked. The real browser draws it in
 * apps/podbay/test/e2e/attachments.spec.ts.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EmailAttachmentList from "../../modules/mail/app/components/EmailAttachmentList";
import type { Attachment } from "../../modules/mail/app/types/index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');

const attachment = (id: string, filename: string, mimetype: string, size: number): Attachment => ({
	id,
	filename,
	mimetype,
	size,
	disposition: "attachment",
});

const FILES: Attachment[] = [
	attachment("a1", "first.png", "image/png", PNG.length),
	attachment("a2", "drawing.svg", "image/svg+xml", SVG.length),
	attachment("a3", "tool.exe", "application/octet-stream", 20),
	attachment("a4", "huge.png", "image/png", 21 * 1024 * 1024),
	attachment("a5", "second.png", "image/png", PNG.length),
	attachment("a6", "logo.png", "image/png", SVG.length),
];

/** What the route answers for each file: the bytes, and a type the app must not take. */
const BYTES: Record<string, Uint8Array> = { a1: PNG, a5: PNG, a6: SVG };

// The viewer and the check of a picture's bytes load when a picture is first shown, apart from
// the app's first load (rule D13). Loaded here before any test, so how long the first load of a
// module takes never decides what a test sees.
beforeAll(async () => {
	await Promise.all([
		import("../../modules/mail/app/components/PictureViewer"),
		import("../../modules/mail/app/lib/pictures"),
	]);
});

let host: HTMLElement;
let root: Root;
let fetched: string[];
let made: Blob[];
let live: Set<string>;
let revoked: string[];

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	fetched = [];
	made = [];
	live = new Set();
	revoked = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			fetched.push(url);
			const id = url.split("/").pop() ?? "";
			const body = BYTES[id];
			return body
				? new Response(body.slice(), { headers: { "content-type": "image/svg+xml" } })
				: new Response("{}", { status: 404 });
		}),
	);
	let next = 0;
	URL.createObjectURL = (blob: Blob) => {
		made.push(blob);
		next += 1;
		const url = `blob:test/${next}`;
		live.add(url);
		return url;
	};
	URL.revokeObjectURL = (url: string) => {
		revoked.push(url);
		live.delete(url);
	};
	window.matchMedia ??= ((query: string) => ({
		matches: true,
		media: query,
		onchange: null,
		addEventListener() {},
		removeEventListener() {},
		addListener() {},
		removeListener() {},
		dispatchEvent: () => false,
	})) as unknown as typeof window.matchMedia;
});

afterEach(async () => {
	await act(async () => root.unmount());
	host.remove();
	vi.unstubAllGlobals();
});

const render = (folderId: string | null, emailId = "m1", files = FILES) =>
	act(async () =>
		root.render(
			createElement(EmailAttachmentList, {
				mailboxId: "box@example.test",
				emailId,
				attachments: files,
				folderId,
			}),
		),
	);

/** Lets the fetch and the reading of its bytes finish. */
const settle = () =>
	act(async () => {
		for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
	});

/**
 * Lets the app go on until `check` holds: what a press must bring (a fetch, the picture, the
 * dialog's words) is waited for, up to a bound, and the last failure is the test's.
 */
const until = async (check: () => void) => {
	for (let tries = 0; ; tries++) {
		await settle();
		try {
			check();
			return;
		} catch (failure) {
			if (tries >= 100) throw failure;
		}
	}
};

const showButtons = () =>
	[...host.querySelectorAll("button")]
		.map((button) => button.getAttribute("aria-label") ?? "")
		.filter((name) => name.startsWith("Show "));

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

const press = async (name: string) => {
	const button = [...document.querySelectorAll("button")].find(
		(b) => b.getAttribute("aria-label") === name || b.textContent?.trim() === name,
	);
	if (!button) throw new Error(`no button ${name}`);
	await act(async () => button.click());
	await settle();
};

describe("the files of a message", () => {
	it("offer Show for the plain pictures only, and fetch nothing when the message opens", async () => {
		await render("inbox");
		await settle();
		expect(showButtons()).toEqual(["Show first.png", "Show second.png", "Show logo.png"]);
		expect(fetched).toEqual([]);
		// The others are the chips of before: the SVG and the program are marked, the large picture
		// and every picture are a download link.
		const links = [...host.querySelectorAll("a")].map((a) => a.getAttribute("download"));
		expect(links).toEqual(["first.png", "huge.png", "second.png", "logo.png"]);
		expect(host.querySelectorAll("button[title]").length).toBe(2);
	});

	it("in Spam offer no Show and fetch nothing", async () => {
		await render("spam");
		await settle();
		expect(showButtons()).toEqual([]);
		expect(fetched).toEqual([]);
		expect(host.querySelectorAll("img").length).toBe(0);
	});

	it("show a picture with the app's own type, step to the next fetching only it, and revoke as they go", async () => {
		await render("inbox");
		await press("Show first.png");
		await until(() =>
			expect(dialog()?.querySelector("img")?.getAttribute("src")).toMatch(/^blob:/),
		);
		expect(fetched.map((url) => url.split("/").pop())).toEqual(["a1"]);
		expect(made.every((blob) => blob.type === "image/png")).toBe(true);
		const shown = dialog()?.querySelector("img");
		expect(shown?.getAttribute("alt")).toBe("first.png");
		const first = shown?.getAttribute("src") ?? "";
		expect(first).toMatch(/^blob:/);
		expect(dialog()?.textContent).toContain("1 of 3");

		await press("Next");
		await until(() =>
			expect(dialog()?.querySelector("img")?.getAttribute("alt")).toBe("second.png"),
		);
		expect(fetched.map((url) => url.split("/").pop())).toEqual(["a1", "a5"]);
		expect(revoked, "the address of the picture stepped away from").toContain(first);
		expect(dialog()?.querySelector("img")?.getAttribute("alt")).toBe("second.png");
		expect(dialog()?.textContent).toContain("2 of 3");

		await press("Previous");
		expect(fetched.length, "a picture already fetched is not fetched again").toBe(2);
		const again = dialog()?.querySelector("img")?.getAttribute("src") ?? "";
		expect(again).not.toBe(first);

		await press("Close");
		expect(revoked, "the viewer's address goes when it closes").toContain(again);
		// After it was shown, a chip shows it small, from the bytes already there.
		const small = [...host.querySelectorAll("a img")].map((img) => img.getAttribute("src"));
		expect(small.length).toBe(2);
		expect(fetched.length).toBe(2);
	});

	it("draw nothing of bytes that are not the declared kind, and say so on the chip", async () => {
		await render("inbox");
		await press("Show logo.png");
		await until(() => expect(dialog()?.textContent).toContain("This picture cannot be shown."));
		expect(dialog()?.querySelector("img")).toBeNull();
		expect(dialog()?.textContent).toContain("This picture cannot be shown.");
		expect(made).toEqual([]);
		await press("Close");
		expect(host.textContent).toContain("This picture cannot be shown.");
		expect(
			[...host.querySelectorAll("a")].some((a) => a.getAttribute("download") === "logo.png"),
		).toBe(true);
	});

	it("revoke every address it made when the message closes", async () => {
		await render("inbox");
		await press("Show first.png");
		await until(() =>
			expect(dialog()?.querySelector("img")?.getAttribute("src")).toMatch(/^blob:/),
		);
		await press("Next");
		await until(() =>
			expect(dialog()?.querySelector("img")?.getAttribute("alt")).toBe("second.png"),
		);
		expect(live.size).toBeGreaterThan(0);
		await act(async () => root.unmount());
		expect([...live]).toEqual([]);
		root = createRoot(host);
	});

	it("start with nothing when another message opens in the same place", async () => {
		await render("inbox", "m1");
		await press("Show first.png");
		await until(() =>
			expect(dialog()?.querySelector("img")?.getAttribute("src")).toMatch(/^blob:/),
		);
		await press("Close");
		expect(host.querySelectorAll("a img").length).toBe(1);
		await render("inbox", "m2");
		await settle();
		expect([...live]).toEqual([]);
		expect(host.querySelectorAll("a img").length).toBe(0);
	});
});
