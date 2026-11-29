// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: one request acts on many conversations, and a list has an order a person chooses
 * (ADR-0014). The toolbar sends one request for a ticked page; after a whole page is ticked a
 * line offers everything in the place or the search, and the app then asks with the mailbox's
 * own count; every deed can be taken back from its note; a line is a whole conversation. An open
 * conversation steps to the newer and the older one across the pages of its list (#36). Deleting
 * for good from Trash is one request that takes whole lines, everything a search finds in Trash
 * is deleted as counted, and a label is emptied into Trash after the same kind of question (#35).
 */
import type { Page } from "@playwright/test";
import { BASE, choose, expect, mime, test } from "./fixtures.ts";

const row = (page: Page, subject: string) =>
	page.getByRole("button", { name: new RegExp(subject) });
const select = (page: Page, subject: string) =>
	page.getByRole("checkbox", { name: new RegExp(`Select the conversation "${subject}`) });
/** The note of a deed, which names what was done and carries its Undo. */
const note = (page: Page, words: string | RegExp) => page.getByRole("dialog", { name: words });
/** Takes a deed back from its note; the note then leaves. */
async function undo(page: Page, words: string) {
	await note(page, words).getByRole("button", { name: "Undo" }).click();
	await expect(note(page, words)).toHaveCount(0);
}

/** The requests that change mail, as `<what> <path after the mailbox>`. */
function changes(page: Page): string[] {
	const seen: string[] = [];
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/mailboxes\/[^/]+/, "");
		if (request.method() === "POST" && /\/(bulk|move)\b/.test(path)) {
			seen.push(path.replace(/deed_[0-9a-f]+/, "<deed>").replace(/emails\/[^/]+/, "emails/<id>"));
		}
	});
	return seen;
}

test.beforeEach(async ({ page, app }) => {
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
});

test("a ticked page is acted on with one request, and every deed can be taken back", async ({
	page,
	app,
}) => {
	for (const name of ["one", "two", "three"]) {
		await app.deliver(mime({ subject: `Bulk: page ${name}`, to: app.account.mailbox, text: name }));
	}
	const sent = changes(page);
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);
	const tick = async () => {
		for (const name of ["one", "two", "three"]) await select(page, `Bulk: page ${name}`).check();
		await expect(page.getByText("3 selected")).toBeVisible();
	};

	// Three lines, one request; the note offers Undo, which is one request too.
	await tick();
	await page.getByRole("button", { name: "Archive" }).first().click();
	await expect(note(page, "3 conversations archived")).toBeVisible();
	await expect(row(page, "Bulk: page")).toHaveCount(0);
	expect(sent).toEqual(["/bulk"]);
	await undo(page, "3 conversations archived");
	await expect(row(page, "Bulk: page")).toHaveCount(3);
	expect(sent).toEqual(["/bulk", "/bulk/<deed>/undo"]);

	// Read is a deed with a note and an Undo as well.
	await tick();
	await page.getByRole("button", { name: "Mark as read" }).first().click();
	await expect(note(page, "3 conversations marked as read")).toBeVisible();
	await expect(page.getByRole("button", { name: "Mark as unread" }).first()).toBeVisible();
	await undo(page, "3 conversations marked as read");
	await expect(page.getByRole("button", { name: "Mark as read" }).first()).toBeVisible();

	// And so is a star on one line.
	const line = page.locator("div.group").filter({ has: row(page, "Bulk: page two") });
	await line.getByRole("button", { name: "Star", exact: true }).click();
	await expect(note(page, "Conversation starred")).toBeVisible();
	await expect(line.getByRole("button", { name: "Unstar" })).toBeVisible();
	await undo(page, "Conversation starred");
	await expect(line.getByRole("button", { name: "Star", exact: true })).toBeVisible();

	// No line was moved by a request of its own.
	expect(sent.filter((path) => path.includes("/move"))).toEqual([]);
	expect(app.watch.dialogs).toEqual([]);
	expect(app.watch.errors).toEqual([]);
});

