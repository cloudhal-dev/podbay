// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: the app as a phone shows it (#52). Writing is one tap away from the list and from an
 * open conversation. The window's actions hold in any language: the longest words the app has
 * must not push one of them off the screen, where nothing reaches it. The small controls a
 * finger presses have room for it.
 */
import type { Locator, Page } from "@playwright/test";
import { expect, makeMailbox, mime, test } from "./fixtures.ts";

const WIDTH = 375;

async function chooseLanguage(page: Page, base: string, group: string, name: string) {
	await page.goto(`${base}/settings`);
	await page
		.getByRole("radiogroup", { name: group })
		.getByRole("radio", { name, exact: true })
		.click();
}

test("on a phone in Turkish every action under the text is in reach, and Delete keeps its place when a draft is saved", async ({
	page,
	app,
}) => {
	await page.setViewportSize({ width: WIDTH, height: 812 });
	await app.signIn();
	const base = `/mailbox/${encodeURIComponent(app.account.mailbox)}`;
	await chooseLanguage(page, base, "Language", "Türkçe");
	await expect(page.locator("html")).toHaveAttribute("lang", "tr");
	try {
		await page.goto(`${base}/emails/inbox`);
		await expect(page.getByPlaceholder("Postalarda ara")).toBeVisible();
		// On a phone the rail with its button is closed; the key opens the writing window.
		await page.keyboard.press("c");
		const compose = page.getByRole("region", { name: "Oluştur" });
		await expect(compose).toBeVisible();
		const del = compose.getByRole("button", { name: "Sil", exact: true });
		// Where Delete is, how tall the bar is, and which action ends the row.
		const place = () =>
			del.evaluate((button) => {
				const bar = button.closest(".border-t") as HTMLElement;
				const actions = [...bar.querySelectorAll("button")].map((one) =>
					one.getBoundingClientRect(),
				);
				const own = button.getBoundingClientRect();
				return {
					x: own.x,
					y: own.y,
					right: own.right,
					barHeight: bar.getBoundingClientRect().height,
					rightmost: Math.max(...actions.map((one) => one.right)),
				};
			});
		const before = await place();

		// A saved draft adds its note to the row, the longest the row gets.
		await compose.getByRole("textbox", { name: "Konu" }).fill("Telefon");
		await compose.getByRole("button", { name: "Taslağı kaydet", exact: true }).click();
		await expect(compose.getByText("Kaydedildi", { exact: true })).toBeVisible();
		const after = await place();

		expect(after, "Delete keeps its place and the bar its height when the note comes").toEqual(
			before,
		);
		expect(after.right, "Delete ends the row").toBe(after.rightmost);
		const send = await compose.getByRole("button", { name: "Gönder", exact: true }).boundingBox();
		expect(
			after.x - ((send?.x ?? 0) + (send?.width ?? 0)),
			"Delete stands well away from Send",
		).toBeGreaterThanOrEqual(100);
		for (const name of ["Gönder", "Daha sonra gönder", "Dosya ekle", "Taslağı kaydet", "Sil"]) {
			const action = compose.getByRole("button", { name, exact: true });
			await expect(action, name).toBeVisible();
			const box = await action.boundingBox();
			expect(box?.x ?? -1, `${name} begins inside the screen`).toBeGreaterThanOrEqual(0);
			expect(
				(box?.x ?? 0) + (box?.width ?? 0),
				`${name} ends inside the screen`,
			).toBeLessThanOrEqual(WIDTH);
		}
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
			WIDTH,
		);
	} finally {
		await chooseLanguage(page, base, "Dil", "English");
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
	}
});

/** Where the button to write stands, and the last line of what scrolls behind it, scrolled to its end. */
async function lastLineAndButton(write: Locator, line: Locator) {
	await line.evaluate((element) => {
		let box: HTMLElement | null = element.parentElement;
		while (box && getComputedStyle(box).overflowY !== "auto") box = box.parentElement;
		if (box) box.scrollTop = box.scrollHeight;
	});
	const button = await write.boundingBox();
	const last = await line.boundingBox();
	return { buttonTop: button?.y ?? 0, lastBottom: (last?.y ?? 0) + (last?.height ?? 0) };
}

