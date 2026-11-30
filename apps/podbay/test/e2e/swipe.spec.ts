// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a line swiped by a finger on a phone (ADR-0039). The swipe is only a shortcut: it does
 * what the line's own button does there, through the same request, with the same note and Undo.
 * It never deletes for good, sends nothing when let go before the threshold or when the move
 * began as a scroll, and does nothing with the choice off, in Trash (for delete), in Scheduled
 * or while a line is ticked. A mouse on a wide screen keeps the line's drag onto the rail.
 *
 * The touches are made for the test with the browser's own touch input (`Input.dispatchTouchEvent`),
 * so the page sees a finger: pointer events of type `touch`, and `touch-action` honoured. What
 * each place and each choice does is a pure function with its unit test
 * (`test/unit/line-swipe.test.ts`); that the Worker refuses a reader is `test/workerd/bulk.test.ts`.
 */
import type { Locator, Page } from "@playwright/test";
import { BASE, expect, mime, test } from "./fixtures.ts";

// A finger: the context has a touch screen.
test.use({ hasTouch: true });
// #42: the touches are sent through the Chrome DevTools Protocol.
test.skip(
	({ browserName }) => browserName !== "chromium",
	"touches are sent with Input.dispatchTouchEvent of the Chrome DevTools Protocol, which Chromium alone has",
);

const WIDTH = 375;
/** Past 40 percent of a line as wide as the screen (150 px), and short of it. */
const PAST = 180;
const SHORT = 100;

// Names are matched as text they contain, never as a pattern made from them.
const row = (page: Page, subject: string) => page.getByRole("button", { name: subject });
const select = (page: Page, subject: string) =>
	page.getByRole("checkbox", { name: `Select the conversation "${subject}"` });
/** A note is a dialog named by its words (Kumo's toasts). */
const note = (page: Page, words: string) => page.getByRole("dialog", { name: words });

/** The requests that change mail, as `<what> <path after the mailbox>`. */
function changes(page: Page): string[] {
	const seen: string[] = [];
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/mailboxes\/[^/]+/, "");
		if (request.method() !== "GET" && /\/(bulk|move|emails\/[^/]+$)/.test(path)) {
			seen.push(
				`${request.method()} ${path.replace(/deed_[0-9a-f]+/, "<deed>").replace(/emails\/[^/]+/, "emails/<id>")}`,
			);
		}
	});
	return seen;
}

/**
 * A finger on `line` that moves sideways by `by` pixels (to the right when positive) and lets
 * go. With `down` it first moves down that far; with `back` it comes back to that distance from
 * where it began before letting go.
 */
async function swipe(
	page: Page,
	line: Locator,
	by: number,
	path: { down?: number; back?: number } = {},
): Promise<void> {
	await line.scrollIntoViewIfNeeded();
	const box = await line.boundingBox();
	if (box === null) throw new Error("the line is not on the screen");
	const y = box.y + box.height / 2;
	// Inside the line's own button, far enough from the edge it moves away from to stay on screen.
	const x = by > 0 ? box.x + 24 : box.x + box.width - 24;
	const cdp = await page.context().newCDPSession(page);
	const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) =>
		cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
	const steps = 12;
	try {
		await touch("touchStart", { x, y });
		let downTo = y;
		for (let step = 1; path.down && step <= steps; step++) {
			downTo = y + (path.down * step) / steps;
			await touch("touchMove", { x, y: downTo });
		}
		for (let step = 1; step <= steps; step++) {
			await touch("touchMove", { x: x + (by * step) / steps, y: downTo });
		}
		if (path.back !== undefined) {
			const back = path.back;
			for (let step = 1; step <= steps; step++) {
				await touch("touchMove", { x: x + by + ((back - by) * step) / steps, y: downTo });
			}
		}
		await touch("touchEnd");
	} finally {
		await cdp.detach();
	}
}

/** Chooses what a swipe does, in General settings, as a person does. */
async function chooseSwipe(page: Page, base: string, option: string): Promise<void> {
	await page.goto(`${base}/settings`);
	const group = page.getByRole("radiogroup", { name: "Swiping a line" });
	await group.getByRole("radio", { name: option, exact: true }).click();
	await expect(group.getByRole("radio", { name: option, exact: true })).toBeChecked();
}

/** Nothing comes: waited for longer than a deed takes to be asked for here. */
const settle = (page: Page) => page.waitForTimeout(1500);

const mailboxBase = (mailbox: string) => `/mailbox/${encodeURIComponent(mailbox)}`;

test.beforeEach(async ({ page, app }) => {
	// The shared person's choices go back to the defaults: a swipe archives (question 1).
	await app.signIn();
	await page.setViewportSize({ width: WIDTH, height: 812 });
});

