// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: the text style a person's new messages start in (ADR-0043). It is chosen in General
 * settings from three fixed lists; a message written after it starts inside one block that
 * carries the chosen literal values, and leaves with it; with all three back to the default
 * there is no block; a draft opened again keeps the style it began in; the formatting bar's font
 * menu writes the table's fonts too. No font is fetched from anywhere, and the page's content
 * policy holds.
 *
 * The table, the block and reading it back are `test/unit/text-style.test.ts`; the editor,
 * the signature and the templates inside it `test/unit/text-style-editor.test.ts`; that the
 * Worker takes names only, `test/workerd/choices.test.ts`.
 */
import type { Page } from "@playwright/test";
import { choose, expect, test } from "./fixtures.ts";

const compose = (page: Page) => page.getByRole("region", { name: "Compose" });
const row = (page: Page, subject: string) => page.getByRole("button", { name: subject });

/** The block a message starts in for Serif, Large and Blue: the literal values, nothing else. */
const BLOCK =
	'<div data-text-style="" style="font-family: Georgia, &quot;Times New Roman&quot;, serif; font-size: 18px; color: #1565c0">';

/** The mailbox's message with this subject, as the API gives it to the signed-in person. */
async function stored(
	page: Page,
	mailbox: string,
	subject: string,
): Promise<{ id: string; body: string } | undefined> {
	const base = `/api/v1/mailboxes/${encodeURIComponent(mailbox)}`;
	for (const folder of ["scheduled", "sent", "draft"]) {
		const listed = (await (await page.request.get(`${base}/emails?folder=${folder}`)).json()) as {
			emails: { id: string; subject: string }[];
		};
		const found = listed.emails.find((email) => email.subject === subject);
		if (found) {
			return (await (await page.request.get(`${base}/emails/${found.id}`)).json()) as {
				id: string;
				body: string;
			};
		}
	}
	return undefined;
}

/** Chooses the text style in General settings, as a person does. */
async function chooseStyle(
	page: Page,
	mailbox: string,
	font: string,
	size: string,
	colour: string,
) {
	await page.goto(`/mailbox/${encodeURIComponent(mailbox)}/settings`);
	await choose(page.getByRole("combobox", { name: "Font", exact: true }), font);
	await choose(page.getByRole("combobox", { name: "Size", exact: true }), size);
	await choose(page.getByRole("combobox", { name: "Colour", exact: true }), colour);
}

/** Starts a new message with a recipient, a subject and a few words. */
async function write(page: Page, subject: string, words: string) {
	await page.getByRole("button", { name: "Compose" }).first().click();
	await compose(page).getByRole("combobox", { name: "To" }).fill("someone@elsewhere.test");
	await compose(page).getByLabel("Subject").fill(subject);
	await compose(page).locator(".ProseMirror").click();
	await page.keyboard.type(words);
}

test.beforeEach(async ({ page, app }) => {
	// The shared person's choices go back to the defaults: no text style.
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
});