test("everything in a place or a search is chosen from a line, asked with its count, and taken back", async ({
	page,
	app,
}) => {
	const many = 12;
	for (let n = 0; n < many; n++) {
		await app.deliver(mime({ subject: `Bulk: many ${n}`, to: app.account.mailbox, text: "x" }));
	}
	const base = `/mailbox/${encodeURIComponent(app.account.mailbox)}`;
	await page.goto(`${base}/settings`);
	await choose(page.getByRole("combobox", { name: "Conversations on a page" }), "10");

	// Everything a search finds. A page that is only partly ticked offers nothing.
	await page.goto(`${base}/search?q=${encodeURIComponent('subject:"Bulk: many"')}`);
	await expect(row(page, "Bulk: many")).toHaveCount(10);
	await select(page, "Bulk: many 11").check();
	await expect(
		page.getByRole("button", { name: "Select everything this search finds" }),
	).toHaveCount(0);
	await page.getByRole("checkbox", { name: "Select all conversations on this page" }).check();
	await expect(page.getByText("Everything on this page is selected.")).toBeVisible();
	await page.getByRole("button", { name: "Select everything this search finds" }).click();
	await expect(page.getByText("Everything this search finds is selected.")).toBeVisible();
	await expect(page.getByText("Everything selected")).toBeVisible();

	// The app asks first, in its own dialog, with the count the mailbox gave.
	await page.getByRole("button", { name: "Report spam" }).first().click();
	const asking = page.getByRole("alertdialog");
	await expect(asking.getByText(`Mark ${many} conversations as spam?`)).toBeVisible();
	await expect(asking.getByText(`That is ${many} messages in all.`)).toBeVisible();
	await asking.getByRole("button", { name: "Cancel" }).click();
	await expect(row(page, "Bulk: many")).toHaveCount(10);
	await page.getByRole("button", { name: "Report spam" }).first().click();
	await asking.getByRole("button", { name: "Report spam" }).click();
	await expect(note(page, `${many} conversations marked as spam`)).toBeVisible();
	await expect(row(page, "Bulk: many")).toHaveCount(0);

	// Everything in a place: more than the page that is on screen.
	await page.goto(`${base}/emails/spam`);
	await expect(row(page, "Bulk: many")).toHaveCount(10);
	const total = Number(
		(await page.getByText(/1–10 of \d+/).textContent())?.match(/of (\d+)/)?.[1] ?? 0,
	);
	expect(total).toBeGreaterThanOrEqual(many);
	await page.getByRole("checkbox", { name: "Select all conversations on this page" }).check();
	await page.getByRole("button", { name: "Select everything in Spam" }).click();
	await expect(page.getByText("Everything in Spam is selected.")).toBeVisible();
	await page.getByRole("button", { name: "Not spam" }).first().click();
	await expect(asking.getByText(`Move ${total} conversations to Inbox?`)).toBeVisible();
	await asking.getByRole("button", { name: "Move to Inbox" }).click();
	await expect(note(page, `${total} conversations moved to Inbox`)).toBeVisible();
	await expect(row(page, "Bulk: many")).toHaveCount(0);

	// Undo puts all of them back, not only the page that was on screen.
	await undo(page, `${total} conversations moved to Inbox`);
	await expect(row(page, "Bulk: many")).toHaveCount(10);
	await expect(page.getByText(`1–10 of ${total}`)).toBeVisible();
	expect(app.watch.dialogs).toEqual([]);
	expect(app.watch.errors).toEqual([]);
});

test("archiving a conversation of several messages empties the inbox of it", async ({
	page,
	app,
}) => {
	const root = `bulk-${Date.now()}@sender.test`;
	for (const body of ["first", "second", "third"]) {
		await app.deliver(
			mime({
				subject: "Re: Bulk: whole line",
				to: app.account.mailbox,
				text: body,
				inReplyTo: root,
			}),
		);
	}
	const base = `/mailbox/${encodeURIComponent(app.account.mailbox)}`;
	const inPlace = async (place: string) => {
		const found = await page.request.get(
			`/api/v1/mailboxes/${encodeURIComponent(app.account.mailbox)}/search?subject=${encodeURIComponent("Bulk: whole line")}&folder=${place}`,
		);
		return ((await found.json()) as { totalCount: number }).totalCount;
	};
	await page.goto(`${base}/emails/inbox`);
	await expect(row(page, "Re: Bulk: whole line")).toHaveCount(1);
	expect(await inPlace("inbox")).toBe(3);

	await row(page, "Re: Bulk: whole line").click({ button: "right" });
	await page.getByRole("menuitem", { name: "Archive" }).click();
	await expect(note(page, "Conversation archived")).toBeVisible();
	await expect(row(page, "Re: Bulk: whole line")).toHaveCount(0);
	// Not one message of it is left in the inbox.
	expect(await inPlace("inbox")).toBe(0);
	expect(await inPlace("archive")).toBe(3);

	await undo(page, "Conversation archived");
	await expect(row(page, "Re: Bulk: whole line")).toHaveCount(1);
	expect(await inPlace("inbox")).toBe(3);
	expect(app.watch.errors).toEqual([]);
});

