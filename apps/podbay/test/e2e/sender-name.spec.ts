// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a sender's name is shown beside the address and never instead of it (ADR-0033,
 * decisions 5 and 6; boundary B2). The list shows the name with the whole address in the line's
 * name and tooltip; the open message shows the name and the address, on a phone too; a name
 * shaped like an address shows the address alone; markup in a name is never drawn and asks for
 * nothing. Written with the change; not run on the machine it was written on.
 */
import { expect, mime, test } from "./fixtures.ts";

/** A text as a pattern that matches it and nothing else: every character a pattern reads is escaped. */
const literally = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");

/** A message whose From is `from`, written as the sender's program wrote it. */
const from = (sender: string, subject: string, to: string) =>
	mime({ subject, to, text: `${subject}.` }).replace(
		"From: Ada <ada@sender.test>",
		`From: ${sender}`,
	);

test("the list shows the name, with the whole address in the line's name and tooltip", async ({
	page,
	app,
}) => {
	const stamp = Date.now();
	const address = `ilse-${stamp}@northwind.test`;
	const subject = `Named in the list ${stamp}`;
	await app.deliver(from(`"Ilse Brandt" <${address}>`, subject, app.account.mailbox));
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);

	const line = page.getByRole("button", { name: new RegExp(subject) });
	await expect(line).toBeVisible();
	await expect(line).toContainText("Ilse Brandt");
	// The address is not shown on the line, but the line's name and tooltip always carry it.
	await expect(line).toHaveAccessibleName(new RegExp(literally(address)));
	await expect(line.locator(`[title="${address}"]`)).toContainText("Ilse Brandt");
	expect(await app.contacted()).toEqual([]);
});

test("the open message shows the name and the whole address, on a phone as well", async ({
	page,
	app,
}) => {
	const stamp = Date.now();
	const address = `ilse-open-${stamp}@northwind.test`;
	const subject = `Named and open ${stamp}`;
	await app.deliver(from(`Ilse Brandt <${address}>`, subject, app.account.mailbox));
	await app.signIn();

	for (const size of [
		{ width: 1280, height: 800 },
		{ width: 375, height: 812 },
	]) {
		await page.setViewportSize(size);
		await app.openMessage(subject);
		const head = page.getByRole("button", { name: `About the sender ${address}` });
		await expect(head, `${size.width}`).toHaveText("Ilse Brandt");
		const shown = page.locator("[data-sender-address]").first();
		await expect(shown, `${size.width}`).toHaveText(address);
		await expect(shown, `${size.width}`).toBeInViewport({ ratio: 1 });
		await page.getByRole("button", { name: "Show details" }).first().click();
		// The name's direction is isolated (U+2068 … U+2069), so it cannot reorder the address.
		await expect(page.getByText(`⁨Ilse Brandt⁩ <${address}>`)).toBeVisible();
	}
	expect(await app.contacted()).toEqual([]);
});

test("a name shaped like an address shows the address alone", async ({ page, app }) => {
	const stamp = Date.now();
	const address = `real-${stamp}@stranger.test`;
	const subject = `Looks like a bank ${stamp}`;
	await app.deliver(from(`"billing@yourbank.example" <${address}>`, subject, app.account.mailbox));
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);
	const line = page.getByRole("button", { name: new RegExp(subject) });
	await expect(line).toContainText(`real-${stamp}`);
	await expect(line).not.toContainText("yourbank");

	await app.openMessage(subject);
	await expect(page.getByRole("button", { name: `About the sender ${address}` })).toHaveText(
		address,
	);
	await expect(page.locator("[data-sender-address]")).toHaveCount(0);
	await expect(page.getByText("billing@yourbank.example")).toHaveCount(0);
});

test("markup in a name is never drawn and asks for nothing: the address is shown alone", async ({
	page,
	app,
}) => {
	const stamp = Date.now();
	const address = `markup-${stamp}@stranger.test`;
	const subject = `Markup in a name ${stamp}`;
	await app.deliver(
		from(
			`"<b>Bold</b> <img src=https://name.images.test/x.png>" <${address}>`,
			subject,
			app.account.mailbox,
		),
	);
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);
	const line = page.getByRole("button", { name: new RegExp(subject) });
	await expect(line).toContainText(`markup-${stamp}`);
	await app.openMessage(subject);
	await expect(page.getByRole("button", { name: `About the sender ${address}` })).toHaveText(
		address,
	);
	// No element of the name reached the page, as markup or as text.
	await expect(page.locator("img[src*='name.images.test']")).toHaveCount(0);
	await expect(page.getByText("Bold", { exact: true })).toHaveCount(0);
	await expect(page.getByText("<b>Bold</b>")).toHaveCount(0);
	await page.waitForTimeout(1000);
	expect(await app.contacted()).toEqual([]);
});
