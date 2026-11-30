/**
 * Tier 3: a save of a mailbox's settings is made on the copy it names (#32, rule S1).
 *
 * The route replaces the whole object. A save names the `rev` of the copy it was made on, and
 * one made on an older copy is refused with 409 and changes nothing, so a second owner's save
 * never undoes the first one's without a word:
 * - a save without `rev` is refused; one with the stored `rev` is taken and raises it;
 * - one with an older `rev` is refused with the code `STALE`, and nothing is written or recorded;
 * - two saves made on the same copy at once: one is taken and the other refused, never both;
 * - the compare is in the write itself, not only in the route;
 * - the app's save, which reads again and makes its one change on top, keeps both changes;
 * - a reader and a stranger are refused as before.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { saveOnTop } from "../../modules/mail/app/lib/mailbox-settings.ts";
import type { MailboxSettings } from "../../modules/mail/app/types/index.ts";
import type { Signature } from "../../modules/mail/shared/signatures.ts";
import { updateMailboxSettings } from "../../packages/auth/store.ts";
import {
	Browser,
	createMailbox,
	json,
	migrate,
	seedMembership,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";

const MAILBOX = "team@example.com";
const M = `/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`;
const STALE = {
	error: "The settings were changed in the meantime. Read them again and save on top.",
	code: "STALE",
};
const browsers: Record<string, Browser> = {};

interface Copy {
	settings: MailboxSettings & Record<string, unknown>;
	rev: number;
}

const as = (who: string) => browsers[who] as Browser;
const save = (who: string, body: unknown) =>
	as(who).fetch(M, { method: "PUT", body: JSON.stringify(body) });

/** What is stored, read from the index rather than through a route. */
async function stored(): Promise<Copy> {
	const row = await testEnv.DB.prepare(
		`select "settings", "rev" from "mailboxes" where "address" = ?1`,
	)
		.bind(MAILBOX)
		.first<{ settings: string; rev: number }>();
	return { settings: JSON.parse(row?.settings ?? "{}"), rev: row?.rev ?? 0 };
}

async function recorded(): Promise<number> {
	const row = await testEnv.DB.prepare(
		`select count(*) as "n" from "audit" where "action" = 'mailbox.settings_updated' and "target" = ?1`,
	)
		.bind(MAILBOX)
		.first<{ n: number }>();
	return row?.n ?? 0;
}

async function signedIn(email: string): Promise<Browser> {
	const browser = new Browser();
	expect((await browser.signIn(email)).status).toBe(200);
	return browser;
}

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	browsers.owner = await signedIn("owner@example.com");
	expect((await createMailbox(browsers.owner.cookie, MAILBOX)).status).toBe(201);
	for (const [who, role] of [
		["second", "owner"],
		["reader", "reader"],
	] as const) {
		const id = await seedUser(`${who}@example.com`, "member");
		await seedMembership(MAILBOX, id, role);
		browsers[who] = await signedIn(`${who}@example.com`);
	}
	await seedUser("stranger@example.com", "member");
	browsers.stranger = await signedIn("stranger@example.com");
});