test("on a phone writing is one tap away from the list and from a conversation, the button gives way to the window, and a wide screen has only the rail's", async ({
	page,
	app,
}) => {
	await page.setViewportSize({ width: WIDTH, height: 812 });
	await app.signIn();
	const subject = "Phone: write from here";
	await app.deliver(mime({ subject, to: app.account.mailbox, text: "Hello from a phone." }));
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);

	// The rail, with its own Compose, is closed off the screen; the button to write is in the mail.
	const main = page.getByRole("main");
	const write = main.getByRole("button", { name: "Compose", exact: true });
	const compose = page.getByRole("region", { name: "Compose" });
	const line = main.locator('[id^="conversation-"]');
	await expect(line.filter({ hasText: subject }).first()).toBeVisible();
	await expect(write).toBeVisible();
	await expect(write).toBeInViewport({ ratio: 1 });
	const onList = await lastLineAndButton(write, line.last());
	expect(
		onList.lastBottom,
		"the list's last line comes out from under the button",
	).toBeLessThanOrEqual(onList.buttonTop);

	// One tap writes, and the button gives way to the window while it is open.
	await write.click();
	await expect(compose).toBeVisible();
	await expect(write).toHaveCount(0);
	await compose.getByRole("button", { name: "Discard" }).click();
	await expect(compose).toHaveCount(0);
	await expect(write).toBeVisible();

	// The same over an open conversation.
	await line.filter({ hasText: subject }).first().click();
	await expect(page.locator('iframe[title="Email content"]').first()).toBeVisible();
	await expect(write).toBeVisible();
	await expect(write).toBeInViewport({ ratio: 1 });
	const reply = main.getByRole("button", { name: "Reply", exact: true }).last();
	const onConversation = await lastLineAndButton(write, reply);
	expect(
		onConversation.lastBottom,
		"the answers under the conversation come out from under the button",
	).toBeLessThanOrEqual(onConversation.buttonTop);
	await write.click();
	await expect(compose).toBeVisible();
	await expect(write).toHaveCount(0);
	await compose.getByRole("button", { name: "Discard" }).click();
	await expect(compose).toHaveCount(0);

	// Where the rail stands beside the mail, its Compose is the one, and the floating one is gone.
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(write).toBeHidden();
	await expect(
		page.getByRole("complementary").getByRole("button", { name: "Compose", exact: true }),
	).toBeVisible();
});

/**
 * The area that takes a press on a control: its own box and its `::after`, which a press
 * reaches as a press on the control. `reached` says whether a press at the centre and just
 * inside each corner of that area lands on the control, so nothing covers it and no
 * neighbour's area takes a part of it.
 */
async function pressArea(control: Locator) {
	return control.evaluate((element) => {
		const own = element.getBoundingClientRect();
		const after = getComputedStyle(element, "::after");
		const real = after.content !== "none" && after.position === "absolute";
		const out = (side: "left" | "right" | "top" | "bottom") => {
			const inset = Number.parseFloat(after[side]);
			return real && Number.isFinite(inset) ? Math.max(0, -inset) : 0;
		};
		const area = {
			left: own.left - out("left"),
			right: own.right + out("right"),
			top: own.top - out("top"),
			bottom: own.bottom + out("bottom"),
		};
		const points = [
			[(area.left + area.right) / 2, (area.top + area.bottom) / 2],
			[area.left + 0.5, area.top + 0.5],
			[area.right - 0.5, area.top + 0.5],
			[area.left + 0.5, area.bottom - 0.5],
			[area.right - 0.5, area.bottom - 0.5],
		];
		// To a hundredth of a pixel, so a box at a fraction of a pixel compares as drawn.
		const px = (value: number) => Math.round(value * 100) / 100;
		return {
			x: own.left,
			width: px(area.right - area.left),
			height: px(area.bottom - area.top),
			drawn: { width: px(own.width), height: px(own.height) },
			reached: points.every(([x, y]) => {
				const hit = document.elementFromPoint(x, y);
				return hit !== null && element.contains(hit);
			}),
			// Each point that misses, and what it reaches instead, so a failure says where.
			missed: points.flatMap(([x, y]) => {
				const hit = document.elementFromPoint(x, y);
				if (hit !== null && element.contains(hit)) return [];
				const what = hit
					? `${hit.tagName.toLowerCase()}${hit.getAttribute("aria-label") ? ` "${hit.getAttribute("aria-label")}"` : ""} .${String(hit.className).slice(0, 60)}`
					: "nothing";
				return [`(${Math.round(x)}, ${Math.round(y)}) reaches ${what}`];
			}),
		};
	});
}