test("on a phone a line swiped past the threshold, either way, is archived with the note and its Undo, and Undo brings it back", async ({
	page,
	app,
}) => {
	const subject = "Swipe: archive me";
	await app.deliver(mime({ subject, to: app.account.mailbox, text: "Swipe me away." }));
	const sent = changes(page);
	await page.goto(`${mailboxBase(app.account.mailbox)}/emails/inbox`);
	await expect(row(page, subject)).toBeVisible();

	// To the right: one request, the button's note with its Undo.
	await swipe(page, row(page, subject), PAST);
	await expect(note(page, "Conversation archived")).toBeVisible();
	await expect(row(page, subject)).toHaveCount(0);
	expect(sent).toEqual(["POST /bulk"]);
	await note(page, "Conversation archived").getByRole("button", { name: "Undo" }).click();
	await expect(row(page, subject)).toHaveCount(1);
	expect(sent).toEqual(["POST /bulk", "POST /bulk/<deed>/undo"]);

	// To the left: the same deed, not another.
	await swipe(page, row(page, subject), -PAST);
	await expect(note(page, "Conversation archived")).toBeVisible();
	await expect(row(page, subject)).toHaveCount(0);
	await note(page, "Conversation archived").getByRole("button", { name: "Undo" }).click();
	await expect(row(page, subject)).toHaveCount(1);
	expect(sent.filter((one) => one === "POST /bulk")).toHaveLength(2);
	// The swipe opened nothing: the list is still on screen, with no conversation open.
	expect(new URL(page.url()).searchParams.get("open")).toBeNull();
	expect(app.watch.dialogs).toEqual([]);
});

test("a swipe let go before the threshold, or brought back under it, sends nothing and the line stays where it was", async ({
	page,
	app,
}) => {
	const subject = "Swipe: changed my mind";
	await app.deliver(mime({ subject, to: app.account.mailbox, text: "Not this time." }));
	const sent = changes(page);
	await page.goto(`${mailboxBase(app.account.mailbox)}/emails/inbox`);
	await expect(row(page, subject)).toBeVisible();

	await swipe(page, row(page, subject), SHORT);
	await swipe(page, row(page, subject), -SHORT);
	// Past the threshold and back under it before letting go (Pointer Cancellation).
	await swipe(page, row(page, subject), PAST, { back: 40 });
	await swipe(page, row(page, subject), -PAST, { back: -40 });
	await settle(page);
	expect(sent).toEqual([]);
	await expect(row(page, subject)).toBeVisible();
	await expect(note(page, "Conversation archived")).toHaveCount(0);
	expect(new URL(page.url()).searchParams.get("open")).toBeNull();
});

test("a move that begins downward is a scroll, and sends nothing whatever the finger does after", async ({
	page,
	app,
}) => {
	const subject = "Swipe: only scrolling";
	await app.deliver(mime({ subject, to: app.account.mailbox, text: "Scroll past me." }));
	const sent = changes(page);
	await page.goto(`${mailboxBase(app.account.mailbox)}/emails/inbox`);
	await expect(row(page, subject)).toBeVisible();

	await swipe(page, row(page, subject), PAST, { down: 60 });
	await settle(page);
	expect(sent).toEqual([]);
	await expect(row(page, subject)).toHaveCount(1);
});

test("while a line is ticked, with the choice off, and in Trash, a swipe sends nothing and never deletes for good", async ({
	page,
	app,
}) => {
	const base = mailboxBase(app.account.mailbox);
	const subject = "Swipe: not while ticked";
	const other = "Swipe: the ticked one";
	await app.deliver(mime({ subject, to: app.account.mailbox, text: "Stay." }));
	await app.deliver(mime({ subject: other, to: app.account.mailbox, text: "Ticked." }));
	const sent = changes(page);
	await page.goto(`${base}/emails/inbox`);
	await expect(row(page, subject)).toBeVisible();

	// A line is ticked: the toolbar acts, and a swipe could not say whether it means one or all.
	await select(page, other).check();
	await swipe(page, row(page, subject), PAST);
	await settle(page);
	expect(sent).toEqual([]);
	await expect(row(page, subject)).toBeVisible();
	await select(page, other).uncheck();

	// The choice off: nothing.
	await chooseSwipe(page, base, "Nothing");
	await page.goto(`${base}/emails/inbox`);
	await expect(row(page, subject)).toBeVisible();
	await swipe(page, row(page, subject), PAST);
	await settle(page);
	expect(sent).toEqual([]);
	await expect(row(page, subject)).toBeVisible();

	// Delete: to Trash, with the note and its Undo, as the line's Delete does.
	await chooseSwipe(page, base, "Move to Trash");
	await page.goto(`${base}/emails/inbox`);
	await swipe(page, row(page, subject), -PAST);
	await expect(note(page, "Conversation moved to Trash")).toBeVisible();
	await expect(
		note(page, "Conversation moved to Trash").getByRole("button", { name: "Undo" }),
	).toBeVisible();
	await expect(row(page, subject)).toHaveCount(0);
	expect(sent).toEqual(["POST /bulk"]);

	// In Trash a swipe does nothing: no question, no request, nothing deleted for good.
	await page.goto(`${base}/emails/trash`);
	await expect(row(page, subject)).toBeVisible();
	await swipe(page, row(page, subject), -PAST);
	await swipe(page, row(page, subject), PAST);
	await settle(page);
	expect(sent).toEqual(["POST /bulk"]);
	await expect(page.getByRole("alertdialog")).toHaveCount(0);
	await expect(row(page, subject)).toBeVisible();
	expect(app.watch.dialogs).toEqual([]);
});

