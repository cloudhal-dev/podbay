// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a page about a mailbox names it by its id, and one saved from before, with the
 * mailbox's address in it, still opens (ADR-0049, decisions 7 to 9).
 *
 * - the old address of a page is replaced by the new one, with its place and its search, and
 *   Back does not lead to it again;
 * - what this browser kept for the mailbox under its address moves to the id;
 * - an address of no mailbox of the person's says what a mailbox that is not there says;
 * - the home page links to a person's mailboxes by their ids, also on an instance that names its
 *   addresses in its configuration, and lists none that is not theirs;
 * - no request carries the address: the fixture holds that for every test, and it is seen here
 *   to fail for one that would.
 */
import { expect, mime, saysTooMuch, test } from "./fixtures.ts";

test("a page saved with the mailbox's address opens under its id, and Back does not return to it", async ({
	page,
	app,
}) => {
	await app.signIn();
	const { mailbox, mailboxId } = app.account;
	await page.goto("/account");
	await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
	await page.evaluate(
		(address) => window.localStorage.setItem(`podbay.folded.${address}`, `["kept"]`),
		mailbox,
	);
	for (const [saved, now] of [
		[`/mailbox/${mailbox}/emails/inbox`, `/mailbox/${mailboxId}/emails/inbox`],
		[
			`/mailbox/${encodeURIComponent(mailbox)}/search?q=is%3Astarred`,
			`/mailbox/${mailboxId}/search?q=is%3Astarred`,
		],
		[
			`/admin/mailboxes/${encodeURIComponent(mailbox)}?tab=members`,
			`/admin/mailboxes/${mailboxId}?tab=members`,
		],
	] as const) {
		await page.goto("/account");
		await page.goto(saved);
		await expect
			.poll(() => {
				const { pathname, search } = new URL(page.url());
				return `${pathname}${search}`;
			}, saved)
			.toBe(now);
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeAttached();
		await page.goBack();
		await expect.poll(() => new URL(page.url()).pathname, "Back from it").toBe("/account");
	}
	expect(
		await page.evaluate(
			([address, id]) => [
				window.localStorage.getItem(`podbay.folded.${address}`),
				window.localStorage.getItem(`podbay.folded.${id}`),
			],
			[mailbox, mailboxId],
		),
	).toEqual([null, `["kept"]`]);
	expect(app.watch.asked.some((asked) => asked.includes(mailboxId))).toBe(true);
});

test("an address of no mailbox of the person's opens nothing, and is sent nowhere", async ({
	page,
	app,
}) => {
	await app.signIn();
	await page.goto("/mailbox/nobody@example.com/emails/inbox");
	await expect(page.getByText("404 -- Page Not Found")).toBeVisible();
	expect(app.watch.asked.length).toBeGreaterThan(0);
	expect(app.watch.asked.filter(saysTooMuch)).toEqual([]);
	// What the fixture holds for every test: these would fail it, and the app's own do not.
	expect(saysTooMuch("/api/v1/mailboxes/nobody%40example.com/folders")).toBe(true);
	expect(saysTooMuch("/api/v1/mailboxes/mbx_1/search?query=plan")).toBe(true);
	expect(saysTooMuch("/api/v1/mailboxes/mbx_1/emails?folder=inbox&page=1")).toBe(false);
});

test("the home page of an instance with configured addresses links to the person's own mailboxes, by id", async ({
	page,
	app,
}) => {
	await app.signIn();
	const { mailbox, mailboxId } = app.account;
	const theirs = "someone-else@example.com";
	await page.route("**/api/v1/config", (route) =>
		route.fulfill({
			json: {
				domains: ["example.com"],
				emailAddresses: [mailbox, theirs],
				features: { agent: false, mcp: false },
			},
		}),
	);
	// The home page asks for each configured address the person has no mailbox for. This one
	// stands for a mailbox that is somebody else's, so nothing is made.
	const made: unknown[] = [];
	await page.route("**/api/v1/mailboxes", (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		made.push(route.request().postDataJSON()?.email);
		return route.fulfill({ status: 201, json: {} });
	});
	await page.goto("/");
	await expect(page.getByText(mailbox).first()).toBeVisible();
	await expect.poll(() => made).toEqual([theirs]);
	// Other tests of the run make mailboxes for this person too: each is there by its id.
	const links = await page
		.locator('a[href^="/mailbox/"]')
		.evaluateAll((all) => all.map((link) => link.getAttribute("href") ?? ""));
	expect(links).toContain(`/mailbox/${mailboxId}`);
	expect(links.filter((href) => !/^\/mailbox\/mbx_[0-9a-f-]+$/.test(href))).toEqual([]);
	await expect(page.getByText(theirs)).toHaveCount(0);
	await page.locator(`a[href="/mailbox/${mailboxId}"]`).click();
	await expect.poll(() => new URL(page.url()).pathname).toBe(`/mailbox/${mailboxId}/emails/inbox`);
});

test("a conversation the mailbox never held the start of is asked for by a message in it", async ({
	page,
	app,
}) => {
	await app.signIn();
	// Its name in the mailbox is the id its first sender's program gave it, here an address.
	for (const nth of ["first", "second"])
		await app.deliver(
			mime({
				subject: "Re: Something from elsewhere",
				to: app.account.mailbox,
				text: `The ${nth} answer.`,
				inReplyTo: "jane@elsewhere.test",
			}),
		);
	await expect(async () => {
		await page.goto(`/mailbox/${app.account.mailboxId}/emails/inbox`);
		await expect(page.getByText("The second answer.").first()).toBeVisible({ timeout: 2_000 });
	}).toPass();
	await app.openMessage("Something from elsewhere");
	const read = /\/emails\/[0-9a-f-]+\/thread\/read$/;
	await expect
		.poll(() => app.watch.asked.some((asked) => read.test(asked)), "marked read")
		.toBe(true);
	expect(app.watch.asked.filter((asked) => asked.includes("elsewhere"))).toEqual([]);
});