/** A press needs this much room, each way, in CSS pixels. */
const FINGER = 44;

test("on a phone the box and the star of a line and every button of a conversation's bar have room for a finger, and a wide screen draws them as before", async ({
	page,
	app,
}) => {
	await page.setViewportSize({ width: WIDTH, height: 812 });
	await app.signIn();
	const subject = "Phone: room for a finger";
	await app.deliver(mime({ subject, to: app.account.mailbox, text: "Press me." }));
	await page.goto(`/mailbox/${encodeURIComponent(app.account.mailbox)}/emails/inbox`);

	const main = page.getByRole("main");
	const conversation = main.locator('[id^="conversation-"]').filter({ hasText: subject }).first();
	await expect(conversation).toBeVisible();
	const row = conversation.locator("xpath=..");
	const box = row.getByRole("checkbox");
	const star = row.getByRole("button", { name: "Star", exact: true });
	for (const [name, control] of [
		["the box", box],
		["the star", star],
	] as const) {
		const area = await pressArea(control);
		expect(area.width, `${name} is wide enough for a finger`).toBeGreaterThanOrEqual(FINGER);
		expect(area.height, `${name} is tall enough for a finger`).toBeGreaterThanOrEqual(FINGER);
		expect(area.reached, `a press anywhere on the area of ${name} reaches it`).toBe(true);
	}
	// Pressing the edge of the box's area ticks it, and the star's area leaves it alone.
	const boxArea = await box.boundingBox();
	await page.mouse.click((boxArea?.x ?? 0) + (boxArea?.width ?? 0) + 12, (boxArea?.y ?? 0) + 8);
	await expect(box).toBeChecked();
	await expect(star).toHaveAttribute("aria-pressed", "false");
	await box.click();
	await expect(box).not.toBeChecked();

	// The bar of an open conversation: each of its buttons, in the screen and with room.
	await conversation.click();
	// The frame stands at its size before anything is measured: until then the page may still move.
	await expect(page.locator('iframe[title="Email content"]').first()).toHaveAttribute(
		"data-sized",
		"true",
	);
	const back = main.getByRole("button", { name: "Back to list", exact: true });
	const bar = back.locator("xpath=..");
	const buttons = await bar.getByRole("button").all();
	expect(buttons.length, "the bar has its buttons").toBeGreaterThanOrEqual(5);
	for (const button of buttons) {
		const name = (await button.getAttribute("aria-label")) ?? (await button.textContent());
		await expect(button, `${name} is wholly on the screen`).toBeInViewport({ ratio: 1 });
		// Asked again for a moment: a part of the page that is still settling is not the rule.
		await expect
			.poll(async () => (await pressArea(button)).missed, {
				message: `a press anywhere on the area of ${name} reaches it`,
				timeout: 3_000,
			})
			.toEqual([]);
		const area = await pressArea(button);
		expect(area.width, `${name} is wide enough for a finger`).toBeGreaterThanOrEqual(FINGER);
		expect(area.height, `${name} is tall enough for a finger`).toBeGreaterThanOrEqual(FINGER);
	}
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		WIDTH,
	);
	// What gave way to the room is at the top of More.
	await bar.getByRole("button", { name: "More", exact: true }).click();
	const menu = page.getByRole("menu");
	for (const name of ["Star", "Report spam", "Newer", "Older"]) {
		await expect(menu.getByRole("menuitem", { name, exact: true }), name).toBeVisible();
	}
	await menu.getByRole("menuitem", { name: "Star", exact: true }).click();
	await expect(menu).toHaveCount(0);
	await bar.getByRole("button", { name: "More", exact: true }).click();
	await expect(menu.getByRole("menuitem", { name: "Unstar", exact: true })).toBeVisible();
	await page.keyboard.press("Escape");

	// A wide screen draws the line and the bar as it did before: the box Kumo's, the star and
	// the bar's buttons 26 px, every one of them in the bar, and no area grown.
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(bar.getByRole("button", { name: "Report spam", exact: true })).toBeVisible();
	await expect(bar.getByRole("button", { name: "Unstar", exact: true })).toBeVisible();
	await expect(bar.getByRole("button", { name: "Newer", exact: true })).toBeVisible();
	await expect(bar.getByRole("button", { name: "Older", exact: true })).toBeVisible();
	for (const button of await bar.getByRole("button").all()) {
		const name = (await button.getAttribute("aria-label")) ?? "";
		if (!name) continue;
		const area = await pressArea(button);
		expect(area.drawn, `${name} is drawn at its size`).toEqual({ width: 26, height: 26 });
		expect({ width: area.width, height: area.height }, `${name} takes a press on itself`).toEqual(
			area.drawn,
		);
	}
	await back.click();
	const wideRow = main
		.locator('[id^="conversation-"]')
		.filter({ hasText: subject })
		.first()
		.locator("xpath=..");
	const rowBox = await wideRow.boundingBox();
	expect(rowBox?.height, "a line is as tall as before").toBe(40);
	const wideBox = await pressArea(wideRow.getByRole("checkbox"));
	expect(wideBox.drawn).toEqual({ width: 16, height: 16 });
	expect({ width: wideBox.width, height: wideBox.height }, "the box keeps Kumo's own area").toEqual(
		{ width: 40, height: 32 },
	);
	const wideStar = await pressArea(wideRow.getByRole("button", { name: "Unstar", exact: true }));
	expect(wideStar.drawn).toEqual({ width: 26, height: 26 });
	expect({ width: wideStar.width, height: wideStar.height }).toEqual(wideStar.drawn);
	expect(wideBox.x - (rowBox?.x ?? 0), "the box stands where it stood").toBeCloseTo(16, 1);
	expect(wideStar.x - (rowBox?.x ?? 0), "the star stands where it stood").toBeCloseTo(44, 1);
});

