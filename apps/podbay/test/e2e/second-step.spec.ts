// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: owners and administrators must have the authenticator app (ADR-0041). An administrator
 * without it is led to the one page where they can set it up and offered nothing else but
 * signing out; in a grace the list of mailboxes says until when; once the app is on they read
 * mail, and the page does not offer to turn it off.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { asOwner, expect, RUN_STATE, test } from "./fixtures.ts";
import { totp } from "./session.ts";

const root = fileURLToPath(new URL("../../../..", import.meta.url));

/** One statement on the run's accounts database, as the operator would run it. */
function onTheIndex(sql: string): void {
	execFileSync(
		"pnpm",
		[
			"exec",
			"wrangler",
			"d1",
			"execute",
			"DB",
			"--local",
			"--persist-to",
			RUN_STATE,
			"--command",
			sql,
		],
		{
			cwd: root,
			stdio: "ignore",
			env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
		},
	);
}

test("an administrator without the authenticator app is led to set it up, and can then read mail", async ({
	page,
	app,
}) => {
	test.setTimeout(150_000);
	const stamp = Date.now();
	const person = { email: `avery-${stamp}@example.com`, password: `a passphrase ${stamp} long` };

	await test.step("the owner invites an administrator, who accepts with a password", async () => {
		const invited = await asOwner("/api/v1/invitations", "POST", {
			email: person.email,
			role: "admin",
		});
		expect(invited.status).toBe(201);
		const { link } = (await invited.json()) as { link: string };
		await page.goto(link);
		await page.getByLabel("Your name").fill("Avery Admin");
		await page.getByLabel("Password").fill(person.password);
		await page.getByRole("button", { name: "Create account" }).click();
	});

	await test.step("they are led to the authenticator app, and offered nothing else but signing out", async () => {
		await expect(page).toHaveURL(/\/account\/security$/);
		await expect(
			page.getByText("Owners and administrators must have an authenticator app, so that", {
				exact: false,
			}),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Set up an authenticator app" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
		await expect(page.getByRole("link", { name: "Mailboxes" })).toHaveCount(0);
		await expect(page.getByRole("navigation", { name: "Account" })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Your account" })).toHaveCount(0);
		await expect(page.getByRole("heading", { name: "Passkeys" })).toHaveCount(0);
		// Going anywhere else leads back.
		await page.goto("/");
		await expect(page).toHaveURL(/\/account\/security$/);
	});

	await test.step("in a grace, the list of mailboxes says until when and leads to the page", async () => {
		const until = new Date(Date.now() + 3 * 86_400_000).toISOString();
		onTheIndex(
			`insert into "second_step_grace" ("user_id", "until") select "id", '${until}' from "user" where "email" = '${person.email}'`,
		);
		await page.goto("/");
		await expect(page.getByRole("heading", { name: "Mailboxes", exact: true })).toBeVisible();
		const line = page.getByRole("status").filter({ hasText: "must have an authenticator app" });
		await expect(line).toBeVisible();
		await line.getByRole("link", { name: "Set it up now" }).click();
		await expect(page).toHaveURL(/\/account\/security\?open=app$/);
		// Not held: the whole page, with the line that is missing open.
		await expect(page.getByRole("heading", { name: "Passkeys" })).toBeVisible();
	});

	await test.step("they set it up, and the page does not offer to turn it off", async () => {
		await page.getByLabel("Your password").first().fill(person.password);
		await page.getByRole("button", { name: "Set up an authenticator app" }).click();
		const secret =
			(await page
				.locator("code")
				.filter({ hasText: /^[A-Z2-7]{16,}$/ })
				.textContent()) ?? "";
		await page.getByLabel("Code from the app").fill(totp(secret));
		await page.getByRole("button", { name: "Turn on" }).click();
		await expect(page.getByText("Save these recovery codes")).toBeVisible();
		await page.getByRole("button", { name: "I have saved them" }).click();
		await expect(page.getByText("On", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Turn off" })).toHaveCount(0);
		await expect(
			page.getByText("Owners and administrators keep the authenticator app on."),
		).toBeVisible();
	});

	await test.step("they read the mailbox the owner shares with them", async () => {
		const shared = await asOwner(
			`/api/v1/mailboxes/${encodeURIComponent(app.account.mailbox)}/members`,
			"POST",
			{ email: person.email, role: "reader" },
		);
		expect(shared.status).toBe(201);
		await page.goto("/");
		await expect(page.getByRole("status").filter({ hasText: "authenticator app" })).toHaveCount(0);
		await page.getByText(app.account.mailbox).first().click();
		await expect(page).toHaveURL(/\/emails\/inbox/);
	});

	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});
