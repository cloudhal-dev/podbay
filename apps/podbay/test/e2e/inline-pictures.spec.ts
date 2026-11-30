// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a picture put into the text of a message (ADR-0044; boundary B2).
 *
 * - a picture pasted into the text is shown from bytes the window holds, the saved draft holds
 *   `cid:` only, and the message read back in Sent shows the picture in its text;
 * - a paste of markup with a remote picture contacts no host and says what was left out;
 * - an answer carries the earlier message's pictures after the quoted text, and one whose bytes
 *   are not its kind is not drawn and is named;
 * - nothing trips the page's content policy, and nothing leaves the machine.
 */
import type { Page } from "@playwright/test";
import { expect, mime, SENT_WITHIN, test } from "./fixtures.ts";
import { png } from "./png.ts";

const PICTURE = png(40, 30, [200, 40, 40]);
/**
 * A picture of the text, and not ProseMirror's own empty image beside an inline picture
 * (`img.ProseMirror-separator`), which the editor puts around one at the end of a line.
 */
const PICTURE_ONLY = "img:not(.ProseMirror-separator)";
const IN_TEXT = `.ProseMirror ${PICTURE_ONLY}`;

interface Shown {
	id: string;
	folder_id: string;
	body: string;
	attachments: { filename: string; mimetype: string; disposition?: string; content_id?: string }[];
}

/** A message of the mailbox with this subject in a place, as the API shows it. */
async function shown(page: Page, mailbox: string, folder: string, subject: string) {
	const base = `/api/v1/mailboxes/${encodeURIComponent(mailbox)}`;
	const listed = (await (await page.request.get(`${base}/emails?folder=${folder}`)).json()) as {
		emails: { id: string; subject: string }[];
	};
	const found = listed.emails.find((email) => email.subject === subject);
	if (found === undefined) return undefined;
	return (await (await page.request.get(`${base}/emails/${found.id}`)).json()) as Shown;
}

/** Pastes into the text as the browser does: a clipboard event the editor reads. */
async function paste(page: Page, data: { picture?: number[]; html?: string }) {
	await page
		.locator(".ProseMirror")
		.first()
		.evaluate((text, given) => {
			const clipboard = new DataTransfer();
			if (given.picture) {
				clipboard.items.add(
					new File([new Uint8Array(given.picture)], "image.png", { type: "image/png" }),
				);
			}
			if (given.html) clipboard.setData("text/html", given.html);
			text.dispatchEvent(
				new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
			);
		}, data);
}

async function write(page: Page, subject: string) {
	await page.getByRole("button", { name: "Compose" }).first().click();
	const compose = page.getByRole("region", { name: "Compose" });
	await compose.getByRole("combobox", { name: "To" }).fill("someone@elsewhere.test");
	await compose.getByLabel("Subject").fill(subject);
	await compose.locator(".ProseMirror").click();
	await page.keyboard.type("Look at this:");
	return compose;
}

/** Whether an image in the editor is drawn: loaded, with a size. */
const drawn = (page: Page) =>
	page
		.locator(IN_TEXT)
		.first()
		.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0);

test.beforeEach(async ({ page, app }) => {
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
});