test("Newer and Older step across the end of a page, and are offered after a reload", async ({
	page,
	app,
}) => {
	const tag = Date.now();
	for (let n = 1; n <= 12; n++) {
		const subject = `Bulk: step ${tag} ${String(n).padStart(2, "0")}`;
		await app.deliver(mime({ subject, to: app.account.mailbox, text: "x" }));
	}
	const base = `/mailbox/${encodeURIComponent(app.account.mailbox)}`;
	await page.goto(`${base}/settings`);
	await choose(page.getByRole("combobox", { name: "Conversations on a page" }), "10");
	const lines = row(page, `Bulk: step ${tag}`);
	const subjectOf = async (line: ReturnType<typeof row>) =>
		(await line.textContent())?.match(new RegExp(`Bulk: step ${tag} \\d+`))?.[0] ?? "";
	// The subject of the open conversation; the rail has a heading of its own.
	const heading = page.getByRole("heading", { level: 2, name: /^Bulk: step / });
	const step = (name: "Newer" | "Older") => page.getByRole("button", { name, exact: true });

	// The inbox is newest first: the last line of page one and the first of page two are both ours.
	await page.goto(`${base}/emails/inbox`);
	await expect(lines).toHaveCount(10);
	const lastOfOne = await subjectOf(lines.last());
	await step("Older").click();
	await expect(page.getByText(/^11–\d+ of \d+$/)).toBeVisible();
	const firstOfTwo = await subjectOf(lines.first());
	expect(lastOfOne).not.toBe("");
	expect(firstOfTwo).not.toBe("");
	await step("Newer").click();
	await expect(page.getByText(/^1–10 of \d+$/)).toBeVisible();

	// Older from the last line of page one opens the first line of page two.
	await row(page, lastOfOne).click();
	await expect(heading).toHaveText(lastOfOne);
	await step("Older").click();
	await expect(heading).toHaveText(firstOfTwo);
	await expect(page).toHaveURL(/[?&]page=2(&|$)/);

	// After a reload both are offered, and Newer goes back across the end of the page.
	await page.reload();
	await expect(heading).toHaveText(firstOfTwo);
	await expect(step("Newer")).toBeEnabled();
	await expect(step("Older")).toBeEnabled();
	await step("Newer").click();
	await expect(heading).toHaveText(lastOfOne);
	await expect(page).not.toHaveURL(/[?&]page=/);

	// The key does the same, and the list behind turns with it.
	await page.keyboard.press("j");
	await expect(heading).toHaveText(firstOfTwo);
	await page.getByRole("button", { name: "Back to list" }).click();
	await expect(page.getByText(/^11–\d+ of \d+$/)).toBeVisible();
	await expect(row(page, firstOfTwo)).toBeVisible();
	expect(app.watch.errors).toEqual([]);
});

