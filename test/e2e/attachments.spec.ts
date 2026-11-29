// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: attachments in a real browser (rule S5). A file is always a download and never a
 * page; one that can do harm is handed over only after the reader has read why and asked.
 */
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import type { Page } from "@playwright/test";
import { deliverToRun, expect, mime, runAccount, test } from "./fixtures.ts";

const SUBJECT = "Attachments: four files";
const HOSTILE_PAGE =
	'<script>parent.postMessage({pwned:true},"*");document.title="pwned"</script><h1>Sign in</h1>';

test.beforeAll(async () => {
	// Delivered once for the tests below; `app` is per test, so this goes through the fixture's
	// own delivery.
	await deliverToRun(
		mime({
			subject: SUBJECT,
			to: runAccount().mailbox,
			html: "<p>Four files attached.</p>",
			parts: [
				{ filename: "notes.txt", type: "text/plain", content: "some notes" },
				{
					filename: "setup.exe",
					type: "application/octet-stream",
					content: "MZ not a real program",
				},
				{ filename: "page.html", type: "text/html", content: HOSTILE_PAGE },
				{ filename: "invoice.pdf", type: "text/html", content: HOSTILE_PAGE },
			],
		}),
	);
});

test("a plain file downloads from its link", async ({ page, app }) => {
	await app.signIn();
	await app.openMessage(SUBJECT);
	const started = page.waitForEvent("download");
	await page.getByRole("link", { name: /notes\.txt/ }).click();
	const download = await started;
	expect(download.suggestedFilename()).toBe("notes.txt");
	expect(readFileSync(await download.path(), "utf8")).toBe("some notes");
});

test("a file that can do harm is marked, explained, and downloaded only when asked for", async ({
	page,
	app,
}) => {
	await app.signIn();
	await app.openMessage(SUBJECT);

	// Three of the four are marked: the program, the page, and the page that calls itself a PDF.
	for (const name of ["setup.exe", "page.html", "invoice.pdf"]) {
		await expect(
			page.getByRole("button", { name: new RegExp(name.replace(".", "\\.")) }),
		).toBeVisible();
	}

	await page.getByRole("button", { name: /setup\.exe/ }).click();
	const dialog = page.getByRole("alertdialog");
	await expect(dialog.getByText("This file can do harm")).toBeVisible();
	await expect(dialog.getByText("This is a program.")).toBeVisible();

	// Reading the warning downloads nothing; neither does closing it.
	let downloads = 0;
	page.on("download", () => {
		downloads += 1;
	});
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toBeHidden();
	await page.waitForTimeout(500);
	expect(downloads).toBe(0);

	await page.getByRole("button", { name: /setup\.exe/ }).click();
	const started = page.waitForEvent("download");
	await page.getByRole("alertdialog").getByRole("button", { name: "Download anyway" }).click();
	const download = await started;
	expect(download.suggestedFilename()).toBe("setup.exe");
	expect(readFileSync(await download.path(), "utf8")).toBe("MZ not a real program");
	await expect(page.getByRole("alertdialog")).toBeHidden();
});

test("an attachment never opens as a page, whatever it contains and however it is asked for", async ({
	page,
	app,
}) => {
	await app.signIn();
	const mailbox = encodeURIComponent(app.account.mailbox);
	const list = (await (
		await page.request.get(`/api/v1/mailboxes/${mailbox}/emails?folder=inbox`)
	).json()) as {
		emails: { id: string; subject: string }[];
	};
	const emailId = list.emails.find((e) => e.subject === SUBJECT)?.id ?? "";
	const email = (await (
		await page.request.get(`/api/v1/mailboxes/${mailbox}/emails/${emailId}`)
	).json()) as {
		attachments: { id: string; filename: string }[];
	};
	const url = (name: string) =>
		`/api/v1/mailboxes/${mailbox}/emails/${emailId}/attachments/${email.attachments.find((a) => a.filename === name)?.id}`;

	// Typed into the address bar, a risky attachment is a refusal in JSON, not the file.
	for (const name of ["page.html", "invoice.pdf", "setup.exe"]) {
		const response = await page.goto(url(name));
		expect(response?.status(), name).toBe(409);
		expect(response?.headers()["content-type"], name).toContain("application/json");
		expect(await page.title(), name).not.toBe("pwned");
		expect(await page.locator("h1").count(), name).toBe(0);
	}

	// A plain one typed into the address bar is a download: the tab shows nothing of it.
	const started = page.waitForEvent("download");
	await page.goto(url("notes.txt")).catch(() => undefined);
	expect((await started).suggestedFilename()).toBe("notes.txt");

	// And when a risky one is handed over, it is bytes: the same file, with a type no browser runs.
	const handed = await page.request.post(`${url("page.html")}/download`, {
		headers: { origin: "http://localhost:4174" },
		data: { acknowledged: true },
	});
	expect(handed.status()).toBe(200);
	expect(handed.headers()["content-type"]).toBe("application/octet-stream");
	expect(handed.headers()["content-disposition"]).toMatch(/^attachment;/);
	expect(handed.headers()["content-security-policy"]).toContain("sandbox");
	expect(await handed.text()).toBe(HOSTILE_PAGE);

	expect((await app.seen()).messages).toEqual([]);
	expect(await app.contacted()).toEqual([]);
});