test("a draft swiped with delete is in Trash", async ({ page, app }) => {
	const base = mailboxBase(app.account.mailbox);
	const subject = "Swipe: a draft to throw away";
	await chooseSwipe(page, base, "Move to Trash");
	await page.goto(`${base}/emails/inbox`);
	// The button to write on a phone, once the page is drawn: a key pressed before that is lost
	// (CI run 46390590106: the window never opened).
	await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeAttached();
	await page.getByRole("main").getByRole("button", { name: "Compose", exact: true }).click();
	const compose = page.getByRole("region", { name: "Compose" });
	await expect(compose).toBeVisible();
	await compose.getByLabel("Subject").fill(subject);
	await compose.getByRole("button", { name: "Save and close" }).click();
	await expect(compose).toHaveCount(0);

	await page.goto(`${base}/emails/draft`);
	await expect(row(page, subject)).toBeVisible();
	await swipe(page, row(page, subject), -PAST);
	await expect(note(page, "Conversation moved to Trash")).toBeVisible();
	await expect(row(page, subject)).toHaveCount(0);
	await page.goto(`${base}/emails/trash`);
	await expect(row(page, subject)).toBeVisible();
});

test("a swipe the mailbox refuses changes nothing, and the line is back where it was after the answer", async ({
	page,
	app,
}) => {
	// The mailbox refuses the request as it refuses a reader (proven in test/workerd/bulk.test.ts).
	await page.route(/\/api\/v1\/mailboxes\/[^/]+\/bulk$/, (route) =>
		route.fulfill({
			status: 403,
			contentType: "application/json",
			body: '{"error":"forbidden","code":"FORBIDDEN"}',
		}),
	);
	const subject = "Swipe: not yours to file";
	await app.deliver(mime({ subject, to: app.account.mailbox, text: "Read only." }));
	await page.goto(`${mailboxBase(app.account.mailbox)}/emails/inbox`);
	await expect(row(page, subject)).toBeVisible();

	await swipe(page, row(page, subject), PAST);
	await expect(
		page.getByText("Not everything could be changed. What was changed stays changed."),
	).toBeVisible();
	await expect(note(page, "Conversation archived")).toHaveCount(0);
	// The line comes back to its place, drawn as before.
	const line = page.locator("div[draggable]").filter({ has: row(page, subject) });
	await expect
		.poll(() => line.evaluate((element) => (element as HTMLElement).style.transform), {
			timeout: 10_000,
		})
		.toBe("");
	await expect(row(page, subject)).toBeVisible();
});

test("in Scheduled a swipe does nothing: its lines have no deeds", async ({ page, app }) => {
	const mailbox = app.account.mailbox;
	const api = `${BASE}/api/v1/mailboxes/${encodeURIComponent(mailbox)}`;
	const subject = "Swipe: waiting to leave";
	const later = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
	const made = await page.request.post(`${api}/emails`, {
		headers: { origin: BASE },
		data: { to: "someone@elsewhere.test", from: mailbox, subject, text: "Later.", send_at: later },
	});
	expect(made.status(), "a message that waits in Scheduled").toBe(202);
	const { id } = (await made.json()) as { id: string };
	try {
		const sent = changes(page);
		await page.goto(`${mailboxBase(mailbox)}/emails/scheduled`);
		const line = page.getByText(subject).first();
		await expect(line).toBeVisible();
		await swipe(page, line, PAST);
		await swipe(page, line, -PAST);
		await settle(page);
		expect(sent).toEqual([]);
		await expect(line).toBeVisible();
	} finally {
		// It never leaves: back to Drafts, and gone.
		await page.request.post(`${api}/emails/${id}/unsend`, { headers: { origin: BASE } });
		await page.request.delete(`${api}/emails/${id}`, { headers: { origin: BASE } });
	}
});

test("a mouse on a wide screen still drags a line onto the rail", async ({ page, app }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	const subject = "Swipe: dragged by a mouse";
	await app.deliver(mime({ subject, to: app.account.mailbox, text: "Drag me." }));
	await page.goto(`${mailboxBase(app.account.mailbox)}/emails/inbox`);
	await expect(row(page, subject)).toBeVisible();

	// The drag onto the rail is as it was: it does what "Move to" does, and says so in the words
	// of a move (CI run 46390590106 found the drag working and this test expecting the words of
	// the Archive button).
	const rail = page.getByRole("navigation", { name: "Folders" });
	await row(page, subject).dragTo(rail.getByRole("link", { name: /Archive/ }));
	await expect(note(page, "Conversation moved to Archive")).toBeVisible();
	await expect(row(page, subject)).toHaveCount(0);
	await note(page, "Conversation moved to Archive").getByRole("button", { name: "Undo" }).click();
	await expect(row(page, subject)).toHaveCount(1);
});