test("a reading pane the screen has no room for is not offered as if it could open, and says why", async ({
	page,
	app,
}) => {
	const why =
		"This screen has no room for a reading pane, so a conversation opens in place of the list.";
	await page.setViewportSize({ width: WIDTH, height: 667 });
	await app.signIn();
	const base = `/mailbox/${encodeURIComponent(app.account.mailbox)}`;

	// A phone: the Display menu is not in its bar, and the settings dim both panes.
	await page.goto(`${base}/emails/inbox`);
	await expect(page.getByPlaceholder("Search mail")).toBeVisible();
	await expect(page.getByRole("button", { name: "Display", exact: true })).toBeHidden();
	await page.goto(`${base}/settings`);
	const pane = page.getByRole("radiogroup", { name: "Reading pane" });
	await expect(pane.getByRole("radio", { name: "In place of the list" })).toBeEnabled();
	await expect(pane.getByRole("radio", { name: "Beside the list, on its right" })).toBeDisabled();
	await expect(pane.getByRole("radio", { name: "Under the list" })).toBeDisabled();
	await expect(page.getByText(why, { exact: true })).toBeVisible();

	// A window with the menu but room for neither pane: the menu dims both and says why.
	await page.setViewportSize({ width: 900, height: 600 });
	await page.goto(`${base}/emails/inbox`);
	const display = page.getByRole("button", { name: "Display", exact: true });
	await display.click();
	const menu = page.getByRole("menu");
	await expect(menu.getByRole("menuitemradio", { name: "No split" })).toBeEnabled();
	await expect(menu.getByRole("menuitemradio", { name: "Right of the list" })).toBeDisabled();
	await expect(menu.getByRole("menuitemradio", { name: "Below the list" })).toBeDisabled();
	await expect(menu.getByText(why, { exact: true })).toBeVisible();
	await page.keyboard.press("Escape");

	// A laptop has room for both, and nothing is dimmed.
	await page.setViewportSize({ width: 1280, height: 800 });
	await display.click();
	for (const name of ["No split", "Right of the list", "Below the list"]) {
		await expect(menu.getByRole("menuitemradio", { name }), name).toBeEnabled();
	}
	await expect(menu.getByText(why, { exact: true })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await page.goto(`${base}/settings`);
	await expect(pane.getByRole("radio", { name: "Beside the list, on its right" })).toBeEnabled();
	await expect(pane.getByRole("radio", { name: "Under the list" })).toBeEnabled();
	await expect(page.getByText(why, { exact: true })).toHaveCount(0);
});

/**
 * How a piece of text is laid out in its rows: the text of each row, whether any of it is cut
 * off, and for each break that is not at an `@` or before a dot whether it had to be: the
 * piece between such places is wider than the row by itself.
 */
async function rowsOf(text: Locator) {
	return text.evaluate((element) => {
		const range = document.createRange();
		const rows: string[] = [];
		let top: number | null = null;
		const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const content = node.textContent ?? "";
			for (let index = 0; index < content.length; index++) {
				range.setStart(node, index);
				range.setEnd(node, index + 1);
				const box = range.getClientRects()[0];
				if (box && (top === null || box.top > top + 2)) {
					rows.push("");
					top = box.top;
				}
				rows[rows.length - 1] += content[index];
			}
		}
		const style = getComputedStyle(element);
		const pen = document.createElement("canvas").getContext("2d");
		if (pen) pen.font = style.font;
		const room = element.clientWidth;
		const whole = rows.join("");
		const unforced: string[] = [];
		let at = 0;
		for (const row of rows.slice(0, -1)) {
			at += row.length;
			const sensible = whole[at - 1] === "@" || whole[at] === ".";
			if (sensible) continue;
			// The piece the break fell in, from the place before it to the place after it.
			let from = at;
			while (from > 0 && whole[from - 1] !== "@" && whole[from] !== ".") from--;
			let to = at;
			while (to < whole.length && whole[to - 1] !== "@" && whole[to] !== ".") to++;
			const piece = whole.slice(from, to);
			if ((pen?.measureText(piece).width ?? 0) <= room) unforced.push(piece);
		}
		return {
			rows,
			cut: element.scrollWidth > element.clientWidth || style.textOverflow === "ellipsis",
			right: element.getBoundingClientRect().right,
			unforced,
		};
	});
}