describe("a save of a mailbox's settings names the copy it was made on", () => {
	it("gives the rev with the mailbox", async () => {
		const mailbox = await json<Copy>(await as("owner").fetch(M));
		expect(mailbox.rev).toBe((await stored()).rev);
		const listed = await json<Copy[]>(await as("owner").fetch("/api/v1/mailboxes"));
		expect(listed.map((one) => one.rev)).toEqual([mailbox.rev]);
	});

	it("refuses a save without rev and changes nothing", async () => {
		const before = await stored();
		const count = await recorded();
		for (const body of [
			{ settings: { ...before.settings, fromName: "No rev" } },
			{ settings: { ...before.settings, fromName: "No rev" }, rev: "1" },
			{ settings: { ...before.settings, fromName: "No rev" }, rev: 0 },
		]) {
			expect((await save("owner", body)).status).toBe(400);
		}
		expect(await stored()).toEqual(before);
		expect(await recorded()).toBe(count);
	});

	it("takes a save made on the stored copy and raises rev", async () => {
		const before = await stored();
		const count = await recorded();
		const res = await save("owner", {
			settings: { ...before.settings, fromName: "Current" },
			rev: before.rev,
		});
		expect(res.status).toBe(200);
		const answer = await json<Copy>(res);
		expect(answer.rev).toBe(before.rev + 1);
		expect(answer.settings.fromName).toBe("Current");
		expect(await stored()).toEqual({ settings: answer.settings, rev: before.rev + 1 });
		expect(await recorded()).toBe(count + 1);
	});

	it("refuses a save made on an older copy with STALE, and keeps the other owner's change", async () => {
		const copy = await stored();
		// The first owner saves on the copy both of them read.
		const first = await save("owner", {
			settings: { ...copy.settings, fromName: "First owner" },
			rev: copy.rev,
		});
		expect(first.status).toBe(200);
		const after = await stored();
		const count = await recorded();
		// The second owner's copy is older now: their save would undo the name.
		const second = await save("second", {
			settings: { ...copy.settings, signatures: [{ name: "Second owner", html: "<p>Second</p>" }] },
			rev: copy.rev,
		});
		expect(second.status).toBe(409);
		expect(await json(second)).toEqual(STALE);
		expect(await stored()).toEqual(after);
		expect(after.settings.fromName).toBe("First owner");
		expect(await recorded()).toBe(count);
	});

	it("takes one of two saves made on the same copy at once and refuses the other", async () => {
		const copy = await stored();
		const count = await recorded();
		const answers = await Promise.all([
			save("owner", { settings: { ...copy.settings, fromName: "At once" }, rev: copy.rev }),
			save("second", {
				settings: { ...copy.settings, signatures: [{ name: "At once", html: "<p>At once</p>" }] },
				rev: copy.rev,
			}),
		]);
		expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
		const taken = answers.find((res) => res.status === 200) as Response;
		const refused = answers.find((res) => res.status === 409) as Response;
		expect(await json(refused)).toEqual(STALE);
		// What is stored is the one save that was taken, whole: never a mix, never both.
		const kept = await stored();
		expect(kept).toEqual({ settings: (await json<Copy>(taken)).settings, rev: copy.rev + 1 });
		expect(await recorded()).toBe(count + 1);
	});

	it("compares in the write itself: an older rev given to the store changes nothing", async () => {
		const before = await stored();
		const count = await recorded();
		const row = await testEnv.DB.prepare(`select "id" from "mailboxes" where "address" = ?1`)
			.bind(MAILBOX)
			.first<{ id: string }>();
		const replaced = await updateMailboxSettings(
			testEnv.DB,
			row?.id ?? "",
			{ fromName: "Written over" },
			before.rev - 1,
			"someone",
			MAILBOX,
		);
		expect(replaced).toBe(false);
		expect(await stored()).toEqual(before);
		expect(await recorded()).toBe(count);
	});
});

describe("the app's save, which reads again and makes its one change on top", () => {
	/** The app's save as `useUpdateMailbox` makes it, through a person's own session. */
	const appSave = (who: string, first: Copy, change: (s: MailboxSettings) => MailboxSettings) =>
		saveOnTop({
			first,
			change,
			read: async () => json<Copy>(await as(who).fetch(M)),
			write: async (settings, rev) => {
				const res = await save(who, { settings, rev });
				if (!res.ok) throw { status: res.status, body: await res.json() };
				return json<Copy>(res);
			},
		});

	it("keeps both owners' changes when they save at once from the same copy", async () => {
		const copy = await json<Copy>(await as("owner").fetch(M));
		await Promise.all([
			appSave("owner", copy, (settings) => ({ ...settings, fromName: "Both kept" })),
			appSave("second", copy, (settings) => ({
				...settings,
				// A new signature has no id: the Worker makes it (ADR-0022).
				signatures: [{ name: "Both kept", html: "<p>Both kept</p>" } as Signature],
			})),
		]);
		const kept = await stored();
		expect(kept.rev).toBe(copy.rev + 2);
		expect(kept.settings.fromName).toBe("Both kept");
		expect(kept.settings.signatures?.map((one) => one.name)).toEqual(["Both kept"]);
	});
});

describe("who may save", () => {
	it("refuses a reader as before, whatever rev it names", async () => {
		const before = await stored();
		const res = await save("reader", {
			settings: { ...before.settings, fromName: "Reader" },
			rev: before.rev,
		});
		expect(res.status).toBe(403);
		expect(await stored()).toEqual(before);
	});

	it("tells someone without a membership the mailbox is not there", async () => {
		const before = await stored();
		const res = await save("stranger", {
			settings: { ...before.settings, fromName: "Stranger" },
			rev: before.rev,
		});
		expect(res.status).toBe(404);
		expect(await stored()).toEqual(before);
	});
});
