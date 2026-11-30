// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a recipient's name travels beside the address (ADR-0024). A person types
 * "Name <address>" in To; the chip shows the name and the whole address, the message leaves
 * with it, its details show it, and the next time an address is written the completion offers
 * the name beside the whole address. The test forgets the address it taught the mailbox, so the
 * other tests, which share the mailbox, see what they saw before.
 */
import { BASE, expect, SENT_WITHIN, test } from "./fixtures.ts";

test.beforeEach(async ({ page, app }) => {
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
});

test('a name typed as "Name <address>" stands beside the whole address in the chip, leaves with the message, and is offered by the completion next time', async ({
	page,
	app,
}) => {
	const stamp = Date.now();
	const address = `zeynep-${stamp}@named.test`;
	const name = `Zeynep Named ${stamp}`;
	const subject = `Named ${stamp}`;
	const base = `/mailbox/${encodeURIComponent(app.account.mailbox)}`;
	const known = `/api/v1/mailboxes/${encodeURIComponent(app.account.mailbox)}/known-addresses`;
	const knownNow = async () =>
		(
			(await (await page.request.get(`${known}?q=${encodeURIComponent(address)}`)).json()) as {
				addresses: { id: string; address: string; name: string | null }[];
			}
		).addresses;

	try {
		await page.goto(`${base}/emails/inbox`);
		await page.getByRole("button", { name: "Compose" }).click();
		const compose = page.getByRole("region", { name: "Compose" });
		const to = compose.getByRole("combobox", { name: "To" });
		await to.pressSequentially(`${name} <${address}>,`);

		// The chip is the address, with the name beside it: never the name in its place.
		const remove = compose.getByRole("button", { name: `Remove ${address}` });
		await expect(remove).toBeVisible();
		const chip = remove.locator("..");
		await expect(chip).toContainText(name);
		await expect(chip).toContainText(address);
		await expect(to).toHaveValue("");

		await compose.getByLabel("Subject").fill(subject);
		await compose.locator(".ProseMirror").click();
		await page.keyboard.type("Hello with a name.");
		await compose.getByRole("button", { name: "Send", exact: true }).click();
		await expect(page.getByText("Message sent")).toBeVisible(SENT_WITHIN);

		// The mailbox learned the name the message gave the address.
		await expect.poll(knownNow).toMatchObject([{ address, name }]);

		// The sent message's details show the name it was given, beside the whole address.
		await page.goto(`${base}/emails/sent`);
		await page.getByRole("button", { name: new RegExp(subject) }).click();
		await page.getByRole("button", { name: "Show details" }).first().click();
		await expect(page.getByText(`${name} <${address}>`)).toBeVisible();

		// The next time, typing the name offers it, with the whole address; taking it makes the
		// same chip.
		await page.getByRole("button", { name: "Compose" }).click();
		await to.pressSequentially(`Zeynep Named ${stamp}`.slice(0, 12));
		const offered = compose.getByRole("listbox", { name: "Addresses" });
		const suggestion = offered.getByRole("option", { name: new RegExp(address) });
		await expect(suggestion).toBeVisible();
		await expect(suggestion).toContainText(name);
		await expect(suggestion).toContainText(address);
		await to.press("Enter");
		await expect(remove).toBeVisible();
		await expect(remove.locator("..")).toContainText(name);
		await expect(page.getByText("Message sent")).toHaveCount(0);
		await compose.getByRole("button", { name: "Discard" }).click();

		expect(await app.contacted()).toEqual([]);
		expect(app.watch.errors).toEqual([]);
		expect(app.watch.dialogs).toEqual([]);
	} finally {
		// The address this test taught the mailbox is forgotten again.
		for (const one of await knownNow()) {
			await page.request.delete(`${known}/${one.id}`, { headers: { origin: BASE } });
		}
	}
});
