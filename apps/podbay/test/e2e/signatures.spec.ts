// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a mailbox's signatures while a message is written (ADR-0022), as a person meets them.
 *
 * - a new message starts with the signature chosen for new messages, and an answer with the one
 *   chosen for answers, above the quoted text;
 * - the Signature menu of the window puts another in place of the one there, and None takes it
 *   out; the quoted text stays as it was;
 * - a draft opened again keeps the signature it has, though the defaults changed since;
 * - a signature saved in the settings and chosen for new messages is under the next one, and
 *   deleting it takes its default with it.
 *
 * The tests have a mailbox of their own: a signature in the mailbox the other tests share would
 * be in every message they write.
 */
import type { Page } from "@playwright/test";
import { asOwner, BASE, choose, expect, mime, test } from "./fixtures.ts";

const MAILBOX = "signatures@example.com";
const box = encodeURIComponent(MAILBOX);
const api = `/api/v1/mailboxes/${box}`;
const row = (page: Page, subject: string) =>
	page.getByRole("button", { name: new RegExp(subject) });

interface Copy {
	settings: Record<string, unknown> & {
		signatures?: { id?: string; name: string; html?: string }[];
	};
	rev: number;
}

/** Saves the mailbox's settings with `change` made on the stored copy, as its owner. */
async function saveSettings(change: (settings: Copy["settings"]) => Copy["settings"]) {
	const copy = (await (await asOwner(api, "GET", undefined)).json()) as Copy;
	const res = await asOwner(api, "PUT", { settings: change(copy.settings), rev: copy.rev });
	expect(res.status, "saving the settings of the mailbox").toBe(200);
	return ((await res.json()) as Copy).settings;
}

/** The ids of the two signatures of these tests, by name. */
const ids: Record<string, string> = {};

test.beforeAll(async () => {
	const made = await asOwner("/api/v1/mailboxes", "POST", { email: MAILBOX, name: "Signatures" });
	expect([201, 409], "making the mailbox of these tests").toContain(made.status);
	const saved = await saveSettings((settings) => ({
		...settings,
		signatures: [
			{ name: "Short", html: "<p>Short sign-off</p>" },
			{ name: "Full", html: "<p>Full sign-off, Support desk</p>" },
		],
		signatureFor: { new: null, answer: null },
	}));
	for (const one of saved.signatures ?? []) ids[one.name] = one.id ?? "";
	await saveSettings((settings) => ({
		...settings,
		signatureFor: { new: ids.Short, answer: ids.Full },
	}));
});

test.beforeEach(async ({ page, app }) => {
	await app.signIn();
	await page.setViewportSize({ width: 1280, height: 800 });
});

test("a new message starts with its signature, and the menu replaces it or takes it out", async ({
	page,
}) => {
	await page.goto(`/mailbox/${box}/emails/inbox`);
	await page.getByRole("button", { name: "Compose" }).click();
	const compose = page.getByRole("region", { name: "Compose" });
	const text = compose.locator(".ProseMirror");
	const signature = text.locator("[data-signature]");
	await expect(signature).toHaveText("Short sign-off");

	const menu = compose.getByRole("button", { name: "Signature", exact: true });
	await menu.click();
	await page.getByRole("menuitem", { name: "Full" }).click();
	await expect(signature).toHaveCount(1);
	await expect(signature).toHaveText("Full sign-off, Support desk");
	await expect(text).not.toContainText("Short sign-off");

	await menu.click();
	await page.getByRole("menuitem", { name: "None" }).click();
	await expect(signature).toHaveCount(0);
	await expect(text).not.toContainText("sign-off");

	// Chosen where there is none, it comes back under what is written.
	await text.click();
	await page.keyboard.type("Words of my own.");
	await menu.click();
	await page.getByRole("menuitem", { name: "Short" }).click();
	await expect(signature).toHaveText("Short sign-off");
	await expect(text).toContainText("Words of my own.");
	const order = await text.evaluate((root) => {
		const words = [...root.querySelectorAll("p")].find((p) => p.textContent === "Words of my own.");
		const block = root.querySelector("[data-signature]");
		return words && block ? words.compareDocumentPosition(block) : 0;
	});
	expect(order & 4, "the signature is under the words").toBe(4);
	await compose.getByRole("button", { name: "Discard" }).click();
});

