// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a mailbox that fills up, as the app shows it (ADR-0027, decisions 1 and 2; ADR-0040,
 * decision 5). Written on 2026-11-30 after `figures.spec.ts`; not run on the machine it was
 * written on.
 *
 * - the rail's foot shows what the mailbox keeps, text and files together (ADR-0047), and from 80
 *   percent how full the part with a limit is, and that the limit was assumed;
 * - at 80 percent every member is told what gives room, and can put the note away;
 * - from 95 percent the note says new mail is refused and offers emptying Trash and Spam, with
 *   ADR-0009's question and the Free plan's daily writes;
 * - while full a message's own menu offers "Delete forever" in the Inbox and no move to Trash, a
 *   delete from the toolbar is not sent, opening a message sends no read mark, and "Delete
 *   forever" deletes the message for good after asking.
 *
 * **How the size is made.** Filling a mailbox of the instance to 1 GB is not something a browser
 * test can do, and nothing in the product reads a size a test chose: the e2e instance has no
 * seam for it. What these tests drive is the app's own question, `GET …/storage`, answered by
 * the browser with the state of each step (`page.route`, as other specs answer a request). So
 * they prove what the app offers and shows for each state; that the Worker refuses what it
 * refuses at each step is proven in the Workers runtime (`test/workerd/full-mailbox.test.ts`),
 * and an action taken here (deleting for good) reaches the real Worker, which is not full.
 */
import type { Page } from "@playwright/test";
import { expect, mime, test } from "./fixtures.ts";

const GB = 1_000_000_000;
type State = "ok" | "warn" | "refusing" | "full";

/** The app's question about the size is answered with this state, from now on. */
async function sizeIs(page: Page, percent: number, state: State): Promise<void> {
	await page.route(/\/api\/v1\/mailboxes\/[^/]+\/storage$/, (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				used: (GB * percent) / 100,
				limit: GB,
				assumed: true,
				state,
				files: 3 * GB,
			}),
		}),
	);
}

/** The requests the page sends from now on that would mark a message read. */
function readMarks(page: Page): string[] {
	const sent: string[] = [];
	page.on("request", (request) => {
		const url = new URL(request.url());
		const marks =
			(request.method() === "PUT" && /\/emails\/[^/]+$/.test(url.pathname)) ||
			(request.method() === "POST" && /\/threads\/[^/]+\/read$/.test(url.pathname));
		if (marks) sent.push(`${request.method()} ${url.pathname}`);
	});
	return sent;
}

test("the rail shows how full the mailbox is, and at 80 percent every member is told what gives room", async ({
	page,
	app,
}) => {
	await app.signIn();
	await sizeIs(page, 80, "warn");
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);

	// All it keeps: 800 MB of text and 3 GB in the bucket. The bar is the text's alone.
	await expect(page.getByText("3.8 GB", { exact: true })).toBeVisible();
	const meter = page.getByRole("meter", { name: "Text and search" });
	await expect(meter).toBeVisible();
	await expect(meter).toHaveAttribute("aria-valuenow", "80");
	await expect(page.getByText("800 MB / 1 GB")).toBeVisible();
	// Nobody chose the limit: the rail says it was assumed and who can change it.
	await expect(
		page.getByText(
			"The limit is assumed to be the Workers Free plan's. An owner or administrator of this instance can change it.",
		),
	).toBeVisible();

	await expect(page.getByText("This mailbox is filling up")).toBeVisible();
	await expect(
		page.getByText("80% of its room is used. New mail is refused from 95%."),
	).toBeVisible();
	await expect(
		page.getByText(/Moving to Trash gives no room until Trash is emptied\./),
	).toBeVisible();
	await page.getByRole("button", { name: "Got it" }).click();
	await expect(page.getByText("This mailbox is filling up")).toBeHidden();

	expect(app.watch.dialogs).toEqual([]);
	expect(await app.contacted()).toEqual([]);
	expect((await app.seen()).violations).toEqual([]);
});

test("from 95 percent the note says new mail is refused, and emptying Trash asks with the Free plan's daily writes", async ({
	page,
	app,
}) => {
	await app.signIn();
	await sizeIs(page, 95, "refusing");
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);

	await expect(page.getByText("This mailbox is refusing new mail")).toBeVisible();
	await expect(
		page.getByText("Mail sent to it is refused, and its senders are told the mailbox is full."),
	).toBeVisible();
	await expect(page.getByRole("button", { name: "Delete all spam" })).toBeVisible();
	await page.getByRole("button", { name: "Empty Trash" }).click();
	const asking = page.getByRole("alertdialog", { name: "Empty Trash?" });
	await expect(asking).toBeVisible();
	await expect(
		asking.getByText(/Deleting many messages uses part of the day's writes of the whole account\./),
	).toBeVisible();
	await asking.getByRole("button", { name: "Cancel" }).click();
	await expect(asking).toBeHidden();

	// At 98 percent it says that nothing new is saved either.
	await page.unrouteAll({ behavior: "wait" });
	await sizeIs(page, 98, "refusing");
	await page.reload();
	await expect(page.getByText(/nothing new can be saved here/)).toBeVisible();
	expect(await app.contacted()).toEqual([]);
});

test("while full a message's menu offers Delete forever in the Inbox and no move to Trash, and opening it marks nothing read", async ({
	page,
	app,
}) => {
	await app.signIn();
	const subject = `Full ${Date.now()}`;
	await app.deliver(mime({ subject, to: app.account.mailbox, text: "Room, please" }));
	await sizeIs(page, 100, "full");
	const marks = readMarks(page);

	await app.openMessage(subject);
	await expect(page.getByText("This mailbox is full")).toBeVisible();
	await expect(
		page.getByText(
			"Mail can be read and deleted for good. New mail is refused and nothing else can be changed until there is room.",
		),
	).toBeVisible();
	// The mailbox would refuse a read mark: none is sent, and nothing is shown for it.
	expect(marks).toEqual([]);

	// The toolbar's Delete would move to Trash, which a full mailbox refuses: nothing is sent.
	await page.getByRole("button", { name: "Delete", exact: true }).first().click();
	await expect(
		page.getByText("This mailbox is full. Delete messages for good to make room."),
	).toBeVisible();

	await page.getByRole("button", { name: "More for this message" }).first().click();
	await expect(page.getByRole("menuitem", { name: "Delete this message" })).toHaveCount(0);
	await page.getByRole("menuitem", { name: "Delete forever" }).click();
	const asking = page.getByRole("alertdialog", { name: "Delete this message forever?" });
	await expect(asking).toBeVisible();
	await asking.getByRole("button", { name: "Delete forever" }).click();
	await expect(page.getByText("Message deleted forever")).toBeVisible();

	// Gone for good: in neither the Inbox nor Trash.
	for (const place of ["inbox", "trash"]) {
		await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/${place}`);
		await expect(page.getByText(subject)).toHaveCount(0);
	}
	expect(app.watch.dialogs).toEqual([]);
	expect(await app.contacted()).toEqual([]);
});
