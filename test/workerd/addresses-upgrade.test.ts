// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Tier 3: the index's table of addresses comes with the index of the release before it
 * (ADR-0036, migration 0015). A mailbox made before it has its own address copied into the
 * table, and still receives and sends afterwards.
 */
import {
	applyD1Migrations,
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { Browser, inbound, json, mime, setupOwner, testEnv } from "./helpers.ts";
import { receive } from "./queue-helpers.ts";
import { fakeSender, letLeave } from "./sending-helpers.ts";

const BEFORE = "before@example.com";
const owner = new Browser();
const base = `/api/v1/mailboxes/${encodeURIComponent(BEFORE)}`;

const hasTable = async () =>
	(
		await testEnv.DB.prepare(
			`select "name" from "sqlite_master" where "type" = 'table' and "name" = 'mailbox_addresses'`,
		).all()
	).results.length === 1;

const before: { table?: boolean } = {};

beforeAll(async () => {
	// The index as the release before this one left it: every migration before 0015.
	const earlier = testEnv.TEST_MIGRATIONS.filter((migration) => migration.name < "0015");
	expect(earlier.length).toBeLessThan(testEnv.TEST_MIGRATIONS.length);
	await applyD1Migrations(testEnv.DB, earlier);
	before.table = await hasTable();
	expect((await setupOwner()).status).toBe(201);
	expect((await owner.signIn("owner@example.com")).status).toBe(200);
	const me = await owner.me();
	// A mailbox made the way the release before made one: its row and its first owner.
	const id = `mbx_${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	await testEnv.DB.batch([
		testEnv.DB.prepare(
			`insert into "mailboxes" ("id", "address", "display_name", "settings", "created_at", "created_by", "object_name")
			 values (?1, ?2, 'Before', '{}', ?3, ?4, ?1)`,
		).bind(id, BEFORE, now, me.id ?? null),
		testEnv.DB.prepare(
			`insert into "memberships" ("mailbox_id", "user_id", "role", "created_at", "created_by")
			 values (?1, ?2, 'owner', ?3, ?2)`,
		).bind(id, me.id ?? "", now),
	]);
	// Then this release.
	await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});

describe("the index's table of addresses, from the release before", () => {
	it("is made, with the own address of a mailbox made before", async () => {
		expect(before.table).toBe(false);
		expect(await hasTable()).toBe(true);
		const rows = await testEnv.DB.prepare(
			`select "address", "own" from "mailbox_addresses" order by "address"`,
		).all<{ address: string; own: number }>();
		expect(rows.results).toEqual([{ address: BEFORE, own: 1 }]);
	});

	it("lets that mailbox receive, with the address it came to", async () => {
		const { message, rejections } = inbound(
			"Before+tag@example.com",
			mime({ From: "Ada <ada@sender.test>", To: BEFORE, Subject: "After the upgrade" }),
		);
		const ctx = createExecutionContext();
		await receive(message, env as unknown as Parameters<typeof receive>[1], ctx);
		await waitOnExecutionContext(ctx);
		expect(rejections).toEqual([]);
		const listed = await json<{ emails: { subject: string }[] }>(
			await owner.fetch(`${base}/emails?folder=inbox`),
		);
		expect(listed.emails.map((one) => one.subject)).toContain("After the upgrade");
	});

	it("lets that mailbox send from its own address, and from nothing else", async () => {
		const fake = await fakeSender(BEFORE);
		const sent = await owner.post(`${base}/emails`, {
			to: "to@elsewhere.test",
			from: BEFORE,
			subject: "Sent after the upgrade",
			html: "<p>Hello</p>",
		});
		expect(sent.status).toBe(202);
		await letLeave(BEFORE);
		expect(fake.calls.map((call) => call.from)).toEqual([BEFORE]);
		const refused = await owner.post(`${base}/emails`, {
			to: "to@elsewhere.test",
			from: "other@example.com",
			subject: "Not ours",
			html: "<p>Hello</p>",
		});
		expect(refused.status).toBe(400);
	});
});
