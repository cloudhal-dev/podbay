// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: reporting phishing (ADR-0034, decisions 1 to 6; boundary B2), in the built app under
 * its real headers. A message from a sender whose images are always shown is reported from its
 * own menu, which asks first and moves it to Spam; moved back to the Inbox it opens under the
 * warning, its line carries the mark, it loads nothing (the proxy records no request) and
 * pressing the words of its link opens no window. After the app's question both are on; after a
 * reload both are off again. Written with the change; not run on the machine it was written on.
 */
import { asOwner, expect, mime, test } from "./fixtures.ts";

const SENDER = "it-desk@lookalike.test";
const HOST = "phish.images.test";

test.afterEach(async ({ app }) => {
	const box = app.account.mailboxId;
	// The list is the mailbox's, which the other tests share: what this test put on it comes off.
	const res = await asOwner(`/api/v1/mailboxes/${box}/image-senders`, "DELETE", { sender: SENDER });
	expect([204, 404]).toContain(res.status);
});

test("a reported message opens under the warning with no link and no picture until the reader insists", async ({
	page,
	context,
	app,
}) => {
	const box = app.account.mailboxId;
	const subject = `Your password expires today ${Date.now()}`;
	await app.deliver(
		mime({
			subject,
			to: app.account.mailbox,
			html: `<p>Keep your account. <a id="lure" href="https://canary.test/sign-in">Sign in here</a></p><img src="https://${HOST}/logo.png" alt="">`,
		}).replace("From: Ada <ada@sender.test>", `From: "IT Desk" <${SENDER}>`),
	);
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });

	// Reported from the message's own menu: the app asks, an owner is offered the block unticked.
	// Its picture stays out until then as for any sender not listed, so the proxy's record of
	// hosts says, from here to the reader's question, that nothing reached the picture's host.
	await app.openMessage(subject);
	await page.getByRole("button", { name: "More for this message" }).first().click();
	await page.getByRole("menuitem", { name: "Report phishing" }).click();
	const dialog = page.getByRole("alertdialog");
	await expect(dialog).toContainText("Report this message as phishing?");
	await expect(dialog.getByRole("checkbox", { name: `Also block ${SENDER}` })).not.toBeChecked();
	await dialog.getByRole("button", { name: "Report phishing" }).click();
	await expect(page.getByText("Reported as phishing and moved to Spam.")).toBeVisible();

	// It is in Spam, marked; Not spam brings it back to the Inbox with the mark.
	const spam = (await (
		await asOwner(`/api/v1/mailboxes/${box}/emails?folder=spam`, "GET", undefined)
	).json()) as { emails: { id: string; subject: string }[] };
	const message = spam.emails.find((one) => one.subject === subject);
	expect(message, "the message is in Spam").toBeDefined();
	const back = await asOwner(`/api/v1/mailboxes/${box}/emails/${message?.id}/move`, "POST", {
		folderId: "inbox",
	});
	expect(back.status).toBe(200);
	// Now its sender's images are always shown: the mark must win over the list (decision 6).
	const listed = await asOwner(`/api/v1/mailboxes/${box}/image-senders`, "POST", {
		sender: SENDER,
	});
	expect(listed.status).toBe(201);
	// From the report on, nothing has reached the picture's host.
	const contactedBefore = await app.contacted();
	expect(contactedBefore).not.toContain(HOST);

	try {
		// The line says so.
		await page.goto(`/mailbox/${box}/emails/inbox`);
		const line = page.getByRole("button", { name: new RegExp(subject) });
		await expect(line.getByRole("img", { name: "Reported as phishing" })).toBeVisible();

		// Opened: the warning, no link, nothing loaded, nothing offered about images.
		const frame = await app.openMessage(subject);
		await expect(page.getByText(/^Reported as phishing on/)).toBeVisible();
		await expect(page.getByText("Its links and pictures are off.")).toBeVisible();
		await expect(page.getByRole("button", { name: "Show images" })).toHaveCount(0);
		await expect(page.getByText("Images from this sender are always shown.")).toHaveCount(0);
		// What was a link is plain text: no <a>, so no link style, and pressing it opens nothing.
		await expect(frame.locator("a")).toHaveCount(0);
		const words = frame.getByText("Sign in here", { exact: true });
		await expect(words).toBeVisible();
		await words.click();
		await page.waitForTimeout(1000);
		expect(app.watch.popups, "pressing the words of the link").toEqual([]);
		expect(await app.contacted()).toEqual(contactedBefore);

		// On a phone the warning's two buttons stand under its words, each wholly in view.
		await page.setViewportSize({ width: 375, height: 812 });
		await app.openMessage(subject);
		for (const name of ["Turn on links and pictures", "Not phishing"]) {
			const button = page.getByRole("button", { name, exact: true });
			await button.scrollIntoViewIfNeeded();
			await expect(button, name).toBeInViewport({ ratio: 1 });
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		await app.openMessage(subject);

		// After the app's question, the link opens and the picture loads.
		await page.getByRole("button", { name: "Turn on links and pictures" }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Turn them on" }).click();
		await expect(page.getByText("You turned its links and pictures on for now.")).toBeVisible();
		await expect.poll(() => app.contacted(), { timeout: 10_000 }).toContain(HOST);
		// The message is a new document now: a click before it stands at its size is lost (#43).
		await expect(page.locator('iframe[title="Email content"]')).toHaveAttribute(
			"data-sized",
			"true",
		);
		const lure = page.frameLocator('iframe[title="Email content"]').locator("#lure");
		await expect(lure).toHaveAttribute("href", "https://canary.test/sign-in");
		const opened = context.waitForEvent("page");
		await lure.click();
		const popup = await opened;
		expect(new URL(popup.url()).origin).toBe("https://canary.test");
		await popup.close();

		// A reload turns both off again: the choice was kept nowhere.
		const seen = await app.contacted();
		await page.reload();
		const again = await app.openMessage(subject);
		await expect(page.getByText("Its links and pictures are off.")).toBeVisible();
		await expect(again.locator("a[href]")).toHaveCount(0);
		await page.waitForTimeout(1000);
		expect(await app.contacted()).toEqual(seen);
	} finally {
		// The mailbox is shared: the message goes, with its mark.
		const gone = await asOwner(
			`/api/v1/mailboxes/${box}/emails/${message?.id}`,
			"DELETE",
			undefined,
		);
		expect([204, 404]).toContain(gone.status);
	}
});
