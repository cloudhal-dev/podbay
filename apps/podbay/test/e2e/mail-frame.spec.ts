// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: what the mail frame does for an ordinary message (rules S4 and S5): remote images
 * only when the reader asks, for that message or, by the mailbox's list, for every message of
 * one sender outside Spam (ADR-0021); embedded images without a request, links that open outside
 * the app and tell the destination nothing.
 */
import { MAIL_FRAME_SANDBOX } from "../../../../modules/mail/shared/mail-frame.ts";
import { asOwner, expect, mime, test } from "./fixtures.ts";
import { png } from "./png.ts";

test("remote images stay out until the reader asks, and then only images load", async ({
	page,
	app,
}) => {
	const subject = "Frame: remote images";
	await app.deliver(
		mime({
			subject,
			to: app.account.mailbox,
			// Each resource has a host of its own, so the proxy's record says which ones were asked for.
			html: '<p>Newsletter</p><img src="https://one.images.test/a.png"><img src="https://two.images.test/b.png"><p style="background-image:url(https://styled.images.test/c.png)">styled</p><img src="http://plain-http.images.test/d.png">',
		}),
	);
	await app.signIn();
	await app.openMessage(subject);
	await expect(page.getByText("Remote images are hidden")).toBeVisible();
	await page.waitForTimeout(1000);
	expect(await app.contacted(), "before the reader asks").toEqual([]);

	await page.getByRole("button", { name: "Show images", exact: true }).click();
	await expect(page.getByText("Remote images are hidden")).toBeHidden();
	// The three https images are asked for. The plain-http one never is: the frame's policy
	// names `https:` only, so a message cannot make the browser send a request in the clear.
	await expect
		.poll(() => app.contacted(), { timeout: 10_000 })
		.toEqual(["one.images.test", "styled.images.test", "two.images.test"]);
	await page.waitForTimeout(500);
	expect(await app.contacted()).toEqual([
		"one.images.test",
		"styled.images.test",
		"two.images.test",
	]);
	// What the test could answer itself carried no Referer: the host learns nothing of the app.
	expect(app.watch.referers.filter((r) => r !== "")).toEqual([]);
});

// ── Remote images shown always for a sender (ADR-0021) ──────────────────

/** The sender these tests put on the list: no other test writes from it. */
const LISTED = "grace@listed.test";

/** A message from `from` with one remote picture on `host`. */
const fromSender = (from: string, subject: string, to: string, host: string) =>
	mime({
		subject,
		to,
		html: `<p>${subject}</p><img src="https://${host}/pixel.png" alt="">`,
	}).replace("From: Ada <ada@sender.test>", `From: ${from}`);

test.describe("images shown always for a sender", () => {
	test.afterEach(async ({ app }) => {
		// The list is the mailbox's, which the other tests share: what a test put on it comes off.
		const res = await asOwner(
			`/api/v1/mailboxes/${encodeURIComponent(app.account.mailbox)}/image-senders`,
			"DELETE",
			{ sender: LISTED },
		);
		expect([204, 404]).toContain(res.status);
	});

	test("after Always show, the sender's next message loads its images, and another sender's stays blocked", async ({
		page,
		app,
	}) => {
		const to = app.account.mailbox;
		await app.deliver(
			fromSender(`Grace <${LISTED}>`, "Always: the first", to, "first.listed.test"),
		);
		await app.deliver(
			fromSender(`Grace <${LISTED}>`, "Always: the second", to, "second.listed.test"),
		);
		await app.deliver(
			fromSender("Bo <bo@unlisted.test>", "Always: another", to, "other.unlisted.test"),
		);
		await app.signIn();

		await app.openMessage("Always: the first");
		await expect(page.getByText("Remote images are hidden")).toBeVisible();
		await page.waitForTimeout(1000);
		expect(await app.contacted(), "before the reader asks").toEqual([]);
		await page.getByRole("button", { name: "Always show images from this sender" }).click();
		await expect(page.getByText("Images from this sender are always shown.")).toBeVisible();
		await expect.poll(() => app.contacted(), { timeout: 10_000 }).toEqual(["first.listed.test"]);

		// The second message is shown with its images from the start: no "Show images" to press.
		await app.openMessage("Always: the second");
		await expect(page.getByText("Images from this sender are always shown.")).toBeVisible();
		await expect(page.getByRole("button", { name: "Show images" })).toHaveCount(0);
		await expect
			.poll(() => app.contacted(), { timeout: 10_000 })
			.toEqual(["first.listed.test", "second.listed.test"]);

		// Nothing changes for a sender who was not named.
		await app.openMessage("Always: another");
		await expect(page.getByText("Remote images are hidden")).toBeVisible();
		await page.waitForTimeout(1000);
		expect(await app.contacted(), "another sender").toEqual([
			"first.listed.test",
			"second.listed.test",
		]);
	});

	test("a listed sender's message in Spam loads nothing", async ({ page, app }) => {
		const box = encodeURIComponent(app.account.mailbox);
		const added = await asOwner(`/api/v1/mailboxes/${box}/image-senders`, "POST", {
			sender: LISTED,
		});
		expect(added.status).toBe(201);
		const subject = "Always: filed in Spam";
		await app.deliver(
			fromSender(`Grace <${LISTED}>`, subject, app.account.mailbox, "spam.listed.test"),
		);
		const inbox = (await (
			await asOwner(`/api/v1/mailboxes/${box}/emails?folder=inbox`, "GET", undefined)
		).json()) as { emails: { id: string; subject: string }[] };
		const message = inbox.emails.find((one) => one.subject === subject);
		expect(message, "the message arrived").toBeDefined();
		const moved = await asOwner(`/api/v1/mailboxes/${box}/emails/${message?.id}/move`, "POST", {
			folderId: "spam",
		});
		expect(moved.status).toBe(200);

		await app.signIn();
		await page.goto(`/mailbox/${box}/emails/spam`);
		await page.getByText(subject).first().click();
		const element = page.locator('iframe[title="Email content"]').first();
		await expect(element).toHaveAttribute("data-sized", "true");
		await expect(page.getByText("Remote images are hidden")).toBeVisible();
		await expect(page.getByText("Images from this sender are always shown.")).toHaveCount(0);
		// In Spam the list is not offered either: it would show nothing there.
		await expect(
			page.getByRole("button", { name: "Always show images from this sender" }),
		).toHaveCount(0);
		await page.waitForTimeout(1000);
		expect(await app.contacted(), "in Spam").toEqual([]);
	});
});