test("a person puts unread conversations first, and the choice stays", async ({ page, app }) => {
	for (const name of ["older", "newer"]) {
		await app.deliver(
			mime({ subject: `Bulk: order ${name}`, to: app.account.mailbox, text: name }),
		);
	}
	const base = `/mailbox/${encodeURIComponent(app.account.mailbox)}`;
	const search = `${base}/search?q=${encodeURIComponent('subject:"Bulk: order"')}`;
	const order = async () =>
		(await row(page, "Bulk: order").allTextContents()).map((text) =>
			text.includes("newer") ? "newer" : "older",
		);

	await page.goto(`${base}/emails/inbox`);
	await row(page, "Bulk: order newer").click({ button: "right" });
	await page.getByRole("menuitem", { name: "Mark as read" }).click();
	await expect(note(page, "Conversation marked as read")).toBeVisible();

	// Newest first until the person says otherwise; then the list is asked for in that order.
	await page.goto(search);
	await expect(row(page, "Bulk: order")).toHaveCount(2);
	expect(await order()).toEqual(["newer", "older"]);
	const asked = page.waitForRequest((request) => /\/search\?.*order=unread/.test(request.url()));
	await page.getByRole("button", { name: "Display" }).click();
	await page.getByRole("menuitemradio", { name: "Unread first" }).click();
	await asked;
	await page.keyboard.press("Escape");
	await expect.poll(order).toEqual(["older", "newer"]);

	// A place is asked for in the same order, and the choice stays (with the account, ADR-0012).
	const place = page.waitForRequest((request) => /\/emails\?.*order=unread/.test(request.url()));
	await page.goto(`${base}/emails/inbox`);
	await place;
	await page.goto(`${base}/settings`);
	const choice = page.getByRole("radiogroup", { name: "Order of a list" });
	await expect(choice.getByRole("radio", { name: "Unread first", exact: true })).toBeChecked();
	await choice.getByRole("radio", { name: "Newest first", exact: true }).check();
	await page.goto(search);
	await expect.poll(order).toEqual(["newer", "older"]);
	expect(app.watch.errors).toEqual([]);
});

// ── Snooze and mute (ADR-0010) ─────────────────────────────────────

/** The Message-ID a raw message carries, so that an answer joins its conversation. */
const messageIdOf = (raw: string) => /^Message-ID: <([^>]+)>/m.exec(raw)?.[1] ?? "";

test("a line is snoozed from its quick actions, waits in Snoozed with its time, and comes back", async ({
	page,
	app,
}) => {
	await app.deliver(mime({ subject: "Snooze: later", to: app.account.mailbox, text: "Not now" }));
	const box = encodeURIComponent(app.account.mailbox);
	await page.goto(`/mailbox/${box}/emails/inbox`);
	// The line is the parent of its own button: an outer element may carry the same class.
	const line = row(page, "Snooze: later").locator("xpath=..");
	await line.hover();
	// Exact: the line's own button is named after its subject, "Snooze: later".
	await line.getByRole("button", { name: "Snooze", exact: true }).click();
	// The pointer leaves the line for the menu: the button it hangs from stays, so it stays put.
	await page.mouse.move(5, 790);
	await expect(line.getByRole("button", { name: "Snooze", exact: true })).toBeVisible();
	await page.getByRole("menuitem", { name: /^Tomorrow/ }).click();
	await expect(note(page, /Snoozed until/)).toBeVisible();
	await expect(row(page, "Snooze: later")).toHaveCount(0);

	// Snoozed sits under Starred in the rail and lists it with the time it comes back.
	const rail = page.getByRole("navigation", { name: "Folders" });
	const names = await rail.getByRole("link").allInnerTexts();
	const starred = names.findIndex((name) => name.includes("Starred"));
	expect(names[starred + 1]).toContain("Snoozed");
	await rail.getByRole("link", { name: /Snoozed/ }).click();
	const snoozed = row(page, "Snooze: later").locator("xpath=..");
	await expect(snoozed).toBeVisible();
	await expect(snoozed.locator("[title^='Comes back']")).toBeVisible();

	// Opened, it says until when; Unsnooze brings it back to the Inbox now.
	await row(page, "Snooze: later").click();
	await expect(page.getByText(/^Snoozed until/)).toBeVisible();
	await page.getByRole("button", { name: "Unsnooze" }).click();
	await expect(note(page, "Back in the Inbox")).toBeVisible();
	await page.goto(`/mailbox/${box}/emails/inbox`);
	await expect(row(page, "Snooze: later")).toHaveCount(1);

	// A date and a time of one's own, shown back before it is taken.
	await line.hover();
	await line.getByRole("button", { name: "Snooze", exact: true }).click();
	await page.getByRole("menuitem", { name: "Pick a date and time" }).click();
	const dialog = page.getByRole("dialog", { name: "Snooze until" });
	await expect(dialog.getByText(/^It comes back/)).toBeVisible();
	await dialog.getByRole("button", { name: "Snooze", exact: true }).click();
	await expect(row(page, "Snooze: later")).toHaveCount(0);
	expect(await app.contacted()).toEqual([]);
});

