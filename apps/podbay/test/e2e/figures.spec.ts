// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: figures (ADR-0019, decisions 4, 6 and 7). Written on 2026-11-30 after
 * `admin.spec.ts`; not run on the machine it was written on.
 *
 * - the Overview shows the instance's figures as numbers, its activity as a chart, and the mail
 *   of the viewer's own mailboxes as numbers and a chart; a mailbox's page in the area and the
 *   mailbox's own settings show its figures and chart;
 * - each loads under the page's content policy with no violation, and the browser reaches no
 *   other host for it;
 * - the scripts of the mail screens hold no part of the chart library; the Overview's do, and
 *   they are fetched only when a chart is shown.
 */
import type { Page } from "@playwright/test";
import { BASE, expect, mime, test } from "./fixtures.ts";

/** Text only the chart library holds (`CHART_MARKS` in `scripts/budgets.ts`). */
const LIBRARY = "_echarts_instance_";

/** Every script the page fetched from the app, from now on. */
function scriptsOf(page: Page): string[] {
	const seen: string[] = [];
	page.on("response", (response) => {
		const url = response.url();
		if (url.startsWith(BASE) && /\.js(\?|$)/.test(url)) seen.push(url);
	});
	return seen;
}

/** Whether any of these scripts holds the chart library. */
async function holdsLibrary(page: Page, urls: readonly string[]): Promise<boolean> {
	for (const url of new Set(urls)) {
		const text = await (await page.request.get(url)).text();
		if (text.includes(LIBRARY)) return true;
	}
	return false;
}

test("the Overview shows the instance's figures and the mail of the viewer's mailboxes, with charts, under the page's policy", async ({
	page,
	app,
}) => {
	await app.signIn();
	await app.deliver(
		mime({ subject: `Counted ${Date.now()}`, to: app.account.mailbox, text: "Hi" }),
	);
	await page.goto("/admin");
	await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();

	// The numbers come first, from the accounts database.
	const people = page.getByRole("region", { name: "People" });
	await expect(people.getByText(/^\d+$/)).toBeVisible();
	await expect(
		page.getByRole("region", { name: "Invitations waiting" }).getByText(/^\d+$/),
	).toBeVisible();

	// The instance's activity: a chart, and the kinds in the app's own words.
	const activity = page.getByRole("figure", {
		name: "Changes to the instance each day of the last 30 days",
	});
	await expect(activity.locator("canvas").first()).toBeVisible();
	await expect(page.getByText("Mailbox created", { exact: true })).toBeVisible();

	// The mail of the viewer's own mailboxes: at least the message just delivered.
	const received = page.getByRole("region", { name: "Received" });
	await expect(received.getByText(/^[1-9]\d*$/)).toBeVisible();
	const mail = page.getByRole("figure", {
		name: "Messages received and sent each day of the last 30 days",
	});
	await expect(mail.locator("canvas").first()).toBeVisible();

	expect((await app.seen()).violations, "the Overview").toEqual([]);
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
	expect(app.watch.errors.filter((e) => /Content Security Policy|Refused to/i.test(e))).toEqual([]);
});

test("a mailbox's figures are on its page in the area and in its own settings, under the page's policy", async ({
	page,
	app,
}) => {
	await app.signIn();
	const mailbox = encodeURIComponent(app.account.mailbox);
	for (const path of [
		`/admin/mailboxes/${mailbox}?tab=figures`,
		`/mailbox/${mailbox}/settings?tab=figures`,
	]) {
		await page.goto(path);
		await expect(page.getByRole("region", { name: "Received" }), path).toBeVisible();
		await expect(page.getByRole("region", { name: "Waiting to be sent" }), path).toBeVisible();
		const chart = page.getByRole("figure", {
			name: "Messages received and sent each day of the last 30 days",
		});
		await expect(chart.locator("canvas").first(), path).toBeVisible();
		expect((await app.seen()).violations, path).toEqual([]);
	}
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("the mail screens fetch no part of the chart library, and a screen with a chart does", async ({
	page,
	app,
}) => {
	await app.signIn();
	const mailbox = encodeURIComponent(app.account.mailbox);
	const fetched = scriptsOf(page);
	await page.goto(`/mailbox/${mailbox}/emails/inbox`);
	await expect(page.getByRole("heading", { name: "Inbox" }).first()).toBeVisible();
	await page.goto(`/mailbox/${mailbox}/settings`);
	await expect(page.getByRole("heading", { name: "Settings" }).first()).toBeVisible();
	const mailScreens = [...fetched];
	expect(mailScreens.length, "the mail screens load scripts").toBeGreaterThan(0);
	expect(await holdsLibrary(page, mailScreens), "the mail screens' scripts").toBe(false);

	await page.goto("/admin");
	await expect(
		page
			.getByRole("figure", { name: "Changes to the instance each day of the last 30 days" })
			.locator("canvas")
			.first(),
	).toBeVisible();
	const later = fetched.slice(mailScreens.length);
	expect(await holdsLibrary(page, later), "the scripts fetched for the chart").toBe(true);
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});
