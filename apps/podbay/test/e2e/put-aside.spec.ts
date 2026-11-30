// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: the message put aside is one press away (ADR-0038, decision 3). One message is written
 * at a time; when another begins, the one being written is saved as its draft and the note says
 * "Draft saved" with **Open**, which brings that draft back by the same rule: the message then
 * being written is saved first. Open opens a draft of the mailbox on screen only.
 *
 * The other ways a second message begins are in `second-message.spec.ts`. This file is apart
 * because that one closes every note that comes into view, and here the note is pressed.
 */
import type { Page } from "@playwright/test";
import { BASE, expect, makeMailbox, test } from "./fixtures.ts";

// Names are matched as text they contain, never as a pattern made from them.
const row = (page: Page, subject: string) => page.getByRole("button", { name: subject });
const compose = (page: Page) => page.getByRole("region", { name: "Compose" });
/** A note is a dialog named by its words (Kumo's toasts). */
const note = (page: Page, words: string) => page.getByRole("dialog", { name: words });
const pathNow = (page: Page) => new URL(page.url()).pathname;

const goToDrafts = async (page: Page) => {
	await page
		.getByRole("navigation", { name: "Folders" })
		.getByRole("link", { name: /Drafts/ })
		.click();
	await expect(page.getByRole("heading", { name: "Drafts", exact: true })).toBeAttached();
};

/** Writes a message in the window that is open, at once: nothing waits for it to save itself. */
async function write(page: Page, subject: string, words: string): Promise<void> {
	await compose(page).getByLabel("Subject").fill(subject);
	await compose(page).locator(".ProseMirror").click();
	await page.keyboard.insertText(words);
}

/** From here on, a note that comes into view where a button is pressed is closed first. */
async function closeNotesInTheWay(page: Page): Promise<void> {
	await page.addLocatorHandler(
		page
			.getByRole("region", { name: "Notifications" })
			.getByRole("button", { name: "Close" })
			.first(),
		async (close) => {
			await close.click();
		},
	);
}

/** Opens a draft from Drafts, checks its subject and words, and throws it away. */
async function expectDraft(page: Page, subject: string, words: string): Promise<void> {
	await goToDrafts(page);
	await expect(row(page, subject)).toHaveCount(1);
	await row(page, subject).click();
	await page.getByRole("button", { name: "Edit", exact: true }).first().click();
	await expect(compose(page).getByLabel("Subject")).toHaveValue(subject);
	await expect(compose(page).locator(".ProseMirror")).toContainText(words);
	await compose(page).getByRole("button", { name: "Discard" }).click();
	await expect(compose(page)).toHaveCount(0);
}

test.beforeEach(async ({ page, app }) => {
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
});

test("Open on the note brings back the message put aside, with every word, and the one written then is in Drafts with every word", async ({
	page,
	app,
}) => {
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);
	await page.getByRole("button", { name: "Compose" }).first().click();
	await write(page, "Aside: the first message", "Words of the first, put aside.");

	// A second message begins at once: the first is saved, and its note offers Open.
	await page.getByRole("button", { name: "Compose" }).first().click();
	const first = note(page, "Draft saved");
	await expect(first.getByRole("button", { name: "Open" })).toBeVisible();
	await expect(compose(page).getByLabel("Subject")).toHaveValue("");

	// The second is written, at once too, and Open is pressed while it is open.
	await write(page, "Aside: the second message", "Words of the second, written meanwhile.");
	await first.getByRole("button", { name: "Open" }).click();

	// The first is back, with every word.
	await expect(compose(page).getByLabel("Subject")).toHaveValue("Aside: the first message");
	await expect(compose(page).locator(".ProseMirror")).toContainText(
		"Words of the first, put aside.",
	);
	await expect(compose(page)).toHaveCount(1);

	// The second was saved before the first came back: it is in Drafts, with every word.
	await closeNotesInTheWay(page);
	await compose(page).getByRole("button", { name: "Save and close" }).click();
	await expect(compose(page)).toHaveCount(0);
	await expectDraft(page, "Aside: the second message", "Words of the second, written meanwhile.");
	await expectDraft(page, "Aside: the first message", "Words of the first, put aside.");
});