test("a muted conversation leaves the Inbox, says so, and its later mail goes to Archive", async ({
	page,
	app,
}) => {
	const first = mime({ subject: "Mute: noisy thread", to: app.account.mailbox, text: "First" });
	await app.deliver(first);
	const box = encodeURIComponent(app.account.mailbox);
	await page.goto(`/mailbox/${box}/emails/inbox`);
	await row(page, "Mute: noisy thread").click({ button: "right" });
	await page.getByRole("menuitem", { name: "Mute" }).click();
	await expect(note(page, "Conversation muted")).toBeVisible();
	await expect(row(page, "Mute: noisy thread")).toHaveCount(0);

	// Later mail of it that is not sent to the mailbox directly goes to Archive.
	await app.deliver(
		mime({
			subject: "Re: Mute: noisy thread",
			to: "team@lists.test",
			text: "Second",
			inReplyTo: messageIdOf(first),
			headers: { Cc: app.account.mailbox },
		}),
	);
	await page.reload();
	await expect(row(page, "Mute: noisy thread")).toHaveCount(0);

	// Its line says it is muted, and is:muted finds it.
	await page.goto(`/mailbox/${box}/search?q=${encodeURIComponent("is:muted")}`);
	// A search lists messages: the first one and its answer are two lines, both muted.
	const line = row(page, "Mute: noisy thread").first().locator("xpath=..");
	await expect(line.getByRole("img", { name: "Muted" })).toBeVisible();

	// Opened, its header says so; Unmute takes the mark off.
	await row(page, "Mute: noisy thread").first().click();
	await expect(page.getByText(/^Muted\. Later mail of it goes to Archive/)).toBeVisible();
	await page.getByRole("button", { name: "More", exact: true }).first().click();
	await page.getByRole("menuitem", { name: "Unmute" }).click();
	await expect(note(page, "Conversation unmuted")).toBeVisible();
	await expect(page.getByText(/^Muted\. Later mail/)).toHaveCount(0);
	expect(await app.contacted()).toEqual([]);
});

