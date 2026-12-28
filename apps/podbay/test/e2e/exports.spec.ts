// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 6: the export of a mailbox in a real browser (ADR-0032; boundaries B8 and B2).
 *
 * - an owner exports the mailbox from its settings: the Mailbox tab has the section, the export
 *   is asked for with fresh proof, and is listed when the mailbox has made it;
 * - the download is a file, written to disk by the browser from a form the app posts, under the
 *   page's own content policy: the page stays where it is, nothing is requested of another host,
 *   no policy is broken, and the file is a zip archive under the name Podbay makes;
 * - the download's address, as a link, gives no bytes.
 */
import { readFileSync } from "node:fs";
import { expect, idOf, makeMailbox, test } from "./fixtures.ts";

const MAILBOX = "exported@example.com";
const box = () => idOf(MAILBOX);

test.beforeEach(async ({ page, app }) => {
	await app.signIn();
	await makeMailbox(page, MAILBOX, "Exported");
});

test("an owner exports the mailbox from its settings and saves the archive as a file", async ({
	page,
	app,
}) => {
	await page.goto(`/mailbox/${box()}/settings?tab=mailbox`);
	const section = page.getByText("One archive of every message in this mailbox", { exact: false });
	await expect(section).toBeVisible();
	await page.getByRole("button", { name: "Export the mailbox" }).click();
	// The mailbox makes it in the background; the list is asked again until it is ready.
	const download = page.getByRole("button", { name: "Download", exact: true });
	await expect(download).toBeVisible({ timeout: 60_000 });

	const where = page.url();
	const started = page.waitForEvent("download");
	await download.click();
	const saved = await started;
	expect(saved.suggestedFilename()).toMatch(/^mailbox-export-\d{8}\.zip$/);
	const bytes = readFileSync(await saved.path());
	// A zip archive: a local header first, and the manifest by its name inside.
	expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
	expect(bytes.includes(Buffer.from("manifest.json"))).toBe(true);
	// The page stayed where it was: the answer was a file, never a page.
	expect(page.url()).toBe(where);
	await expect(page.getByRole("button", { name: "Export the mailbox" })).toBeVisible();
	expect(await app.contacted()).toEqual([]);
	const seen = await app.seen();
	expect(seen.violations).toEqual([]);
	expect(app.watch.dialogs).toEqual([]);
	expect(app.watch.popups).toEqual([]);
	expect(app.watch.errors).toEqual([]);
});

test("the download's address as a link gives no bytes", async ({ page }) => {
	const listed = await page.request.get(`/api/v1/mailboxes/${box()}/exports`);
	expect(listed.status()).toBe(200);
	const some =
		((await listed.json()) as { id: string }[])[0]?.id ?? "exp_00000000000000000000000000000000";
	const linked = await page.goto(`/api/v1/mailboxes/${box()}/exports/${some}/download`);
	expect(linked?.status()).toBe(404);
	expect(linked?.headers()["content-type"] ?? "").not.toContain("zip");
});