test("a line of the list is marked when its conversation carries files, and only then (#114)", async ({
	page,
	app,
}) => {
	await app.deliver(
		mime({
			subject: "Attachments: no file here",
			to: app.account.mailbox,
			html: "<p>Just words.</p>",
		}),
	);
	await app.signIn();
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);
	const line = (subject: string) =>
		page.locator("div.group").filter({ has: page.getByRole("button", { name: subject }) });
	const mark = (subject: string) => line(subject).getByRole("img", { name: "Has an attachment" });
	await expect(mark(SUBJECT)).toBeVisible();
	await expect(line("Attachments: no file here")).toBeVisible();
	await expect(mark("Attachments: no file here")).toHaveCount(0);
});

/**
 * A real PNG of one colour, made here so the test holds what the browser is given: a file of
 * `width` by `height` pixels, which the browser draws at that natural size.
 */
function png(width: number, height: number): Buffer {
	const chunk = (type: string, data: Buffer) => {
		const length = Buffer.alloc(4);
		length.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(body));
		return Buffer.concat([length, body, crc]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 2, 0, 0, 0], 8); // eight bits, colour, no interlace
	const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x60)]);
	const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", pixels),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

const PICTURES = "Attachments: two pictures and three other files";
const MISLABELLED = "Attachments: pictures that are not what they say";
const FIRST = png(2, 1);
const SECOND = png(3, 2);
/** Over 20 MiB, in lines of text: base64 would take the message over the 25 MiB it may be. */
const HUGE = `${"A".repeat(76)}\r\n`.repeat(Math.ceil((21 * 1024 * 1024) / 78));
const SVG_PICTURE =
	'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>parent.postMessage({pwned:true},"*")</script><rect width="40" height="40"/></svg>';