test("an answer starts with the signature for answers, above the quoted text, and None leaves the quote", async ({
	page,
}) => {
	const subject = `Behaviour: signed answer ${Date.now().toString(36)}`;
	const res = await fetch(`${BASE}/cdn-cgi/local/email?from=ada@sender.test&to=${box}`, {
		method: "POST",
		body: mime({ subject, to: MAILBOX, html: "<p>A question for the desk</p>" }),
	});
	expect(res.status, "delivering a message").toBe(200);
	await page.goto(`/mailbox/${box}/emails/inbox`);
	await row(page, subject).click();
	await page.getByRole("button", { name: "Reply", exact: true }).click();

	const compose = page.getByRole("region", { name: "Compose" });
	const text = compose.locator(".ProseMirror");
	const quote = text.locator("blockquote");
	await expect(quote).toContainText("A question for the desk");
	const signature = text.locator("[data-signature]");
	await expect(signature).toHaveText("Full sign-off, Support desk");
	await expect(quote.locator("[data-signature]")).toHaveCount(0);
	const above = await text.evaluate((root) => {
		const block = root.querySelector("[data-signature]");
		const quoted = root.querySelector("blockquote");
		return block && quoted ? block.compareDocumentPosition(quoted) : 0;
	});
	expect(above & 4, "the signature is above the quoted text").toBe(4);
	const quoted = await quote.innerHTML();

	await compose.getByRole("button", { name: "Signature", exact: true }).click();
	await page.getByRole("menuitem", { name: "None" }).click();
	await expect(signature).toHaveCount(0);
	expect(await quote.innerHTML(), "the quoted text is as it was").toBe(quoted);
	await compose.getByRole("button", { name: "Discard" }).click();
});

test("a draft opened again keeps its signature, though the defaults changed since", async ({
	page,
}) => {
	const subject = `Behaviour: a signed draft ${Date.now().toString(36)}`;
	await page.goto(`/mailbox/${box}/emails/inbox`);
	await page.getByRole("button", { name: "Compose" }).click();
	const compose = page.getByRole("region", { name: "Compose" });
	await compose.getByLabel("To", { exact: true }).fill("someone@elsewhere.test");
	await compose.getByLabel("Subject").fill(subject);
	await expect(compose.locator("[data-signature]")).toHaveText("Short sign-off");
	await compose.getByRole("button", { name: "Save and close" }).click();
	await expect(compose).toHaveCount(0);

	// Another default for new messages, saved elsewhere.
	await saveSettings((settings) => ({
		...settings,
		signatureFor: { new: ids.Full, answer: ids.Full },
	}));
	try {
		await page.reload();
		await page
			.getByRole("navigation", { name: "Folders" })
			.getByRole("link", { name: /Drafts/ })
			.click();
		await row(page, subject).click();
		await page.getByRole("button", { name: "Edit", exact: true }).first().click();
		await expect(compose.locator("[data-signature]")).toHaveText("Short sign-off");
		await expect(compose.locator(".ProseMirror")).not.toContainText("Full sign-off");
		await compose.getByRole("button", { name: "Discard" }).click();
	} finally {
		await saveSettings((settings) => ({
			...settings,
			signatureFor: { new: ids.Short, answer: ids.Full },
		}));
	}
});

test("a signature saved in the settings and chosen for new messages is under the next new message", async ({
	page,
}) => {
	await page.goto(`/mailbox/${box}/settings?tab=signature`);
	await page.getByRole("button", { name: "Add a signature" }).click();
	const added = page.getByRole("group", { name: "New signature" });
	await added.getByLabel("Name").fill("Pod bay");
	await added.locator(".ProseMirror").click();
	await page.keyboard.type("Kind regards from the pod bay");
	await added.getByRole("button", { name: "Save signature" }).click();
	await expect(page.getByText("Signature saved")).toBeVisible();
	try {
		await choose(page.getByRole("combobox", { name: "For new messages" }), "Pod bay");
		// The app reads the mailbox again after a save. That answer is held back here, so that
		// "saved" said before it arrived would open a window without the signature.
		const held: Promise<void>[] = [];
		const mailboxRead = (url: URL) => /^\/api\/v1\/mailboxes(\/[^/]+)?$/.test(url.pathname);
		await page.route(mailboxRead, (route) => {
			if (route.request().method() !== "GET") return route.continue();
			const answered = new Promise((resolve) => setTimeout(resolve, 1000)).then(() =>
				route.continue(),
			);
			held.push(answered);
			return answered;
		});
		await page.getByRole("button", { name: "Save defaults" }).click();
		await expect(page.getByText("Defaults saved")).toBeVisible();
		await page.getByRole("button", { name: "Compose" }).click();
		await Promise.all(held);
		await page.unroute(mailboxRead);
		const compose = page.getByRole("region", { name: "Compose" });
		await expect(compose.locator("[data-signature]")).toHaveText("Kind regards from the pod bay");
		await compose.getByRole("button", { name: "Discard" }).click();

		// Deleted in the settings, with the default that named it.
		await page
			.getByRole("group", { name: "Pod bay" })
			.getByRole("button", { name: "Delete signature" })
			.click();
		await page
			.getByRole("alertdialog", { name: "Delete this signature?" })
			.getByRole("button", { name: "Delete signature" })
			.click();
		await expect(page.getByText("Signature deleted")).toBeVisible();
		await expect(page.getByRole("group", { name: "Pod bay" })).toHaveCount(0);
		await expect(page.getByRole("combobox", { name: "For new messages" })).toHaveText("None");
	} finally {
		// The tests after this one start with the two signatures of these tests and their defaults.
		await saveSettings((settings) => ({
			...settings,
			signatures: (settings.signatures ?? []).filter((one) => one.name !== "Pod bay"),
			signatureFor: { new: ids.Short, answer: ids.Full },
		}));
	}
});
