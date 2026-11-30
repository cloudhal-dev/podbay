// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * D3 in the Workers runtime: the migrations build the index and a mailbox from empty, in the
 * order of their numbers, once each, and a mailbox has no table they do not make. Their form and
 * their history are `pnpm static migrations`; every earlier state of a mailbox is replayed in
 * test/unit/migrations.test.ts. Migrating from the previous release waits for a release.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { mailboxMigrations } from "../../modules/mail/worker/durableObject/migrations.ts";
import { Browser, createMailbox, migrate, setupOwner, testEnv } from "./helpers.ts";
import { inMailbox } from "./sending-helpers.ts";

const owner = new Browser();

const tablesOf = async () =>
	(
		await testEnv.DB.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
		).all<{ name: string }>()
	).results.map((row) => row.name);

const appliedD1 = async () =>
	(
		await testEnv.DB.prepare("SELECT name FROM d1_migrations ORDER BY id").all<{ name: string }>()
	).results.map((row) => row.name);

/** The tables the mailbox's migrations make, as their SQL names them. */
const MAILBOX_TABLES = [
	"d1_migrations",
	...mailboxMigrations.flatMap((m) =>
		[...m.sql.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/gi)].map(
			(match) => match[1] ?? "",
		),
	),
	// A full-text table (ADR-0031) and the tables the module keeps for it; a table without its
	// own copy of the text (`content = ''`) has none for the content.
	...mailboxMigrations.flatMap((m) =>
		[...m.sql.matchAll(/\bCREATE\s+VIRTUAL\s+TABLE\s+(\w+)\s+USING\s+fts5\b/gi)].flatMap((match) =>
			["", "_config", "_data", "_docsize", "_idx"].map((part) => `${match[1]}${part}`),
		),
	),
].sort();

describe("the D1 migrations, from an empty database", () => {
	it("build the index once each, in the order of their numbers", async () => {
		expect(await tablesOf()).toEqual([]);
		const files = testEnv.TEST_MIGRATIONS.map((m) => m.name);
		expect(files.length).toBeGreaterThan(0);
		expect([...files].sort()).toEqual(files);
		await migrate();
		expect(await appliedD1()).toEqual(files);
		const tables = await tablesOf();
		await migrate();
		expect(await appliedD1()).toEqual(files);
		expect(await tablesOf()).toEqual(tables);
		for (const table of [
			"user",
			"session",
			"instance_roles",
			"mailboxes",
			"memberships",
			"audit",
		]) {
			expect(tables, table).toContain(table);
		}
	});
});

describe("the mailbox's migrations, in a new mailbox", () => {
	beforeAll(async () => {
		expect((await setupOwner()).status).toBe(201);
		expect((await owner.signIn("owner@example.com")).status).toBe(200);
	});

	it("are applied once each, in order, and make every table the mailbox has", async () => {
		const address = "new@example.com";
		expect((await createMailbox(owner.cookie, address)).status).toBe(201);
		const seen = await inMailbox(address, (sql) => ({
			applied: [...sql.exec("SELECT name FROM d1_migrations ORDER BY id")].map((row) => row.name),
			tables: [
				...sql.exec(
					"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
				),
			]
				.map((row) => String(row.name))
				.sort(),
		}));
		expect(seen.applied).toEqual(mailboxMigrations.map((m) => m.name));
		expect(seen.tables).toEqual(MAILBOX_TABLES);
	});
});