test.describe("pictures (ADR-0028)", () => {
	test.beforeAll(async () => {
		await deliverToRun(
			mime({
				subject: PICTURES,
				to: runAccount().mailbox,
				html: "<p>Two pictures, a drawing, a program and a very large picture.</p>",
				parts: [
					{ filename: "first.png", type: "image/png", content: FIRST },
					{ filename: "drawing.svg", type: "image/svg+xml", content: SVG_PICTURE },
					{ filename: "tool.exe", type: "application/octet-stream", content: "MZ not a program" },
					{ filename: "huge.png", type: "image/png", content: HUGE, encoding: "7bit" },
					{ filename: "second.png", type: "image/png", content: SECOND },
				],
			}),
		);
		await deliverToRun(
			mime({
				subject: MISLABELLED,
				to: runAccount().mailbox,
				html: "<p>Two files that call themselves pictures.</p>",
				parts: [
					{ filename: "logo.png", type: "image/png", content: SVG_PICTURE },
					{ filename: "page.png", type: "image/png", content: HOSTILE_PAGE },
				],
			}),
		);
	});

	/** Every request the page makes to an attachment route, from now on. */
	const attachmentRequests = (page: Page) => {
		const seen: string[] = [];
		page.on("request", (request) => {
			if (request.url().includes("/attachments/")) seen.push(new URL(request.url()).pathname);
		});
		return seen;
	};

	const drawnWidth = (page: Page) =>
		page
			.getByRole("dialog")
			.locator("img")
			.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : -1));

	test("the two plain pictures are shown and stepped through when asked, and the other three are chips as before", async ({
		page,
		app,
	}) => {
		await app.signIn();
		const fetched = attachmentRequests(page);
		await app.openMessage(PICTURES);
		await expect(page.getByRole("link", { name: /huge\.png/ })).toBeVisible();
		// Nothing is fetched when the message opens.
		expect(fetched).toEqual([]);

		// Show is offered for the two plain pictures and for nothing else.
		await expect(page.getByRole("button", { name: /^Show .+\.\w+$/ })).toHaveCount(2);
		await expect(page.getByRole("button", { name: "Show first.png" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Show second.png" })).toBeVisible();
		// The SVG and the program are marked as before, the large picture is a download link.
		await expect(page.getByRole("button", { name: /drawing\.svg/ })).toBeVisible();
		await expect(page.getByRole("button", { name: /tool\.exe/ })).toBeVisible();
		await expect(page.getByRole("link", { name: /drawing\.svg|tool\.exe/ })).toHaveCount(0);

		const opener = page.getByRole("button", { name: "Show first.png" });
		await opener.click();
		const dialog = page.getByRole("dialog");
		await expect(dialog.getByRole("img", { name: "first.png" })).toBeVisible();
		await expect.poll(() => drawnWidth(page)).toBe(2);
		await expect(dialog.locator("img")).toHaveAttribute("src", /^blob:/);
		await expect(dialog.getByText("1 of 2")).toBeVisible();
		expect(fetched.length, "only the picture asked for").toBe(1);

		// The arrow key steps, and the next picture is fetched when it is reached.
		await page.keyboard.press("ArrowRight");
		await expect(dialog.getByRole("img", { name: "second.png" })).toBeVisible();
		await expect.poll(() => drawnWidth(page)).toBe(3);
		await expect(dialog.getByText("2 of 2")).toBeVisible();
		expect(fetched.length).toBe(2);
		await dialog.getByRole("button", { name: "Previous" }).click();
		await expect(dialog.getByRole("img", { name: "first.png" })).toBeVisible();
		expect(fetched.length, "a picture already fetched is not fetched again").toBe(2);

		// Download goes the way the chip's goes: the same file, the same bytes.
		const started = page.waitForEvent("download");
		await dialog.getByRole("button", { name: "Download" }).click();
		const download = await started;
		expect(download.suggestedFilename()).toBe("first.png");
		expect(readFileSync(await download.path()).equals(FIRST)).toBe(true);
		const afterDownload = fetched.length;

		// Escape closes, and focus is back on the chip it was opened from.
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(opener).toBeFocused();
		// The chips show the pictures small, from the bytes already there.
		await expect(page.locator('a[download] img[src^="blob:"]')).toHaveCount(2);
		expect(fetched.length, "a small picture fetches nothing").toBe(afterDownload);

		expect((await app.seen()).messages).toEqual([]);
		expect(await app.contacted()).toEqual([]);
	});

	test("a file declared a picture whose bytes are an SVG or a page is not drawn", async ({
		page,
		app,
	}) => {
		await app.signIn();
		await app.openMessage(MISLABELLED);
		for (const name of ["logo.png", "page.png"]) {
			await page.getByRole("button", { name: `Show ${name}` }).click();
			const dialog = page.getByRole("dialog");
			await expect(dialog.getByText("This picture cannot be shown.")).toBeVisible();
			await expect(dialog.locator("img")).toHaveCount(0);
			await expect(dialog.getByRole("button", { name: "Download" })).toBeVisible();
			await dialog.getByRole("button", { name: "Close" }).click();
			await expect(dialog).toBeHidden();
			await expect(
				page.getByRole("link", { name: new RegExp(name.replace(".", "\\.")) }),
			).toBeVisible();
		}
		await expect(page.getByText("This picture cannot be shown.")).toHaveCount(2);
		await expect(page.locator('img[src^="blob:"]')).toHaveCount(0);
		expect(await page.title()).not.toBe("pwned");
		expect((await app.seen()).messages).toEqual([]);
		expect(await app.contacted()).toEqual([]);
	});

	test("in Spam no file offers Show", async ({ page, app }) => {
		const subject = "Attachments: a picture in Spam";
		await app.deliver(
			mime({
				subject,
				to: app.account.mailbox,
				html: "<p>A picture, in Spam.</p>",
				parts: [{ filename: "photo.png", type: "image/png", content: FIRST }],
			}),
		);
		await app.signIn();
		const mailbox = encodeURIComponent(app.account.mailbox);
		const list = (await (
			await page.request.get(`/api/v1/mailboxes/${mailbox}/emails?folder=inbox`)
		).json()) as { emails: { id: string; subject: string }[] };
		const emailId = list.emails.find((e) => e.subject === subject)?.id ?? "";
		const moved = await page.request.post(`/api/v1/mailboxes/${mailbox}/emails/${emailId}/move`, {
			headers: { origin: "http://localhost:4174" },
			data: { folderId: "spam" },
		});
		expect(moved.status()).toBe(200);

		const fetched = attachmentRequests(page);
		await page.goto(`/mailbox/${mailbox}/emails/spam`);
		await page.getByText(subject).first().click();
		await expect(page.locator('iframe[title="Email content"]').first()).toHaveAttribute(
			"data-sized",
			"true",
		);
		await expect(page.getByRole("link", { name: /photo\.png/ })).toBeVisible();
		await expect(page.getByRole("button", { name: /^Show .+\.\w+$/ })).toHaveCount(0);
		expect(fetched).toEqual([]);
	});
});
