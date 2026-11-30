// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a mailbox answers to more than one address (ADR-0036). Whoever manages the instance
 * gives a mailbox an alias on the mailbox's page of the administration area, which says what the
 * instance was told and has seen of each address and never that one works; mail delivered to
 * the alias is in the mailbox; the writing window has a From menu of the mailbox's addresses,
 * and only those, once there is more than one; taking the alias asks first, and the record of
 * the mailbox says both changes.
 */
import { BASE, choose, expect, makeMailbox, test } from "./fixtures.ts";

test("an alias is given in the administration area, receives mail, and is written from", async ({
	page,
	app,
}) => {
	// The run's one session, kept fresh enough for a change that needs fresh proof (session.ts).
	await app.signIn();
	const stamp = Date.now();
	const mailbox = await makeMailbox(page, `aliased-${stamp}@example.com`, "Aliased");
	const alias = `alias-${stamp}@example.com`;

	await page.goto(`/admin/mailboxes/${encodeURIComponent(mailbox)}?tab=addresses`);
	await expect(page.getByRole("heading", { name: "Addresses", exact: true })).toBeVisible();
	const list = page.getByRole("list").filter({ hasText: mailbox }).first();
	await expect(list).toContainText("Own address");
	// What the instance was told, and nothing it cannot know.
	await expect(page.getByText(/works|verified|owned/i)).toHaveCount(0);

	await page.getByRole("textbox", { name: "Address", exact: true }).fill(alias);
	await page.getByRole("button", { name: "Add", exact: true }).click();
	await expect(page.getByText("Address added")).toBeVisible();
	const line = page.getByRole("listitem").filter({ hasText: alias }).first();
	await expect(line).toContainText("Its domain is one this instance was set up to take mail for.");
	await expect(line).toContainText("Mail reaches it only once the platform sends it to Podbay");

	// Mail for the alias arrives in the mailbox, by its envelope.
	const subject = `For the alias ${stamp}`;
	const delivered = await fetch(
		`${BASE}/cdn-cgi/local/email?from=ada@sender.test&to=${encodeURIComponent(alias)}`,
		{
			method: "POST",
			body: [
				"From: Ada <ada@sender.test>",
				`To: ${alias}`,
				`Subject: ${subject}`,
				"MIME-Version: 1.0",
				"Content-Type: text/plain; charset=utf-8",
				"",
				"Hello",
				"",
			].join("\r\n"),
		},
	);
	expect(delivered.status).toBe(200);
	await page.goto(`/mailbox/${encodeURIComponent(mailbox)}/emails/inbox`);
	await expect(page.getByText(subject)).toBeVisible({ timeout: 30_000 });

	// The message says which address it came to, and an answer starts from it (decisions 5, 8).
	await page.getByText(subject).click();
	await page.getByRole("button", { name: "Show details" }).first().click();
	const details = page.locator("dl").filter({ hasText: "Sent to" });
	await expect(details).toContainText(alias);
	await page.getByRole("button", { name: "Reply", exact: true }).first().click();
	await expect(page.getByRole("combobox", { name: "From" })).toHaveText(alias);
	await page.goto(`/mailbox/${encodeURIComponent(mailbox)}/emails/inbox`);

	// The writing window offers the mailbox's addresses, and only those.
	await page.getByRole("button", { name: "Compose" }).first().click();
	const compose = page.getByRole("region", { name: "Compose" });
	const from = compose.getByRole("combobox", { name: "From" });
	await expect(from).toHaveText(mailbox);
	await from.click();
	await expect(page.getByRole("listbox").getByRole("option")).toHaveText([mailbox, alias]);
	await page.keyboard.press("Escape");
	await choose(from, alias);
	await compose.getByRole("combobox", { name: "To" }).fill("someone@elsewhere.test");
	await compose.getByLabel("Subject").fill(`From the alias ${stamp}`);
	await compose.locator(".ProseMirror").click();
	await page.keyboard.type("Written from the alias.");
	await compose.getByRole("button", { name: "Send", exact: true }).click();
	await expect(page.getByText("Sending…")).toBeVisible();

	// Taking it asks first, and the record says both changes.
	await page.goto(`/admin/mailboxes/${encodeURIComponent(mailbox)}?tab=addresses`);
	await page
		.getByRole("listitem")
		.filter({ hasText: alias })
		.first()
		.getByRole("button", { name: "Remove" })
		.click();
	const asking = page.getByRole("alertdialog", { name: `Take ${alias} from this mailbox?` });
	await asking.getByRole("button", { name: "Take the address" }).click();
	await expect(page.getByRole("listitem").filter({ hasText: alias })).toHaveCount(0);
	await page.getByRole("tab", { name: "History" }).click();
	await expect(page.getByText(`gave this mailbox the address ${alias}`)).toBeVisible();
	await expect(page.getByText(`took the address ${alias} from this mailbox`)).toBeVisible();

	// With one address again, the writing window has no From menu.
	await page.goto(`/mailbox/${encodeURIComponent(mailbox)}/emails/inbox`);
	await page.getByRole("button", { name: "Compose" }).first().click();
	await expect(
		page.getByRole("region", { name: "Compose" }).getByRole("combobox", { name: "From" }),
	).toHaveCount(0);
	expect(await app.contacted()).toEqual([]);
});
