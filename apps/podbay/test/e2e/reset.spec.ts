// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a recovery address outside Podbay and a link mailed there (ADR-0042). A person gives
 * an address and is asked for the code mailed to it; "Forgot your password?" answers the same
 * whatever is asked; a link lands on its page, its token is taken out of the address at once and
 * never sent in a request line, and it sets a new password once.
 *
 * The local send binding only logs what it is given, so the code and the link are not read from
 * a mail: the link of the last test is made on the accounts database with a token of the test's,
 * of which only the digest is written, as the Worker writes it.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { asOwner, expect, RUN_STATE, test } from "./fixtures.ts";

const root = fileURLToPath(new URL("../../../..", import.meta.url));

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

/** A member of the instance of the test's own, signed in on `page`. */
async function aMember(page: Page, stamp: number) {
	const person = { email: `rae-${stamp}@example.com`, password: `a passphrase ${stamp} long` };
	const invited = await asOwner("/api/v1/invitations", "POST", {
		email: person.email,
		role: "member",
	});
	expect(invited.status).toBe(201);
	const { link } = (await invited.json()) as { link: string };
	await page.goto(link);
	await page.getByLabel("Your name").fill("Rae");
	await page.getByLabel("Password").fill(person.password);
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page.getByText(`Signed in as ${person.email}`)).toBeVisible();
	return person;
}

test("a person gives a recovery address and is asked for the code mailed to it", async ({
	page,
	app,
}) => {
	const stamp = Date.now();
	await aMember(page, stamp);
	await page.goto("/account/security?open=recovery");
	const section = page.locator("section").filter({ hasText: "Recovery address" });
	// An address of the instance's own domain is refused: a recovery address is outside Podbay.
	await section.getByLabel("An address outside Podbay").fill(`inside-${stamp}@example.com`);
	await section.getByRole("button", { name: "Mail a code" }).click();
	await expect(section.getByRole("alert")).toContainText("must be outside Podbay");

	await section.getByLabel("An address outside Podbay").fill(`rae-${stamp}@elsewhere.test`);
	await section.getByRole("button", { name: "Mail a code" }).click();
	await expect(section.getByText(`rae-${stamp}@elsewhere.test`)).toBeVisible();
	await expect(section.getByText("Not proved", { exact: true })).toBeVisible();
	await expect(section.getByText("Not proved yet.", { exact: false })).toBeVisible();
	// A wrong code is said in the app's words and proves nothing.
	await section.getByLabel("Code from the mail").fill("00000000");
	await section.getByRole("button", { name: "Prove" }).click();
	await expect(section.getByRole("alert")).toContainText("That code is not right");
	await expect(section.getByText("Proved", { exact: true })).toHaveCount(0);

	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("asking for a link answers the same whatever is asked, and says where to look", async ({
	page,
	app,
}) => {
	const answers: string[] = [];
	page.on("response", async (res) => {
		if (res.url().endsWith("/api/reset/request"))
			answers.push(`${res.status()} ${await res.text()}`);
	});
	for (const email of [app.account.email, `nobody-${Date.now()}@example.com`]) {
		await page.goto("/sign-in");
		await page.getByRole("link", { name: "Forgot your password?" }).click();
		await page.getByLabel("Email").fill(email);
		await page.getByRole("button", { name: "Mail me a link" }).click();
		await expect(page.getByRole("heading", { name: "Look in your other mailbox" })).toBeVisible();
	}
	expect(answers).toHaveLength(2);
	expect(answers[0]).toBe(answers[1]);
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("a mailed link lands on its page, leaves the address at once, and sets a new password once", async ({
	page,
	browser,
	app,
}) => {
	const stamp = Date.now();
	const person = await aMember(page, stamp);
	const token = randomBytes(32).toString("base64url");
	const digest = createHash("sha256").update(token).digest("base64url");
	const now = Date.now();
	onTheIndex(
		`insert into "recovery_addresses" ("user_id", "address", "proven_at")
		 select "id", 'rae-${stamp}@elsewhere.test', '${new Date(now).toISOString()}' from "user" where "email" = '${person.email}'`,
	);
	onTheIndex(
		`insert into "resets" ("id", "user_id", "address", "token_hash", "created_at", "expires_at")
		 select 'rst_e2e_${stamp}', "id", 'rae-${stamp}@elsewhere.test', '${digest}', '${new Date(now).toISOString()}',
		        '${new Date(now + 30 * 60_000).toISOString()}' from "user" where "email" = '${person.email}'`,
	);

	const context = await browser.newContext();
	const other = await context.newPage();
	const lines: string[] = [];
	other.on("request", (request) => lines.push(request.url()));
	await other.goto(`/reset#${token}`);
	await expect(other.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
	// The token is in no address the page keeps and in no request line.
	expect(other.url()).not.toContain(token);
	expect(lines.filter((url) => url.includes(token))).toEqual([]);

	const fresh = `a new passphrase ${stamp} here`;
	await other.getByLabel("New password").fill(fresh);
	await other.getByLabel("The same password again").fill(fresh);
	await other.getByRole("button", { name: "Set the password" }).click();
	await expect(other.getByRole("heading", { name: "Your password is set" })).toBeVisible();

	// The first browser was signed out. Its copy of the session cached in a cookie runs out within
	// a minute; here it is dropped at once, so the page asks the database (as the sign-in test does).
	const cached = (await page.context().cookies()).filter((c) => c.name.includes("session_data"));
	for (const cookie of cached) await page.context().clearCookies({ name: cookie.name });
	await page.goto("/");
	await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
	await page.getByLabel("Email").fill(person.email);
	await page.getByLabel("Password").fill(fresh);
	await page.getByRole("button", { name: "Sign in" }).click();
	await expect(page.getByText(`Signed in as ${person.email}`)).toBeVisible();

	// The link worked once.
	await other.goto(`/reset#${token}`);
	await expect(
		other.getByRole("heading", { name: "This link is not valid any more" }),
	).toBeVisible();
	await context.close();
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});
