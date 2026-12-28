// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: the administration area (#127). Whoever may manage the instance finds it from their
 * mailboxes, with a rail of its parts, a quick search and the way back to mail; People lists
 * everyone and invites a person, each person has a page with the mailboxes they are a member of
 * and the way to make them a recovery link; Invitations lists and withdraws; Mailboxes lists
 * every mailbox, makes one, and has a page for each with its members, the record of their changes
 * and deleting it; the Audit log lists what was done, newest first, and filters it by kind. A
 * list is searched, filtered and ordered, and says so when nothing matches. A person who only has
 * a mailbox sees no way in, and the area's addresses answer as not found; the old members
 * address keeps working for a mailbox's own owner. When whoever manages the instance adds
 * themselves to a mailbox they are not an owner of, its owners are told above its mail until
 * they say they saw it (#13).
 */
import type { Page } from "@playwright/test";
import { BASE, choose, expect, makeMailbox, test } from "./fixtures.ts";

/** The path of the page now, decoded, to compare as text. */
const pathNow = (page: Page) => decodeURIComponent(new URL(page.url()).pathname);

/** Invites a person from the page's head and returns the link shown once. */
async function invite(page: Page, email: string): Promise<string> {
	await page.getByRole("button", { name: "Invite a person" }).click();
	const dialog = page.getByRole("dialog", { name: "Invite a person" });
	await dialog.locator("#invite-email").fill(email);
	await dialog.getByRole("button", { name: "Create invitation" }).click();
	const link = (await dialog.locator("code", { hasText: "/accept/" }).textContent()) ?? "";
	await dialog.getByRole("button", { name: "Done" }).click();
	await expect(dialog).toBeHidden();
	return link;
}

/** Opens the menu of a row and gives it. */
async function menuOf(page: Page, name: string) {
	await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
	return page.getByRole("menu");
}

test("an owner opens the administration area from their mailboxes, and it lists people, invites one and withdraws", async ({
	page,
	app,
}) => {
	// The run's one session, kept fresh enough for inviting (session.ts); signing in through the
	// page is for tests about signing in, and is limited per address.
	await app.signIn();
	await page.goto("/");
	await expect(page.getByRole("heading", { name: "Mailboxes", exact: true })).toBeVisible();
	// What moved is no longer on the page of a person's mailboxes.
	await expect(page.getByRole("heading", { name: "People", exact: true })).toHaveCount(0);
	await expect(page.getByRole("heading", { name: "All mailboxes" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "New Mailbox" })).toHaveCount(0);
	await page.getByRole("link", { name: "Administration" }).click();
	// The area opens on its Overview; People is a part of its rail.
	await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
	await page
		.getByRole("navigation", { name: "Administration" })
		.getByRole("link", { name: "People" })
		.click();

	await expect(page).toHaveURL(/\/admin\/people$/);
	await expect(page.getByRole("heading", { name: "People", level: 1 })).toBeVisible();
	await expect(page).toHaveTitle("People - Administration - Podbay");
	// The person's own account is in the area's bar, as it is in the mail screens'.
	await expect(page.getByRole("button", { name: "Sign-in and security" })).toBeVisible();
	const rail = page.getByRole("navigation", { name: "Administration" });
	await expect(rail.getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");

	const people = page.getByRole("table", { name: "People" });
	await expect(people.getByRole("row").filter({ hasText: app.account.email })).toContainText(
		"Owner",
	);

	const invited = `invited-${Date.now()}@example.com`;
	expect(await invite(page, invited)).toContain("/accept/");
	await rail.getByRole("link", { name: "Invitations" }).click();
	await expect(page).toHaveURL(/\/admin\/invitations$/);
	const invitations = page.getByRole("table", { name: "Invitations" });
	const line = invitations.getByRole("row").filter({ hasText: invited });
	await expect(line).toContainText("Waiting");

	await (await menuOf(page, invited)).getByRole("menuitem", { name: "Withdraw" }).click();
	const asking = page.getByRole("alertdialog", { name: "Withdraw the invitation?" });
	await asking.getByRole("button", { name: "Withdraw" }).click();
	await expect(line).toContainText("Withdrawn");
	// It cannot be withdrawn twice; it can be made again, with the address filled in.
	const menu = await menuOf(page, invited);
	await expect(menu.getByRole("menuitem", { name: "Withdraw" })).toHaveCount(0);
	await menu.getByRole("menuitem", { name: "Invite again" }).click();
	const again = page.getByRole("dialog", { name: "Invite a person" });
	await expect(again.locator("#invite-email")).toHaveValue(invited);
	await again.getByRole("button", { name: "Cancel" }).click();
	await expect(again).toBeHidden();

	// The way back to mail is always there.
	await page.getByRole("link", { name: "Back to mail" }).click();
	await expect(page.getByRole("heading", { name: "Mailboxes", exact: true })).toBeVisible();
	// The area opens on its Overview.
	await page.goto("/admin");
	await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
});

test("a person who only has a mailbox sees no way into the area, and its addresses answer as not found", async ({
	page,
	browser,
	app,
	baseURL,
}) => {
	await app.signIn();
	await page.goto("/admin/people");
	const person = { email: `member-${Date.now()}@example.com`, password: "a long passphrase here" };
	const link = await invite(page, person.email);

	const context = await browser.newContext({ baseURL });
	const theirs = await context.newPage();
	await theirs.goto(link);
	await theirs.getByLabel("Your name").fill("A member");
	await theirs.getByLabel("Password").fill(person.password);
	await theirs.getByRole("button", { name: "Create account" }).click();
	await expect(theirs.getByText(`Signed in as ${person.email}`)).toBeVisible();

	await expect(theirs.getByRole("link", { name: "Administration" })).toHaveCount(0);
	for (const address of [
		"/admin",
		"/admin/people",
		"/admin/people/someone",
		"/admin/invitations",
		"/admin/mailboxes",
		"/admin/audit",
		"/admin/settings",
	]) {
		await theirs.goto(address);
		await expect(theirs.getByText("404 -- Page Not Found"), address).toBeVisible();
		await expect(theirs.getByRole("table")).toHaveCount(0);
	}

	// An owner of a mailbox who does not manage the instance keeps its members at the old address.
	const theirMailbox = await makeMailbox(page, `owned-${Date.now()}@example.com`, "Owned");
	const added = await page.request.post(
		`${BASE}/api/v1/mailboxes/${encodeURIComponent(theirMailbox)}/members`,
		{ data: { email: person.email, role: "owner" }, headers: { origin: BASE } },
	);
	expect(added.ok(), "the member is made an owner of the mailbox").toBe(true);
	await theirs.goto(`/members/${encodeURIComponent(theirMailbox)}`);
	await expect(theirs.getByRole("heading", { name: "Members", level: 1 })).toBeVisible();
	await expect(theirs.getByRole("heading", { name: "Who has access" })).toBeVisible();
	await expect(theirs).toHaveURL(/\/members\//);
	await context.close();
});

test("Mailboxes lists every mailbox, makes one, and has a page for each with its members and deleting it", async ({
	page,
	app,
}) => {
	await app.signIn();
	await page.goto("/admin");
	await page
		.getByRole("navigation", { name: "Administration" })
		.getByRole("link", { name: "Mailboxes" })
		.click();
	await expect(page).toHaveURL(/\/admin\/mailboxes$/);
	await expect(page).toHaveTitle("Mailboxes - Administration - Podbay");
	const list = page.getByRole("table", { name: "Mailboxes" });
	// What the viewer is in it, in its own cell.
	await expect(
		list
			.getByRole("row")
			.filter({ hasText: app.account.mailbox })
			.getByRole("cell", { name: "Owner", exact: true }),
	).toBeVisible();

	// Making one.
	const prefix = `made-${Date.now()}`;
	const made = `${prefix}@example.com`;
	await page.getByRole("button", { name: "New Mailbox" }).click();
	const dialog = page.getByRole("dialog", { name: "Create a mailbox" });
	await dialog.getByRole("textbox", { name: "Address prefix" }).fill(prefix);
	await dialog.getByRole("textbox", { name: "Display Name (optional)" }).fill("Made here");
	await dialog.getByRole("button", { name: "Create" }).click();
	await expect(dialog).toBeHidden();
	await list.getByRole("link", { name: made }).click();

	// Its page: what it is, who its members are, the record, deleting it.
	await expect.poll(() => pathNow(page)).toBe(`/admin/mailboxes/${made}`);
	await expect(page).toHaveTitle(`${made} - Mailboxes - Administration - Podbay`);
	await expect(page.getByRole("heading", { name: made, level: 1 })).toBeVisible();
	await expect(page.getByText("Made here").first()).toBeVisible();
	// Its parts are tabs, each with an address of its own.
	await page.getByRole("tab", { name: "Members" }).click();
	await expect(page.getByRole("heading", { name: "Who has access" })).toBeVisible();
	await expect.poll(() => new URL(page.url()).searchParams.get("tab")).toBe("members");
	await page.getByRole("tab", { name: "History" }).click();
	await expect(page.getByRole("heading", { name: "Record of changes" })).toBeVisible();
	await page.reload();
	await expect(page.getByRole("heading", { name: "Record of changes" })).toBeVisible();
	await page.getByRole("tab", { name: "Overview" }).click();
	await expect(page.getByRole("heading", { name: "Danger area" })).toBeVisible();
	await page.getByRole("button", { name: "Delete mailbox" }).click();
	const asking = page.getByRole("alertdialog", { name: "Delete this mailbox?" });
	await asking.getByRole("button", { name: "Delete" }).click();
	await expect(page).toHaveURL(/\/admin\/mailboxes$/);
	await expect(list.getByRole("link", { name: made })).toHaveCount(0);

	// The old members address takes a manager to the mailbox's page.
	await page.goto(`/members/${encodeURIComponent(app.account.mailbox)}`);
	// … on the Members tab: it was the address of the members.
	await expect.poll(() => pathNow(page)).toBe(`/admin/mailboxes/${app.account.mailbox}`);
	expect(new URL(page.url()).searchParams.get("tab")).toBe("members");
	await expect(page.getByRole("heading", { name: "Who has access" })).toBeVisible();
});

test("a list is searched, filtered and ordered, says when nothing matches, and leads to a person's page", async ({
	page,
	app,
}) => {
	await app.signIn();
	const mailbox = await makeMailbox(page, `known-${Date.now()}@example.com`, "Known");
	await page.goto("/admin/people");
	const people = page.getByRole("table", { name: "People" });
	const mine = people.getByRole("row").filter({ hasText: app.account.email });
	await expect(mine).toBeVisible();

	// Nothing matches: it says so, and one press brings the list back.
	const search = page.getByRole("searchbox", { name: "Search by name or address" });
	await search.fill("no such person anywhere");
	await expect(page.getByText("Nothing matches.")).toBeVisible();
	await expect(people).toHaveCount(0);
	await page.getByRole("button", { name: "Clear filters" }).first().click();
	await expect(search).toHaveValue("");
	await expect(mine).toBeVisible();

	// A filter is in the address, so a reload keeps it.
	await choose(page.getByRole("combobox", { name: "Role" }), "Owner");
	await expect(page).toHaveURL(/[?&]role=owner\b/);
	await page.reload();
	await expect(mine).toBeVisible();
	await expect(people.getByRole("cell", { name: "Member", exact: true })).toHaveCount(0);

	// A heading orders the list, and says which way.
	const heading = people.getByRole("columnheader", { name: "Person" });
	await heading.getByRole("button").click();
	await expect(heading).toHaveAttribute("aria-sort", "ascending");
	await heading.getByRole("button").click();
	await expect(heading).toHaveAttribute("aria-sort", "descending");

	// The person's page: the mailboxes they are a member of, and nobody makes their own link.
	await (await menuOf(page, app.account.email)).getByRole("menuitem", { name: "Open" }).click();
	await expect(page).toHaveURL(/\/admin\/people\/[^/?]+$/);
	await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
	await expect(
		page.getByRole("table", { name: "Mailboxes" }).getByRole("link", { name: mailbox }),
	).toBeVisible();
	await expect(page.getByRole("button", { name: "Create a recovery link" })).toHaveCount(0);
});

test("a recovery link is made on a person's page and shown once", async ({ page, app }) => {
	await app.signIn();
	await page.goto("/admin/people");
	const email = `lost-${Date.now()}@example.com`;
	const token = (await invite(page, email)).split("/").pop() ?? "";
	// Asked outside the browser: accepting signs the new person in, and the page stays the owner's.
	const accepted = await fetch(`${BASE}/api/invitations/${token}/accept`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: BASE },
		body: JSON.stringify({ name: "Someone lost", password: "a long passphrase here" }),
	});
	expect(accepted.ok, "the invited person has an account").toBe(true);
	await page.reload();
	await page.getByRole("searchbox", { name: "Search by name or address" }).fill(email);
	await page.getByRole("table", { name: "People" }).getByRole("link").click();
	await page.getByRole("button", { name: "Create a recovery link" }).click();
	const dialog = page.getByRole("dialog", { name: `A recovery link for ${email}` });
	await dialog.getByRole("button", { name: "Create the link" }).click();
	await expect(dialog.locator("code", { hasText: "/recover/" })).toBeVisible();
	// A press beside it does not lose the link; closing it does, for good.
	await page.mouse.click(5, 5);
	await expect(dialog).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await expect(page.locator("code", { hasText: "/recover/" })).toHaveCount(0);
});

test("the quick search opens by its key and goes to a page, a person and a mailbox", async ({
	page,
	app,
}) => {
	await app.signIn();
	await page.goto("/admin");
	await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
	const dialog = page.getByRole("dialog", { name: "Quick search" });
	const field = dialog.getByRole("textbox", { name: "Go to a page, a person or a mailbox" });

	await page.keyboard.press("ControlOrMeta+k");
	await expect(field).toBeFocused();
	await field.fill(app.account.mailbox);
	await expect(dialog.getByRole("region", { name: "Mailboxes" }).getByRole("link")).toContainText(
		app.account.mailbox,
	);
	await field.fill("audit");
	await page.keyboard.press("Enter");
	await expect(dialog).toBeHidden();
	await expect(page).toHaveURL(/\/admin\/audit$/);

	// By a click, and through what was found with the arrows.
	await page.getByRole("button", { name: "Quick search" }).click();
	await expect(field).toHaveValue("");
	await field.fill(app.account.email);
	const person = dialog.getByRole("region", { name: "People" }).getByRole("link").first();
	await expect(person).toBeVisible();
	await page.keyboard.press("ArrowDown");
	await expect(person).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/admin\/people\/[^/]+$/);
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("the Overview counts people, mailboxes and invitations waiting, and leads to each list", async ({
	page,
	app,
}) => {
	await app.signIn();
	await page.goto("/admin");
	await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
	await expect(page).toHaveTitle("Overview - Administration - Podbay");
	await expect(
		page
			.getByRole("navigation", { name: "Administration" })
			.getByRole("link", { name: "Overview" }),
	).toHaveAttribute("aria-current", "page");

	// Each figure is what the area's own routes say at the same moment. That holds because the
	// browser tests run one at a time (workers: 1): no other test invites or makes a mailbox
	// between the page's reads and these.
	const read = async (path: string) => (await (await page.request.get(path)).json()) as unknown[];
	const people = (await read("/api/v1/users")).length;
	const mailboxes = (await read("/api/v1/registry/mailboxes")).length;
	const waiting = ((await read("/api/v1/invitations")) as { state: string }[]).filter(
		(one) => one.state === "pending",
	).length;
	for (const [figure, value] of [
		["People", people],
		["Mailboxes", mailboxes],
		["Invitations waiting", waiting],
	] as const) {
		await expect(
			page.getByRole("region", { name: figure }).getByText(String(value), { exact: true }),
			figure,
		).toBeVisible();
	}

	await page
		.getByRole("region", { name: "Mailboxes" })
		.getByRole("link", { name: "See mailboxes" })
		.click();
	await expect(page.getByRole("heading", { name: "Mailboxes", level: 1 })).toBeVisible();
});

test("the Audit log lists what was done, newest first, in words, and filters it by kind", async ({
	page,
	app,
}) => {
	await app.signIn();
	// Something to find: a mailbox made now, by the run's owner.
	const made = await makeMailbox(page, `audited-${Date.now()}@example.com`, "Audited");
	await page.goto("/admin");
	await page
		.getByRole("navigation", { name: "Administration" })
		.getByRole("link", { name: "Audit log" })
		.click();
	await expect(page).toHaveURL(/\/admin\/audit$/);
	await expect(page.getByRole("heading", { name: "Audit log", level: 1 })).toBeVisible();
	await expect(page).toHaveTitle("Audit log - Administration - Podbay");

	const log = page.getByRole("table", { name: "Audit log" });
	const row = log.getByRole("row").filter({ hasText: `${app.account.email} created ${made}` });
	await expect(row).toBeVisible();
	await expect(row).toContainText("Mailbox created");
	// Newest first: the mailbox made a moment ago is the first entry.
	await expect(log.getByRole("row").nth(1)).toContainText(made);

	const kind = page.getByRole("combobox", { name: "Kind" });
	await choose(kind, "Invitation made");
	await expect(row).toHaveCount(0);
	await choose(kind, "Mailbox created");
	await expect(row).toBeVisible();
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
});

test("a mailbox's owner is told when someone who manages the instance adds themselves, until they say Got it", async ({
	page,
	browser,
	app,
	baseURL,
}) => {
	await app.signIn();
	await page.goto("/admin/people");
	const person = { email: `told-${Date.now()}@example.com`, password: "a long passphrase here" };
	const link = await invite(page, person.email);
	const context = await browser.newContext({ baseURL });
	const theirs = await context.newPage();
	await theirs.goto(link);
	await theirs.getByLabel("Your name").fill("An owner");
	await theirs.getByLabel("Password").fill(person.password);
	await theirs.getByRole("button", { name: "Create account" }).click();
	await expect(theirs.getByText(`Signed in as ${person.email}`)).toBeVisible();

	// The mailbox becomes the person's alone: the run's owner hands it over and leaves it.
	const mailbox = await makeMailbox(page, `theirs-${Date.now()}@example.com`, "Theirs");
	const members = `${BASE}/api/v1/mailboxes/${encodeURIComponent(mailbox)}/members`;
	const call = { headers: { origin: BASE } };
	const me = (await (await page.request.get(`${BASE}/api/v1/me`)).json()) as {
		user: { id: string };
	};
	const handed = await page.request.post(members, {
		...call,
		data: { email: person.email, role: "owner" },
	});
	expect(handed.ok(), "the person is made an owner").toBe(true);
	const left = await page.request.delete(`${members}/${encodeURIComponent(me.user.id)}`, call);
	expect(left.ok(), "the run's owner leaves the mailbox").toBe(true);

	// Nothing to tell yet: every change so far was made by an owner of the mailbox.
	const inbox = `/mailbox/${encodeURIComponent(mailbox)}/emails/inbox`;
	// An absence is looked for once the app has its answer, not before it asked.
	const answered = (on: Page) =>
		on.waitForResponse(
			(r) => r.url().endsWith("/manager-changes") && r.request().method() === "GET",
		);
	await Promise.all([answered(theirs), theirs.goto(inbox)]);
	await expect(theirs.getByRole("heading", { name: "Inbox", exact: true })).toBeAttached();
	const notice = theirs.getByText("The members of this mailbox were changed");
	await expect(notice).toHaveCount(0);

	// Whoever manages the instance adds themselves, without being an owner of the mailbox.
	const added = await page.request.post(members, {
		...call,
		data: { email: app.account.email, role: "reader" },
	});
	expect(added.ok(), "the run's owner adds themselves as a reader").toBe(true);
	// They may not read the notice, nor put it away for the owner.
	const changes = `${BASE}/api/v1/mailboxes/${encodeURIComponent(mailbox)}/manager-changes`;
	expect((await page.request.get(changes)).status()).toBe(403);
	const marked = await page.request.post(`${changes}/seen`, {
		...call,
		data: { upTo: new Date().toISOString() },
	});
	expect(marked.status()).toBe(403);

	await theirs.goto(inbox);
	await expect(notice).toBeVisible();
	await expect(theirs.getByText(`${app.account.email} made themselves a reader`)).toBeVisible();
	// It leads to the members, and is there again when the mailbox is opened again.
	await theirs.getByRole("button", { name: "See the members" }).click();
	await expect(theirs.getByRole("heading", { name: "Members", level: 1 })).toBeVisible();
	await theirs.goto(inbox);
	await expect(notice).toBeVisible();
	await theirs.getByRole("button", { name: "Got it" }).click();
	await expect(notice).toHaveCount(0);
	await Promise.all([answered(theirs), theirs.reload()]);
	await expect(theirs.getByRole("heading", { name: "Inbox", exact: true })).toBeAttached();
	await expect(notice).toHaveCount(0);

	// The one who made the change, now a reader, is shown nothing.
	await page.goto(inbox);
	await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeAttached();
	await expect(page.getByText("The members of this mailbox were changed")).toHaveCount(0);
	expect(await app.contacted(), "hosts the browser tried to reach").toEqual([]);
	await context.close();
});
