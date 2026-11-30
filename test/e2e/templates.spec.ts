// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a person's templates (ADR-0025), as a person meets them.
 *
 * - what is written is saved as a template from the Templates menu of the writing window, with
 *   a name asked in the app's own dialog, and without the signature or a picture that is
 *   `data:`;
 * - a new message has it put in at the cursor from the same menu, beside what is written there;
 * - the Templates tab of the settings renames it in the app's own dialog and deletes it after
 *   the app's own question; a deleted template is offered no more.
 *
 * Who may reach a template, and the limits, are proven in the Workers runtime
 * (test/workerd/templates.test.ts); what is put in is cleaned, in test/unit/templates.test.ts.
 */
import { asOwner, expect, test } from "./fixtures.ts";

const PATH = "/api/v1/me/templates";

/** Deletes the run owner's templates whose name begins with `prefix`, so a retry starts clean. */
async function deleteTemplates(prefix: string) {
	const res = await asOwner(PATH, "GET", undefined);
	expect(res.status, "listing the templates").toBe(200);
	const { templates } = (await res.json()) as { templates: { id: string; name: string }[] };
	for (const one of templates.filter((template) => template.name.startsWith(prefix))) {
		const gone = await asOwner(`${PATH}/${one.id}`, "DELETE", undefined);
		expect([204, 404], "deleting a template of these tests").toContain(gone.status);
	}
}

test.beforeEach(async ({ page, app }) => {
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
});

test("what is written is saved as a template, put into a new message, renamed and deleted", async ({
	page,
	app,
}) => {
	const prefix = `Behaviour: template ${Date.now().toString(36)}`;
	const name = `${prefix} answer`;
	const renamed = `${prefix} renamed`;
	const mailbox = encodeURIComponent(app.account.mailbox);
	try {
		// Written in a new message and saved as a template.
		await page.goto(`/mailbox/${mailbox}/emails/inbox`);
		await page.getByRole("button", { name: "Compose" }).first().click();
		const compose = page.getByRole("region", { name: "Compose" });
		const text = compose.locator(".ProseMirror");
		await text.click();
		await page.keyboard.type("Thank you for your order. It leaves our store tomorrow.");
		await compose.getByRole("button", { name: "Templates", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save as template" }).click();
		const naming = page.getByRole("dialog", { name: "Save as template" });
		// The name takes the focus: what is typed goes into it, not into the message behind it.
		const nameField = naming.getByLabel("Name of the template");
		await expect(nameField).toBeFocused();
		await page.keyboard.type(name);
		await expect(nameField).toHaveValue(name);
		await expect(text).not.toContainText(name);
		await naming.getByRole("button", { name: "Save template" }).click();
		await expect(page.getByText("Template saved")).toBeVisible();
		await expect(naming).toHaveCount(0);
		// Saving it neither sent the message nor closed the window.
		await expect(compose).toBeVisible();
		await compose.getByRole("button", { name: "Discard" }).click();
		await expect(compose).toHaveCount(0);

		// What was stored is the words, and nothing else.
		const stored = (await (await asOwner(PATH, "GET", undefined)).json()) as {
			templates: { id: string; name: string }[];
		};
		const saved = stored.templates.find((template) => template.name === name);
		expect(saved, "the template is stored with its name").toBeDefined();
		const one = (await (await asOwner(`${PATH}/${saved?.id}`, "GET", undefined)).json()) as {
			html: string;
		};
		expect(one.html).toContain("Thank you for your order. It leaves our store tomorrow.");
		expect(one.html).not.toContain("data-signature");
		expect(one.html).not.toContain("data:");

		// Put into a new message at the cursor, after what is written there.
		await page.getByRole("button", { name: "Compose" }).first().click();
		await expect(compose).toBeVisible();
		await text.click();
		await page.keyboard.type("Dear Ada, ");
		await compose.getByRole("button", { name: "Templates", exact: true }).click();
		await page.getByRole("menuitem", { name, exact: true }).click();
		await expect(text).toContainText("Thank you for your order. It leaves our store tomorrow.");
		await expect(text).toContainText("Dear Ada,");
		const order = await text.evaluate((root) => {
			const all = root.textContent ?? "";
			return all.indexOf("Dear Ada,") < all.indexOf("Thank you for your order.");
		});
		expect(order, "the template comes after the words written before it").toBe(true);
		await compose.getByRole("button", { name: "Discard" }).click();
		await expect(compose).toHaveCount(0);

		// Renamed in the settings, in the app's own dialog.
		await page.goto(`/mailbox/${mailbox}/settings?tab=templates`);
		const list = page.getByRole("list", { name: "Templates" });
		await expect(list.getByText(name, { exact: true })).toBeVisible();
		await list.getByRole("button", { name: `Rename ${name}` }).click();
		const renaming = page.getByRole("dialog", { name: "Rename the template" });
		await expect(renaming.getByLabel("Name of the template")).toHaveValue(name);
		await expect(renaming.getByLabel("Name of the template")).toBeFocused();
		await renaming.getByLabel("Name of the template").fill(renamed);
		await renaming.getByRole("button", { name: "Rename", exact: true }).click();
		await expect(page.getByText("Template renamed")).toBeVisible();
		await expect(list.getByText(renamed, { exact: true })).toBeVisible();
		await expect(list.getByText(name, { exact: true })).toHaveCount(0);

		// Deleted after the app's own question.
		await list.getByRole("button", { name: `Delete ${renamed}` }).click();
		const question = page.getByRole("alertdialog", {
			name: `Delete the template ${renamed}?`,
		});
		await question.getByRole("button", { name: "Delete template" }).click();
		await expect(page.getByText("Template deleted")).toBeVisible();
		await expect(page.getByText(renamed, { exact: true })).toHaveCount(0);

		// A deleted template is not offered in the writing window.
		await page.goto(`/mailbox/${mailbox}/emails/inbox`);
		await page.getByRole("button", { name: "Compose" }).first().click();
		await compose.getByRole("button", { name: "Templates", exact: true }).click();
		await expect(page.getByRole("menuitem", { name: "Save as template" })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: renamed })).toHaveCount(0);
		await page.keyboard.press("Escape");
		await compose.getByRole("button", { name: "Discard" }).click();
	} finally {
		await deleteTemplates(prefix);
	}
});