test("Trash deletes whole lines in one request, a search in Trash goes as counted, and a label empties into Trash", async ({
	page,
	app,
}) => {
	const tag = Date.now();
	const box = encodeURIComponent(app.account.mailbox);
	const api = `/api/v1/mailboxes/${box}`;
	const many = 12;
	for (const text of ["first", "second", "third"]) {
		await app.deliver(
			mime({
				subject: `Re: Bulk: gone ${tag}`,
				to: app.account.mailbox,
				text,
				inReplyTo: `gone-${tag}@sender.test`,
			}),
		);
	}
	for (let n = 0; n < many; n++) {
		await app.deliver(
			mime({ subject: `Bulk: found ${tag} ${n}`, to: app.account.mailbox, text: "x" }),
		);
	}
	for (const n of [1, 2]) {
		await app.deliver(
			mime({ subject: `Bulk: labelled ${tag} ${n}`, to: app.account.mailbox, text: "x" }),
		);
	}
	const found = async (subject: string, place?: string) => {
		const where = place === undefined ? "" : `&folder=${place}`;
		const answer = await page.request.get(
			`${api}/search?subject=${encodeURIComponent(subject)}${where}`,
		);
		return (await answer.json()) as { totalCount: number; emails: { id: string }[] };
	};
	const toTrash = [
		...(await found(`Bulk: gone ${tag}`)).emails,
		...(await found(`Bulk: found ${tag}`)).emails,
	].map((email) => email.id);
	const moved = await page.request.post(`${api}/bulk`, {
		data: { ids: toTrash, change: { move: "trash" } },
		headers: { origin: BASE },
	});
	expect(moved.status()).toBe(200);
	expect((await found(`Bulk: gone ${tag}`, "trash")).totalCount).toBe(3);
	const emptying: string[] = [];
	page.on("request", (request) => {
		if (request.method() === "POST" && request.url().includes("/empty"))
			emptying.push(request.url());
	});
	const asking = page.getByRole("alertdialog");

	// A ticked line of Trash: one request after the question, and every message of it goes.
	await page.goto(`/mailbox/${box}/emails/trash`);
	await select(page, `Re: Bulk: gone ${tag}`).check();
	await page.getByRole("button", { name: "Delete forever" }).first().click();
	await expect(asking.getByText("Delete this conversation forever?")).toBeVisible();
	await asking.getByRole("button", { name: "Delete forever" }).click();
	await expect(note(page, "Conversation deleted forever")).toBeVisible();
	await expect(row(page, `Re: Bulk: gone ${tag}`)).toHaveCount(0);
	expect(emptying).toHaveLength(1);
	expect((await found(`Bulk: gone ${tag}`, "trash")).totalCount).toBe(0);

	// Everything a search finds in Trash: asked with the mailbox's count, then deleted for good.
	await page.goto(`/mailbox/${box}/settings`);
	await choose(page.getByRole("combobox", { name: "Conversations on a page" }), "10");
	const search = `in:trash subject:"Bulk: found ${tag}"`;
	await page.goto(`/mailbox/${box}/search?q=${encodeURIComponent(search)}`);
	await expect(row(page, `Bulk: found ${tag}`)).toHaveCount(10);
	await page.getByRole("checkbox", { name: "Select all conversations on this page" }).check();
	await page.getByRole("button", { name: "Select everything this search finds" }).click();
	await page.getByRole("button", { name: "Delete forever" }).first().click();
	await expect(asking.getByText(`Delete ${many} messages forever?`)).toBeVisible();
	await expect(asking.getByText("This cannot be undone.", { exact: false })).toBeVisible();
	await asking.getByRole("button", { name: "Cancel" }).click();
	expect((await found(`Bulk: found ${tag}`, "trash")).totalCount).toBe(many);
	await page.getByRole("button", { name: "Delete forever" }).first().click();
	await asking.getByRole("button", { name: "Delete forever" }).click();
	await expect(note(page, `${many} messages deleted forever`)).toBeVisible();
	await expect(row(page, `Bulk: found ${tag}`)).toHaveCount(0);
	expect((await found(`Bulk: found ${tag}`, "trash")).totalCount).toBe(0);

	// A label is emptied into Trash, with the count the mailbox gave, and taken back.
	const name = `Bulk-${tag}`;
	const made = await page.request.post(`${api}/labels`, {
		data: { name, color: 0 },
		headers: { origin: BASE },
	});
	expect(made.status()).toBe(201);
	const labelId = ((await made.json()) as { id: string }).id;
	for (const email of (await found(`Bulk: labelled ${tag}`)).emails) {
		const given = await page.request.put(`${api}/emails/${email.id}/labels`, {
			data: { add: [labelId], remove: [] },
			headers: { origin: BASE },
		});
		expect(given.status()).toBe(200);
	}
	await page.goto(`/mailbox/${box}/search?q=${encodeURIComponent(`label:${name}`)}`);
	await expect(row(page, `Bulk: labelled ${tag}`)).toHaveCount(2);
	await page.getByRole("button", { name: "Empty this label now" }).click();
	await expect(asking.getByText(`Empty the label ${name}?`)).toBeVisible();
	await expect(
		asking.getByText("goes to Trash: 2 conversations, 2 messages in all.", { exact: false }),
	).toBeVisible();
	await asking.getByRole("button", { name: "Empty label" }).click();
	await expect(note(page, "2 conversations moved to Trash")).toBeVisible();
	await expect(row(page, `Bulk: labelled ${tag}`)).toHaveCount(0);
	expect((await found(`Bulk: labelled ${tag}`, "trash")).totalCount).toBe(2);
	await undo(page, "2 conversations moved to Trash");
	await expect(row(page, `Bulk: labelled ${tag}`)).toHaveCount(2);
	expect(app.watch.dialogs).toEqual([]);
	expect(app.watch.errors).toEqual([]);
});