test("a remote picture in a style is offered however it is written, and a fixed box stays in the flow", async ({
	page,
	app,
}) => {
	const subject = "Frame: remote pictures in styles";
	await app.deliver(
		mime({
			subject,
			to: app.account.mailbox,
			// The spellings of #117 that a pattern on the text missed, each on a host of its own, and
			// a remote address that holds the letters data:, as the <img> case in frame-size.spec.ts.
			html: [
				"<p>The first line.</p>",
				'<p style="background-image:u\\72l(https://escaped.images.test/a.png)">escaped</p>',
				'<p style="background-image:image-set(&quot;https://set.images.test/b.png&quot; 1x)">set</p>',
				'<p style="background-image:url(https://meta.images.test/c.png?metadata:1)">metadata</p>',
				'<div class="box" style="POSITION:FIXED;top:0">box</div>',
			].join(""),
		}),
	);
	await app.signIn();
	const frame = await app.openMessage(subject);
	await expect(page.getByText("Remote images are hidden")).toBeVisible();
	await page.waitForTimeout(1000);
	expect(await app.contacted(), "before the reader asks").toEqual([]);
	expect(
		await frame.evaluate(
			() => getComputedStyle(document.querySelector(".box") as Element).position,
		),
	).toBe("relative");

	await page.getByRole("button", { name: "Show images", exact: true }).click();
	await expect(page.getByText("Remote images are hidden")).toBeHidden();
	await expect
		.poll(() => app.contacted(), { timeout: 10_000 })
		.toEqual(["escaped.images.test", "meta.images.test", "set.images.test"]);
});

test("a frame's mark is its own document's: a new document is unmarked until it stands at its size", async ({
	page,
	app,
}) => {
	const subject = "Frame: the mark of a document";
	await app.deliver(
		mime({
			subject,
			to: app.account.mailbox,
			html: '<p>Newsletter</p><img src="https://one.images.test/a.png">',
		}),
	);
	await app.signIn();
	// The first document is marked: openMessage waits for that.
	await app.openMessage(subject);
	// What happens to every frame element put on the page from now on, in order.
	await page.evaluate(() => {
		const marks: string[] = [];
		(window as unknown as { __marks: string[] }).__marks = marks;
		const old = new Set(document.querySelectorAll("iframe"));
		new MutationObserver((records) => {
			for (const record of records) {
				for (const node of record.addedNodes) {
					if (!(node instanceof HTMLIFrameElement) || old.has(node)) continue;
					marks.push(`inserted ${node.getAttribute("data-sized")}`);
				}
				const target = record.target;
				if (
					record.type === "attributes" &&
					target instanceof HTMLIFrameElement &&
					!old.has(target)
				) {
					marks.push(`marked ${target.getAttribute("data-sized")}`);
				}
			}
		}).observe(document.body, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ["data-sized"],
		});
	});
	// Showing the images is a new document, in a new frame element.
	await page.getByRole("button", { name: "Show images", exact: true }).click();
	await expect(page.locator('iframe[title="Email content"]')).toHaveAttribute("data-sized", "true");
	const marks = await page.evaluate(() => (window as unknown as { __marks: string[] }).__marks);
	// The new element comes unmarked and is marked later, by its own document. When that is, before
	// or after the frame's load event, is not part of the rule: the sizing script reports as soon as
	// it runs, and load waits for the document's pictures, which may be refused at once or late.
	expect(marks[0], marks.join(", ")).toBe("inserted null");
	expect(marks.indexOf("marked true"), marks.join(", ")).toBeGreaterThan(0);
});