test("a pasted picture is shown, saved as cid: only, sent as a part and read back in its text", async ({
	page,
	app,
}) => {
	const subject = `Pictures ${Date.now()}: pasted`;
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);
	const compose = await write(page, subject);
	await paste(page, { picture: [...PICTURE] });

	// It is shown where the cursor was, from bytes the window holds, never from an address.
	const inText = compose.locator(IN_TEXT);
	await expect(inText).toHaveCount(1);
	await expect(inText).toHaveAttribute("src", /^blob:/);
	await expect(inText).toHaveAttribute("alt", "Picture");
	await expect.poll(() => drawn(page)).toBe(true);

	// The saved draft holds cid: only: no blob:, no data:.
	await compose.getByRole("button", { name: "Save draft" }).click();
	await expect
		.poll(async () => (await shown(page, app.account.mailbox, "draft", subject))?.body ?? "")
		.toContain("cid:");
	const draft = (await shown(page, app.account.mailbox, "draft", subject)) as Shown;
	expect(draft.body).not.toContain("blob:");
	expect(draft.body).not.toContain("data:");
	const part = draft.attachments.find((one) => one.disposition === "inline");
	expect(part).toMatchObject({ mimetype: "image/png", filename: "Picture.png" });
	expect(draft.body).toContain(`cid:${part?.content_id}`);
	// A picture is not listed among the attached files.
	await expect(compose.getByRole("list", { name: "Attached files" })).toHaveCount(0);

	await compose.getByRole("button", { name: "Send", exact: true }).click();
	await expect(page.getByText("Message sent", { exact: true })).toBeVisible(SENT_WITHIN);

	// Read back in Sent: the picture is in the text, drawn from the message's own part.
	await page
		.getByRole("navigation", { name: "Folders" })
		.getByRole("link", { name: /Sent/ })
		.click();
	await page.getByText(subject, { exact: false }).first().click();
	const element = page.locator('iframe[title="Email content"]').first();
	await expect(element).toHaveAttribute("data-sized", "true");
	const frame = page.frameLocator('iframe[title="Email content"]').first();
	const inFrame = frame.locator("img").first();
	await expect(inFrame).toHaveAttribute("src", /^data:image\/png;base64,/);
	await expect
		.poll(() => inFrame.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth))
		.toBe(40);

	expect((await app.seen()).violations).toEqual([]);
	expect(app.watch.errors).toEqual([]);
	expect(await app.contacted()).toEqual([]);
});

test("pasted markup with a remote picture contacts no host, and the window says what was left out", async ({
	page,
	app,
}) => {
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);
	const compose = await write(page, `Pictures ${Date.now()}: remote`);
	await paste(page, {
		html: '<p>From the web</p><img src="https://pictures.example.test/tracker.png" alt="x"><p>after</p>',
	});

	await expect(compose.locator(".ProseMirror")).toContainText("From the web");
	await expect(compose.locator(IN_TEXT)).toHaveCount(0);
	await expect(compose.getByRole("list", { name: "Pictures that were left out" })).toContainText(
		"A picture from the web was left out",
	);

	// A file that is not a picture, pasted, is left out and offered to be attached instead.
	await page
		.locator(".ProseMirror")
		.first()
		.evaluate((text) => {
			const clipboard = new DataTransfer();
			clipboard.items.add(new File(["just words"], "notes.txt", { type: "text/plain" }));
			text.dispatchEvent(
				new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
			);
		});
	const left = compose.getByRole("list", { name: "Pictures that were left out" });
	await expect(left).toContainText("only a PNG, JPEG, GIF or WebP picture goes into the text");
	await left.getByRole("button", { name: "Attach it instead" }).click();
	await expect(compose.getByRole("list", { name: "Attached files" })).toContainText("notes.txt");

	expect((await app.seen()).violations).toEqual([]);
	expect(await app.contacted()).toEqual([]);
});

test("an answer carries the pictures of the text it answers, and one whose bytes lie is not drawn", async ({
	page,
	app,
}) => {
	const subject = `Pictures ${Date.now()}: answered`;
	await app.deliver(
		mime({
			subject,
			to: app.account.mailbox,
			html: '<p>Our harbour:</p><img src="cid:harbour@sender.test" alt="harbour"><img src="cid:lie@sender.test">',
			parts: [
				{
					filename: "harbour.png",
					type: "image/png",
					content: PICTURE,
					cid: "harbour@sender.test",
				},
				{
					filename: "lie.png",
					type: "image/png",
					content: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
					cid: "lie@sender.test",
				},
			],
		}),
	);
	await app.openMessage(subject);
	await page.getByRole("button", { name: "Reply", exact: true }).first().click();

	// The answer's text ends with the earlier picture, drawn from bytes checked by the window.
	const text = page.locator(".ProseMirror").first();
	await expect(text.locator(PICTURE_ONLY)).toHaveCount(1);
	await expect(text.locator(PICTURE_ONLY)).toHaveAttribute("alt", "harbour");
	await expect.poll(() => drawn(page)).toBe(true);
	// The SVG that said it was a PNG is not carried, and the window says so.
	await expect(page.getByRole("list", { name: "Pictures that were left out" })).toContainText(
		"lie.png was not carried over into the text",
	);

	expect((await app.seen()).violations).toEqual([]);
	expect(app.watch.dialogs).toEqual([]);
	expect(await app.contacted()).toEqual([]);
});