test("on a phone the list of mailboxes shows a long address whole, on a second row from its @ or a dot", async ({
	page,
	app,
}) => {
	await page.setViewportSize({ width: WIDTH, height: 812 });
	await app.signIn();
	const address = "a-rather-long-mailbox-on-a-phone@example.com";
	await makeMailbox(page, address, address);
	await page.goto("/");
	const line = page.getByRole("link").filter({ hasText: address }).first();
	await expect(line).toBeVisible();
	const [name, email] = await line.locator("div.min-w-0 > div").all();
	for (const [what, text] of [
		["the name", name],
		["the address", email],
	] as const) {
		await expect(text, what).toHaveText(address);
		const laid = await rowsOf(text);
		expect(laid.rows.join(""), `${what} is all there`).toBe(address);
		expect(laid.cut, `nothing of ${what} is cut off`).toBe(false);
		expect(laid.right, `${what} ends on the screen`).toBeLessThanOrEqual(WIDTH);
		expect(laid.rows.length, `${what} takes a second row`).toBeGreaterThanOrEqual(2);
		expect(laid.unforced, `${what} breaks at its @ or a dot where it can`).toEqual([]);
	}

	// A wide screen has room for it in one row, as before.
	await page.setViewportSize({ width: 1280, height: 800 });
	const wide = await rowsOf(email);
	expect(wide.rows).toEqual([address]);
});