test("an image the message embeds is shown without any request", async ({ page, app }) => {
	const subject = "Frame: embedded image";
	await app.deliver(
		mime({
			subject,
			to: app.account.mailbox,
			html: '<p>Our logo: <img id="logo" src="cid:logo@sender.test" alt="logo"></p>',
			parts: [
				{
					filename: "logo.png",
					type: "image/png",
					content: png(90, 30, [200, 30, 30]),
					cid: "logo@sender.test",
				},
			],
		}),
	);
	await app.signIn();
	await app.openMessage(subject);
	const image = page.frameLocator('iframe[title="Email content"]').locator("#logo");
	// The frame is replaced once the image has been fetched; the locator follows it.
	await expect(image).toHaveJSProperty("naturalWidth", 90);
	await expect(image).toHaveAttribute("src", /^data:image\/png;base64,/);
	expect(await app.contacted()).toEqual([]);
	// An embedded image is part of the message, not a file to download.
	await expect(page.getByText("logo.png")).toHaveCount(0);
});

test("a link opens outside the app, in a window that knows nothing of it", async ({
	page,
	context,
	app,
}) => {
	const subject = "Frame: links";
	await app.deliver(
		mime({
			subject,
			to: app.account.mailbox,
			html: '<p><a id="plain" href="https://canary.test/article">An article</a></p><p><a id="top" href="https://canary.test/takeover" target="_top">Aimed at the app</a></p>',
		}),
	);
	await app.signIn();
	await app.openMessage(subject);
	const frame = page.frameLocator('iframe[title="Email content"]');
	expect(await page.locator('iframe[title="Email content"]').getAttribute("sandbox")).toBe(
		MAIL_FRAME_SANDBOX,
	);

	// One click follows a link: the message is open once its frame stands at its size (#43).
	const follow = async (id: string) => {
		const opened = context.waitForEvent("page");
		await frame.locator(`#${id}`).click();
		return opened;
	};

	for (const id of ["plain", "top"]) {
		const popup = await follow(id);
		// The window is at the link's address once its navigation is committed. A load state is not
		// asked: the page there is the fixture's picture, and Firefox reports no DOMContentLoaded
		// for a picture's document (seen in CI on 2026-11-30: commit, load, networkidle, and that).
		await popup.waitForURL((url) => url.origin === "https://canary.test", { waitUntil: "commit" });
		expect(new URL(popup.url()).origin, id).toBe("https://canary.test");
		// The new window has no handle on the app, and it is an ordinary window, not a sandboxed one.
		expect(await popup.evaluate(() => window.opener === null), id).toBe(true);
		expect(await popup.evaluate(() => window.origin), id).toBe("https://canary.test");
		await popup.close();
		// The app stays where it was, also for the link that asked for the app's own window.
		expect(new URL(page.url()).pathname, id).toContain("/mailbox/");
	}
	expect(app.watch.referers.filter((r) => r !== "")).toEqual([]);
});

test("quoted text at the end of a reply is folded, and opens without leaving the frame", async ({
	page,
	app,
}) => {
	await app.signIn();
	await app.deliver(
		mime({
			subject: "Frame: folded quote",
			to: app.account.mailbox,
			html: `<p>My answer is above the fold.</p><blockquote>${"<p>An old line of the earlier message.</p>".repeat(12)}</blockquote>`,
		}),
	);
	const frame = await app.openMessage("Frame: folded quote");
	await expect(frame.getByText("My answer is above the fold.")).toBeVisible();
	const quoted = frame.getByText("An old line of the earlier message.").first();
	await expect(quoted).toBeHidden();

	// The frame is as tall as the message, and opening the fold makes it as tall as the message
	// now is: nothing is cut off and nothing scrolls inside it.
	const element = page.locator('iframe[title="Email content"]');
	const before = (await element.boundingBox())?.height ?? 0;
	// One click opens it: the message is open once its frame stands at its size (#43).
	await frame.getByText("Show quoted text").click();
	await expect(quoted).toBeVisible();
	await expect
		.poll(async () => (await element.boundingBox())?.height ?? 0)
		.toBeGreaterThan(before + 100);
	expect(await app.frameViolations(frame)).toEqual([]);
	expect(app.watch.errors).toEqual([]);
});

test("a long message is shown whole: the conversation scrolls, not the message inside it", async ({
	page,
	app,
}) => {
	await app.signIn();
	await app.deliver(
		mime({
			subject: "Frame: a long message",
			to: app.account.mailbox,
			html: "<p>A line of a long message.</p>".repeat(60),
		}),
	);
	await app.openMessage("Frame: a long message");
	const element = page.locator('iframe[title="Email content"]');
	await expect.poll(async () => (await element.boundingBox())?.height ?? 0).toBeGreaterThan(1000);
	// Reply sits under the whole message.
	await page.getByRole("button", { name: "Reply", exact: true }).scrollIntoViewIfNeeded();
	await expect(page.getByRole("button", { name: "Reply", exact: true })).toBeVisible();
});
