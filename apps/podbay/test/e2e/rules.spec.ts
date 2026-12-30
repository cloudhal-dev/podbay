// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: a mailbox has rules for its incoming mail (ADR-0008), as a person meets them.
 *
 * - a filter is made in the settings, files mail that arrives from then on, and is deleted;
 * - "Block the sender" on a message sends that sender's next mail to Spam, and unblocking in
 *   the settings ends it;
 * - "Not spam" offers to trust a sender the platform proved (ADR-0035), to an owner, for one
 *   message; a trusted sender's proven mail then passes a block of the whole domain, and an
 *   address is taken off the one list before it goes on the other;
 * - "Filter messages like this" opens a new filter that starts with the sender;
 * - the automatic reply is turned on in the settings, answers a person once in the mailbox's
 *   own name, and stops when it is turned off;
 * - the automatic reply can answer only people the mailbox has written to (ADR-0023): the choice
 *   is off until it is turned on, says what it does, and a stranger is then not answered;
 * - a reply saved elsewhere with HTML is saved from the settings as the words they show, so
 *   nobody becomes the sender of markup they did not see.
 *
 * The tests have a mailbox of their own: a blocked sender or an automatic reply in the mailbox
 * the other tests share would change what they see.
 */
import type { Page } from "@playwright/test";
import { BASE, choose, expect, idOf, ownerSignsIn, ownersMailbox, test } from "./fixtures.ts";

const MAILBOX = "rules@example.com";
const box = () => idOf(MAILBOX);
const api = (path: string) => `/api/v1/mailboxes/${box()}${path}`;
const place = (name: string) => `/mailbox/${box()}/emails/${name}`;
const settings = (tab: string) => `/mailbox/${box()}/settings?tab=${tab}`;
const row = (page: Page, subject: string) =>
	page.getByRole("button", { name: new RegExp(subject) });

let sequence = 0;
/** A word no other test uses, so that a filter of this test matches this test's mail only. */
const unique = (word: string) => `${word}${Date.now().toString(36)}${++sequence}`;

/** Delivers a message to the mailbox of these tests. `envelope` is who a reply would go to. */
async function arrives(message: {
	from: string;
	subject: string;
	envelope?: string;
	/** What the platform says of DMARC, for this domain, in the field it puts in front. */
	dmarc?: { result: "pass" | "fail"; domain: string };
}) {
	const { dmarc } = message;
	const raw = [
		...(dmarc === undefined
			? []
			: [
					`Authentication-Results: mx.cloudflare.net; dkim=${dmarc.result} header.d=${dmarc.domain}; dmarc=${dmarc.result} header.from=${dmarc.domain} policy.dmarc=none; arc=none`,
				]),
		`From: ${message.from}`,
		`To: ${MAILBOX}`,
		`Subject: ${message.subject}`,
		`Message-ID: <${unique("rules")}@sender.test>`,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=utf-8",
		"",
		"Words of a message that arrived.",
		"",
	].join("\r\n");
	const envelope = encodeURIComponent(message.envelope ?? "ada@sender.test");
	const res = await fetch(
		`${BASE}/cdn-cgi/local/email?from=${envelope}&to=${encodeURIComponent(MAILBOX)}`,
		{
			method: "POST",
			body: raw,
		},
	);
	expect(res.status, "delivering a message").toBe(200);
}

interface Listed {
	id: string;
	subject: string;
	recipient: string;
}
/** The messages of a place, as the API shows them to the signed-in person. */
async function listed(page: Page, folder: string): Promise<Listed[]> {
	const res = await page.request.get(api(`/emails?folder=${folder}`));
	return ((await res.json()) as { emails: Listed[] }).emails;
}
const subjects = async (page: Page, folder: string) =>
	(await listed(page, folder)).map((email) => email.subject);

test.beforeAll(async () => {
	await ownersMailbox(MAILBOX, "Rules");
});

test.beforeEach(async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
});