test("a message written after a style is chosen is one block with the chosen literal values, and leaves with it", async ({
	page,
	app,
}) => {
	const mailbox = app.account.mailbox;
	await chooseStyle(page, mailbox, "Serif", "Large", "Blue");
	// The settings draw a line of sample text in the style, with the same literal values.
	const sample = page.getByText("This is how a new message begins.");
	await expect(sample).toHaveCSS("font-size", "18px");
	await expect(sample).toHaveCSS("color", "rgb(21, 101, 192)");

	await page.goto(`/mailbox/${encodeURIComponent(mailbox)}/emails/inbox`);
	await write(page, "Style: chosen and sent", "Words in the chosen style.");
	// What is seen while writing is what leaves: the words stand in the block.
	const block = compose(page).locator(".ProseMirror > [data-text-style]");
	await expect(block).toHaveCount(1);
	await expect(block).toContainText("Words in the chosen style.");
	await expect(block).toHaveCSS("font-size", "18px");

	// A click in the empty body below the first line, and what is typed then, stay in the block:
	// nothing written stands after it, where it would leave unstyled.
	const text = compose(page).locator(".ProseMirror");
	const box = await text.boundingBox();
	if (box === null) throw new Error("the body is not on the screen");
	await text.click({ position: { x: 40, y: box.height - 12 } });
	await page.keyboard.type(" Hello Ada, the notes for Friday are below.");
	await expect(block).toContainText("Hello Ada, the notes for Friday are below.");
	await expect(compose(page).locator(".ProseMirror > :not([data-text-style])")).toHaveCount(0);

	// The bar's font menu writes a font of the same table over part of it.
	await page.keyboard.type(" Fixed.");
	await page.keyboard.down("Shift");
	for (let step = 0; step < "Fixed.".length; step++) await page.keyboard.press("ArrowLeft");
	await page.keyboard.up("Shift");
	await compose(page).getByRole("button", { name: "Font", exact: true }).click();
	await page.getByRole("menuitem", { name: "Fixed width" }).click();

	await compose(page).getByRole("button", { name: "Send", exact: true }).click();
	await expect(compose(page)).toHaveCount(0);
	await expect
		.poll(async () => (await stored(page, mailbox, "Style: chosen and sent"))?.body ?? "")
		.toContain("Words in the chosen style.");
	const body = (await stored(page, mailbox, "Style: chosen and sent"))?.body ?? "";
	expect(body.startsWith(BLOCK), body).toBe(true);
	expect(body.match(/data-text-style/g)).toHaveLength(1);
	// Everything written is in the block: nothing of the person's stands after it.
	expect(body.endsWith("</div>"), body).toBe(true);
	expect(body).toContain("Hello Ada, the notes for Friday are below.");
	// A mark's style is written by the browser's CSS object, in its own form (ending in a
	// semicolon); the font is still the table's.
	expect(body).toMatch(
		/<span style="font-family: &quot;Courier New&quot;, Courier, monospace;?">Fixed\.<\/span>/,
	);
	// Nothing of the app's theme, and no font fetched from anywhere.
	expect(body).not.toMatch(/var\(|kumo|class=/);
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
	expect((await app.seen()).violations).toEqual([]);
});

test("with all three back to the default a message has no block", async ({ page, app }) => {
	const mailbox = app.account.mailbox;
	await chooseStyle(page, mailbox, "Wide", "Small", "Red");
	await page.getByRole("button", { name: "Back to the default style" }).click();
	for (const name of ["Font", "Size", "Colour"]) {
		await expect(page.getByRole("combobox", { name, exact: true })).toHaveText("Default");
	}
	await expect(page.getByRole("button", { name: "Back to the default style" })).toBeDisabled();

	await page.goto(`/mailbox/${encodeURIComponent(mailbox)}/emails/inbox`);
	await write(page, "Style: none at all", "Words in no style.");
	await expect(compose(page).locator("[data-text-style]")).toHaveCount(0);
	await compose(page).getByRole("button", { name: "Send", exact: true }).click();
	await expect(compose(page)).toHaveCount(0);
	await expect
		.poll(async () => (await stored(page, mailbox, "Style: none at all"))?.body ?? "")
		.toContain("Words in no style.");
	expect((await stored(page, mailbox, "Style: none at all"))?.body).not.toContain(
		"data-text-style",
	);
});

test("a draft opened again keeps the style it began in, whatever the choice says since", async ({
	page,
	app,
}) => {
	const mailbox = app.account.mailbox;
	await chooseStyle(page, mailbox, "Serif", "Large", "Blue");
	await page.goto(`/mailbox/${encodeURIComponent(mailbox)}/emails/inbox`);
	await write(page, "Style: a draft in its style", "Words kept as a draft.");
	await compose(page).getByRole("button", { name: "Save and close" }).click();
	await expect(compose(page)).toHaveCount(0);
	const draft = await stored(page, mailbox, "Style: a draft in its style");
	expect(draft?.body.startsWith(BLOCK), draft?.body).toBe(true);

	// The choice changes; the draft does not.
	await chooseStyle(page, mailbox, "Fixed width", "Huge", "Green");
	await page.goto(`/mailbox/${encodeURIComponent(mailbox)}/emails/draft`);
	await row(page, "Style: a draft in its style").click();
	await page.getByRole("button", { name: "Edit", exact: true }).first().click();
	const block = compose(page).locator(".ProseMirror > [data-text-style]");
	await expect(block).toHaveCount(1);
	await expect(block).toHaveAttribute(
		"style",
		'font-family: Georgia, "Times New Roman", serif; font-size: 18px; color: #1565c0',
	);
	await expect(block).toContainText("Words kept as a draft.");

	// A message begun now starts in the new style.
	await compose(page).getByRole("button", { name: "Discard" }).click();
	await expect(compose(page)).toHaveCount(0);
	await page.getByRole("button", { name: "Compose" }).first().click();
	await expect(compose(page).locator(".ProseMirror > [data-text-style]")).toHaveAttribute(
		"style",
		'font-family: "Courier New", Courier, monospace; font-size: 26px; color: #2e7d32',
	);
	await compose(page).getByRole("button", { name: "Discard" }).click();
});