test("on a phone the rail slides over the mail from the main menu, and a place, the shade or Compose closes it", async ({
	page,
	app,
}) => {
	await page.setViewportSize({ width: WIDTH, height: 812 });
	await app.signIn();
	const base = `/mailbox/${encodeURIComponent(app.account.mailbox)}`;
	await page.goto(`${base}/emails/inbox`);
	await expect(page.getByPlaceholder("Search mail")).toBeVisible();

	// Closed, the rail is off the screen; the main menu brings it in, whole.
	const rail = page.getByRole("complementary");
	const menu = page.getByRole("button", { name: "Main menu", exact: true });
	await expect(rail).not.toBeInViewport();
	await menu.click();
	await expect(rail).toBeInViewport({ ratio: 1 });

	// A place opens and the rail gets out of the way.
	await rail
		.getByRole("navigation", { name: "Folders" })
		.getByRole("link", { name: /^Sent\b/ })
		.click();
	await expect(page).toHaveURL(/\/emails\/sent$/);
	await expect(rail).not.toBeInViewport();

	// The shade beside it closes it too.
	await menu.click();
	await expect(rail).toBeInViewport({ ratio: 1 });
	await page
		.getByRole("button", { name: "Close sidebar", exact: true })
		.click({ position: { x: WIDTH - 20, y: 400 } });
	await expect(rail).not.toBeInViewport();

	// Its Compose writes, and the window is not under the rail.
	await menu.click();
	await expect(rail).toBeInViewport({ ratio: 1 });
	await rail.getByRole("button", { name: "Compose", exact: true }).click();
	const compose = page.getByRole("region", { name: "Compose" });
	await expect(compose).toBeVisible();
	await expect(rail).not.toBeInViewport();
	await compose.getByRole("textbox", { name: "Subject" }).fill("From the rail");
	await expect(compose.getByRole("textbox", { name: "Subject" })).toHaveValue("From the rail");
	await compose.getByRole("button", { name: "Discard" }).click();
	await expect(compose).toHaveCount(0);
});

test("on a phone the administration area fits, its menu closes behind a page, and a row's menu is in reach", async ({
	page,
	app,
}) => {
	await page.setViewportSize({ width: WIDTH, height: 812 });
	await app.signIn();
	const mailbox = encodeURIComponent(app.account.mailbox);
	for (const path of [
		"/admin",
		"/admin/people",
		"/admin/invitations",
		"/admin/mailboxes",
		`/admin/mailboxes/${mailbox}`,
		"/admin/audit",
		"/admin/settings",
	]) {
		await page.goto(path);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		const wide = await page.evaluate(() => {
			const main = document.querySelector("main") as HTMLElement;
			return Math.max(
				document.documentElement.scrollWidth - document.documentElement.clientWidth,
				main.scrollWidth - main.clientWidth,
			);
		});
		expect(wide, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
	}

	// The menu is a sheet over the page, and a page chosen from it puts it away.
	await page.getByRole("button", { name: "Show the menu" }).click();
	const rail = page.getByRole("navigation", { name: "Administration" });
	await rail.getByRole("link", { name: "People" }).click();
	await expect(page).toHaveURL(/\/admin\/people$/);
	await expect(rail).not.toBeInViewport();

	// The button at the end of a row is wholly on the screen, and so is its menu.
	const button = page.getByRole("button", {
		name: `Actions for ${app.account.email}`,
		exact: true,
	});
	await expect(button).toBeInViewport({ ratio: 1 });
	await button.click();
	await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
});