test.afterEach(async ({ page }) => {
	const list = (await (await page.request.get(api("/trusted-senders"))).json()) as {
		senders?: { sender: string }[];
	};
	for (const one of list.senders ?? []) {
		await page.request.delete(api("/trusted-senders"), {
			data: { sender: one.sender },
			headers: { origin: BASE },
		});
	}
	// What a test made is taken back, so the next starts with a mailbox without rules.
	const held = (await (await page.request.get(api("/rules"))).json()) as {
		rules?: unknown[];
		blocked?: { sender: string }[];
	};
	if ((held.rules ?? []).length > 0) {
		await page.request.put(api("/rules"), { data: { rules: [] }, headers: { origin: BASE } });
	}
	for (const one of held.blocked ?? []) {
		await page.request.delete(api("/blocked-senders"), {
			data: { sender: one.sender },
			headers: { origin: BASE },
		});
	}
});

test("a filter made in the settings files mail that arrives from then on, and is deleted there", async ({
	page,
	app,
}) => {
	await app.signIn();
	const word = unique("invoice");
	await arrives({ from: "Ada <ada@sender.test>", subject: `${word} before the filter` });

	await page.goto(settings("filters"));
	await expect(page.getByText("This mailbox has no filters yet.")).toBeVisible();
	await page.getByRole("button", { name: "New filter" }).click();
	const dialog = page.getByRole("dialog", { name: "New filter" });
	// A filter needs something to look for and something to do before it can be made.
	await expect(dialog.getByRole("button", { name: "Create filter" })).toBeDisabled();
	await dialog.getByLabel("The subject contains").fill(word.toUpperCase());
	await expect(dialog.getByText("Say at least one thing the filter does.")).toBeVisible();
	await choose(dialog.getByRole("combobox", { name: "Where it goes" }), "Skip the Inbox");
	await dialog.getByRole("checkbox", { name: "Star it" }).check();
	await dialog.getByRole("button", { name: "Create filter" }).click();
	await expect(dialog).toBeHidden();

	// The filter is listed in words, with what it looks for and what it does.
	await expect(page.getByText(`The subject contains ${word.toUpperCase()}`)).toBeVisible();
	await expect(page.getByText("Skip the Inbox")).toBeVisible();
	await expect(page.getByText("Star it")).toBeVisible();

	// Mail that arrives now is filed; what was here before the filter stays where it was.
	await arrives({ from: "Ada <ada@sender.test>", subject: `${word} after the filter` });
	await expect.poll(() => subjects(page, "archive")).toContain(`${word} after the filter`);
	expect(await subjects(page, "inbox")).toContain(`${word} before the filter`);
	expect(await subjects(page, "inbox")).not.toContain(`${word} after the filter`);
	await page.goto(place("archive"));
	await expect(row(page, `${word} after the filter`)).toBeVisible();

	// Deleting it asks first, and deletes no mail.
	await page.goto(settings("filters"));
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	const asking = page.getByRole("alertdialog", { name: "Delete this filter?" });
	await asking.getByRole("button", { name: "Delete filter" }).click();
	await expect(page.getByText("This mailbox has no filters yet.")).toBeVisible();
	await arrives({ from: "Ada <ada@sender.test>", subject: `${word} once it is gone` });
	await expect.poll(() => subjects(page, "inbox")).toContain(`${word} once it is gone`);
	expect(await subjects(page, "archive")).toContain(`${word} after the filter`);

	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("blocking the sender of a message sends their next mail to Spam, and unblocking ends it", async ({
	page,
	app,
}) => {
	await app.signIn();
	const word = unique("offer");
	const mallory = `mallory-${word}@blocked.test`;
	await arrives({ from: `Mallory <${mallory}>`, subject: `${word} first` });

	await page.goto(place("inbox"));
	await row(page, `${word} first`).click();
	await page.getByRole("button", { name: "More for this message" }).click();
	await page.getByRole("menuitem", { name: "Block the sender", exact: true }).click();
	// The app asks first, in its own dialog, and says what blocking does.
	const asking = page.getByRole("alertdialog", { name: `Block ${mallory}?` });
	await expect(asking.getByText(/will go to Spam when it arrives/)).toBeVisible();
	await asking.getByRole("button", { name: "Block", exact: true }).click();
	await expect(page.getByText(`${mallory} is blocked`)).toBeVisible();

	// What is already here stays; what arrives now goes to Spam; other senders are not touched.
	await arrives({ from: `Mallory <${mallory}>`, subject: `${word} second` });
	await arrives({ from: "Ada <ada@sender.test>", subject: `${word} from someone else` });
	await expect.poll(() => subjects(page, "spam")).toContain(`${word} second`);
	await expect.poll(() => subjects(page, "inbox")).toContain(`${word} from someone else`);
	expect(await subjects(page, "inbox")).toContain(`${word} first`);
	expect(await subjects(page, "inbox")).not.toContain(`${word} second`);
	// The message's menu now offers to unblock in place of blocking.
	await page.goto(place("inbox"));
	await row(page, `${word} first`).click();
	await page.getByRole("button", { name: "More for this message" }).click();
	await expect(page.getByRole("menuitem", { name: "Unblock the sender" })).toBeVisible();
	await expect(page.getByRole("menuitem", { name: "Block the sender", exact: true })).toHaveCount(
		0,
	);
	await page.keyboard.press("Escape");

	// The settings list who is blocked, and unblocking is there.
	await page.goto(settings("filters"));
	const blocked = page.getByRole("region", { name: "Blocked senders" });
	await expect(blocked.getByText(mallory)).toBeVisible();
	await blocked.getByRole("button", { name: "Unblock" }).click();
	await expect(blocked.getByText("This mailbox blocks no sender.")).toBeVisible();
	await arrives({ from: `Mallory <${mallory}>`, subject: `${word} third` });
	await expect.poll(() => subjects(page, "inbox")).toContain(`${word} third`);

	// A whole domain is blocked from the settings, and what is not one is refused in words.
	await blocked.getByLabel("An address or a domain").fill("not an address");
	await blocked.getByRole("button", { name: "Block", exact: true }).click();
	await expect(page.getByText("Give an address, or a domain such as example.com.")).toBeVisible();
	await blocked.getByLabel("An address or a domain").fill("Blocked.test");
	await blocked.getByRole("button", { name: "Block", exact: true }).click();
	await expect(blocked.getByText("Everyone at blocked.test")).toBeVisible();
	await arrives({ from: `Someone <other-${word}@blocked.test>`, subject: `${word} fourth` });
	await expect.poll(() => subjects(page, "spam")).toContain(`${word} fourth`);

	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("“Not spam” offers to trust a proven sender, whose mail then passes a block of the domain", async ({
	page,
	app,
}) => {
	await app.signIn();
	const word = unique("partner");
	const domain = "partner.test";
	const ilse = `ilse-${word}@${domain}`;
	const pass = { result: "pass", domain } as const;
	const offer = page.getByText(`Trust mail proven to be from ${ilse}?`);
	const trust = page.getByRole("button", { name: "Trust", exact: true });
	const blocking = await page.request.post(api("/blocked-senders"), {
		data: { sender: domain },
		headers: { origin: BASE },
	});
	expect(blocking.status()).toBe(201);
	await arrives({ from: `Ilse <${ilse}>`, subject: `${word} proven`, dmarc: pass });
	const fail = { result: "fail", domain } as const;
	await arrives({ from: `Ilse <${ilse}>`, subject: `${word} unproven`, dmarc: fail });
	await expect.poll(() => subjects(page, "spam")).toContain(`${word} proven`);
	await expect.poll(() => subjects(page, "spam")).toContain(`${word} unproven`);

	// A message nothing is proven about is moved, and nothing is offered.
	const notSpam = async (subject: string) => {
		await page.goto(place("spam"));
		await row(page, subject).click();
		await page.getByRole("button", { name: "Not spam" }).first().click();
		await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
	};
	await notSpam(`${word} unproven`);
	await expect(offer).toHaveCount(0);
	await expect(trust).toHaveCount(0);

	// The proven one offers it beside Undo, and taking it says what is trusted.
	await notSpam(`${word} proven`);
	await expect(offer).toBeVisible();
	await trust.click();
	await expect(page.getByText(`Mail proven to be from ${ilse} is trusted`)).toBeVisible();

	// Her proven mail reaches the Inbox though her domain is blocked; what is not proven does not.
	await arrives({ from: `Ilse <${ilse}>`, subject: `${word} next`, dmarc: pass });
	await arrives({ from: `Ilse <${ilse}>`, subject: `${word} forged`, dmarc: fail });
	await expect.poll(() => subjects(page, "inbox")).toContain(`${word} next`);
	await expect.poll(() => subjects(page, "spam")).toContain(`${word} forged`);

	// The settings list her. Blocking her address asks to take her off that list first.
	await page.goto(settings("filters"));
	const trusted = page.getByRole("region", { name: "Trusted senders" });
	const blocked = page.getByRole("region", { name: "Blocked senders" });
	await expect(trusted.getByText(ilse)).toBeVisible();
	const block = async () => {
		await blocked.getByLabel("An address or a domain").fill(ilse);
		await blocked.getByRole("button", { name: "Block", exact: true }).click();
	};
	const asking = page.getByRole("alertdialog", { name: `Stop trusting ${ilse} and block it?` });
	await block();
	await asking.getByRole("button", { name: "Cancel" }).click();
	await expect(trusted.getByText(ilse)).toBeVisible();
	await block();
	await asking.getByRole("button", { name: "Stop trusting and block" }).click();
	await expect(blocked.getByText(ilse)).toBeVisible();
	await expect(trusted.getByText("This mailbox trusts no sender.")).toBeVisible();

	// The other way round the app asks as well; then she is taken off with Remove.
	await arrives({ from: `Ilse <${ilse}>`, subject: `${word} again`, dmarc: pass });
	await expect.poll(() => subjects(page, "spam")).toContain(`${word} again`);
	await notSpam(`${word} again`);
	await expect(offer).toBeVisible();
	await trust.click();
	const unblocking = page.getByRole("alertdialog", { name: `Unblock ${ilse} and trust it?` });
	await unblocking.getByRole("button", { name: "Unblock and trust" }).click();
	await expect(page.getByText(`Mail proven to be from ${ilse} is trusted`)).toBeVisible();
	await page.goto(settings("filters"));
	await expect(blocked.getByText(ilse)).toHaveCount(0);
	await trusted.getByRole("button", { name: "Remove" }).click();
	await expect(trusted.getByText("This mailbox trusts no sender.")).toBeVisible();

	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("“Filter messages like this” starts a new filter with the sender of the message", async ({
	page,
	app,
}) => {
	await app.signIn();
	const word = unique("news");
	const sender = `news-${word}@letters.test`;
	await arrives({ from: `Letters <${sender}>`, subject: `${word} issue one` });

	await page.goto(place("inbox"));
	await row(page, `${word} issue one`).click();
	await page.getByRole("button", { name: "More for this message" }).click();
	await page.getByRole("menuitem", { name: "Filter messages like this" }).click();
	const dialog = page.getByRole("dialog", { name: "New filter" });
	await expect(dialog.getByLabel("The sender", { exact: true })).toHaveValue(sender);
	await expect(dialog.getByRole("combobox", { name: "How the sender is compared" })).toHaveText(
		"is exactly",
	);
	await dialog.getByRole("checkbox", { name: "Mark as read" }).check();
	await choose(dialog.getByRole("combobox", { name: "Where it goes" }), "Move to Trash");
	await dialog.getByRole("button", { name: "Create filter" }).click();
	await expect(dialog).toBeHidden();

	await arrives({ from: `Letters <${sender}>`, subject: `${word} issue two` });
	await expect.poll(() => subjects(page, "trash")).toContain(`${word} issue two`);
	// It is in the settings like any filter, said in words.
	await page.goto(settings("filters"));
	await expect(page.getByText(`The sender is ${sender}`)).toBeVisible();
	await expect(page.getByText("Move to Trash")).toBeVisible();
});

test("the automatic reply is turned on in the settings, answers a person once, and stops when it is turned off", async ({
	page,
	app,
}) => {
	// Saving it needs a person who signed in a moment ago, so this test signs in itself.
	await ownerSignsIn(page);
	await expect(page.getByRole("heading", { name: "Mailboxes", exact: true })).toBeVisible();

	const subject = unique("Away");
	const asker = `asker-${subject.toLowerCase()}@sender.test`;
	await page.goto(settings("auto-reply"));
	const on = page.getByRole("checkbox", { name: "Answer mail that arrives" });
	await expect(on).not.toBeChecked();
	await on.check();
	// One that is on must say something: the button waits for the message.
	await expect(page.getByRole("button", { name: "Save automatic reply" })).toBeDisabled();
	await page.getByRole("textbox", { name: "Subject" }).fill(subject);
	await page.getByRole("textbox", { name: "Message" }).fill("I am away and will answer on Monday.");
	await page.getByRole("button", { name: "Save automatic reply" }).click();
	await expect(page.getByText("The automatic reply is on")).toBeVisible();

	// Someone writes: they are answered, in the mailbox's own name, and the answer is in Sent.
	await arrives({ from: "Asker <asker@sender.test>", subject: "A question", envelope: asker });
	await expect
		.poll(async () => (await listed(page, "sent")).filter((email) => email.subject === subject))
		.toHaveLength(1);
	const [reply] = (await listed(page, "sent")).filter((email) => email.subject === subject);
	expect(reply?.recipient).toBe(asker);
	await page.goto(place("sent"));
	await row(page, subject).click();
	await expect(
		page
			.frameLocator('iframe[title="Email content"]')
			.getByText("I am away and will answer on Monday."),
	).toBeVisible();

	// They write again: one answer in seven days is all they get.
	await arrives({
		from: "Asker <asker@sender.test>",
		subject: "A second question",
		envelope: asker,
	});
	await expect.poll(() => subjects(page, "inbox")).toContain("A second question");
	await expect.poll(() => listed(page, "scheduled")).toEqual([]);
	expect((await listed(page, "sent")).filter((email) => email.subject === subject)).toHaveLength(1);

	// Turned off, it answers nobody.
	await page.goto(settings("auto-reply"));
	await expect(on).toBeChecked();
	await on.uncheck();
	await page.getByRole("button", { name: "Save automatic reply" }).click();
	await expect(page.getByText("The automatic reply is off")).toBeVisible();
	await arrives({
		from: "Another <another@sender.test>",
		subject: "A third question",
		envelope: `another-${subject.toLowerCase()}@sender.test`,
	});
	await expect.poll(() => subjects(page, "inbox")).toContain("A third question");
	await expect.poll(() => listed(page, "scheduled")).toEqual([]);
	expect((await listed(page, "sent")).filter((email) => email.subject === subject)).toHaveLength(1);

	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("a reply saved elsewhere with HTML is saved from the settings as the words they show, and nothing more", async ({
	page,
	app,
}) => {
	await ownerSignsIn(page);
	await expect(page.getByRole("heading", { name: "Mailboxes", exact: true })).toBeVisible();

	// Saved through the API with markup the screen does not show: a link and a remote image.
	const html =
		'<p>Away until Monday, <a href="https://elsewhere.test/">see here</a>.<img src="https://elsewhere.test/p.gif"></p>';
	const put = await page.request.put(api("/auto-reply"), {
		headers: { origin: BASE },
		data: {
			isEnabled: true,
			fromDate: null,
			toDate: null,
			subject: "Saved elsewhere",
			textBody: null,
			htmlBody: html,
		},
	});
	expect(put.status()).toBe(200);

	// Another save on the screen, of the subject only: the screen says what it does not show,
	// and saves the words it shows and no markup.
	await page.goto(settings("auto-reply"));
	await expect(
		page.getByText("This reply was saved with formatting this screen does not show."),
	).toBeVisible();
	await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(
		"Away until Monday, see here.",
	);
	await page.getByRole("textbox", { name: "Subject" }).fill("Saved on the screen");
	await page.getByRole("button", { name: "Save automatic reply" }).click();
	await expect(page.getByText("The automatic reply is on")).toBeVisible();
	const saved = (await (await page.request.get(api("/auto-reply"))).json()) as {
		subject: string;
		textBody: string | null;
		htmlBody: string | null;
	};
	expect(saved).toMatchObject({
		subject: "Saved on the screen",
		textBody: "Away until Monday, see here.",
		htmlBody: null,
	});
	await expect(
		page.getByText("This reply was saved with formatting this screen does not show."),
	).toBeHidden();

	// Turned off again, so the other tests of the mailbox are not answered.
	await page.getByRole("checkbox", { name: "Answer mail that arrives" }).uncheck();
	await page.getByRole("button", { name: "Save automatic reply" }).click();
	await expect(page.getByText("The automatic reply is off")).toBeVisible();
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("the automatic reply can answer only people the mailbox has written to, and says so in its words", async ({
	page,
	app,
}) => {
	// Saving it needs a person who signed in a moment ago, so this test signs in itself.
	await ownerSignsIn(page);
	await expect(page.getByRole("heading", { name: "Mailboxes", exact: true })).toBeVisible();

	// The reply as it is now, put back whatever happens: the other tests start from it. The two
	// facts the answer adds are not part of what is saved.
	const {
		stopped: _stopped,
		knowsAnyone,
		...before
	} = (await (await page.request.get(api("/auto-reply"))).json()) as Record<string, unknown> & {
		stopped: boolean;
		knowsAnyone: boolean;
	};
	try {
		await page.goto(settings("auto-reply"));
		const knownOnly = page.getByRole("checkbox", {
			name: "Answer only people this mailbox has written to",
		});
		await expect(page.getByText("Who is answered", { exact: true })).toBeVisible();
		await expect(
			page.getByText(
				"Only people this mailbox has written to are answered. An address that was forgotten is not.",
			),
		).toBeVisible();
		// Off by default: a reply that is on today answers as it did.
		await expect(knownOnly).not.toBeChecked();
		// When the mailbox remembers nobody it wrote to, the choice says that nobody would be answered.
		const nobody = page.getByText(
			"This mailbox has not written to anyone it remembers, so with this choice nobody would be answered.",
		);
		if (knowsAnyone) await expect(nobody).toBeHidden();
		else await expect(nobody).toBeVisible();

		const subject = unique("Known");
		await page.getByRole("checkbox", { name: "Answer mail that arrives" }).check();
		await page.getByRole("textbox", { name: "Subject" }).fill(subject);
		await page.getByRole("textbox", { name: "Message" }).fill("I answer the people I wrote to.");
		await knownOnly.check();
		await page.getByRole("button", { name: "Save automatic reply" }).click();
		await expect(page.getByText("The automatic reply is on")).toBeVisible();
		const saved = (await (await page.request.get(api("/auto-reply"))).json()) as {
			isEnabled: boolean;
			knownSendersOnly: boolean;
		};
		expect(saved).toMatchObject({ isEnabled: true, knownSendersOnly: true });
		// Opened again, the screen shows the choice as it was saved.
		await page.reload();
		await expect(knownOnly).toBeChecked();

		// A stranger writes: the message arrives, and nobody is answered.
		await arrives({
			from: "Stranger <stranger@sender.test>",
			subject: "From a stranger",
			envelope: `stranger-${subject.toLowerCase()}@sender.test`,
		});
		await expect.poll(() => subjects(page, "inbox")).toContain("From a stranger");
		await expect.poll(() => listed(page, "scheduled")).toEqual([]);
		expect((await listed(page, "sent")).filter((email) => email.subject === subject)).toEqual([]);
	} finally {
		const put = await page.request.put(api("/auto-reply"), {
			headers: { origin: BASE },
			data: before,
		});
		expect(put.status(), "putting the automatic reply back as it was").toBe(200);
	}
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});