test("Open brings the message back in its own mailbox, named with an @ in the page's address, when the next one was left empty", async ({
	page,
	app,
}) => {
	// As seen in the built app: a text style chosen, the body written before the subject, the
	// next message begun from the rail and left as it is, and Open pressed.
	const chosen = await page.request.put(`${BASE}/api/v1/me/choices`, {
		headers: { origin: BASE },
		data: { textFont: "serif", textColour: "blue" },
	});
	expect(chosen.status()).toBe(200);
	const address = app.account.mailbox;
	expect(address).toContain("@");
	// The style chosen above reaches this browser with the account's choices, which the page asks
	// for once it knows who is signed in; a message begun before that starts in the device's style.
	const choicesRead = page.waitForResponse(
		(response) => response.url().endsWith("/api/v1/me/choices") && response.status() === 200,
	);
	await page.goto(`/mailbox/${encodeURIComponent(address)}/emails/inbox`);
	await choicesRead;
	expect(page.url()).toContain("%40");
	await page.getByRole("button", { name: "Compose" }).first().click();

	// A press in the empty part of the body's panel, below the text, puts the cursor in the text.
	const text = compose(page).locator(".ProseMirror");
	const panel = text.locator("xpath=../..");
	const box = await panel.boundingBox();
	if (box === null) throw new Error("the body is not on the screen");
	await panel.click({ position: { x: box.width / 2, y: box.height - 6 } });
	await page.keyboard.type("The notes are below.");
	await expect(text).toContainText("The notes are below.");
	await compose(page).getByLabel("Subject").fill("Notes for Friday");

	await page.getByRole("button", { name: "Compose" }).first().click();
	const kept = note(page, "Draft saved");
	await expect(kept.getByRole("button", { name: "Open" })).toBeVisible();
	await expect(compose(page).getByLabel("Subject")).toHaveValue("");

	// Open asks the mailbox for the draft and opens it, with every word.
	const asked = page.waitForRequest(
		(request) =>
			request.method() === "GET" &&
			/\/api\/v1\/mailboxes\/[^/]+\/emails\/[^/?]+$/.test(request.url()),
	);
	await kept.getByRole("button", { name: "Open" }).click();
	await asked;
	await expect(compose(page).getByLabel("Subject")).toHaveValue("Notes for Friday");
	await expect(text).toContainText("The notes are below.");
	await expect(text.locator("[data-text-style]")).toContainText("The notes are below.");

	await closeNotesInTheWay(page);
	await compose(page).getByRole("button", { name: "Discard" }).click();
	await expect(compose(page)).toHaveCount(0);
});

test("Open on the note after a move to another mailbox opens nothing of the first mailbox's there", async ({
	page,
	app,
}) => {
	const own = app.account.mailbox;
	const other = await makeMailbox(page, `aside-${Date.now()}@example.com`, "aside");
	await page.goto(`/mailbox/${encodeURIComponent(own)}/emails/inbox`);
	await page.getByRole("button", { name: "Compose" }).first().click();
	await write(page, "Aside: written in the first mailbox", "Words of the first mailbox.");
	await page.getByRole("button", { name: "Compose" }).first().click();
	const kept = note(page, "Draft saved");
	await expect(kept.getByRole("button", { name: "Open" })).toBeVisible();

	// To the other mailbox, as the rail does, while the note is still there.
	await page.getByRole("link", { name: "All mailboxes" }).click();
	await page.getByRole("link", { name: other }).click();
	await expect.poll(() => pathNow(page)).toContain(`/mailbox/${encodeURIComponent(other)}`);
	await kept.getByRole("button", { name: "Open" }).click();

	// Nothing opens there, and that mailbox's Drafts stays without the draft.
	await expect(compose(page)).toHaveCount(0);
	await expect.poll(() => pathNow(page)).toContain(`/mailbox/${encodeURIComponent(other)}`);
	await closeNotesInTheWay(page);
	await goToDrafts(page);
	await expect(page.getByRole("heading", { name: "No drafts" })).toBeVisible();
	await expect(row(page, "Aside: written in the first mailbox")).toHaveCount(0);
	await expect(compose(page)).toHaveCount(0);

	// The draft is where it belongs, in the first mailbox's Drafts.
	await page.getByRole("link", { name: "All mailboxes" }).click();
	await page.getByRole("link", { name: own }).click();
	await expect.poll(() => pathNow(page)).toContain(`/mailbox/${encodeURIComponent(own)}`);
	await expectDraft(page, "Aside: written in the first mailbox", "Words of the first mailbox.");
});
