// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * D3: migrations are additive, numbered and literal SQL, for D1 and for the mailbox's Durable
 * Object. `pnpm static migrations` holds their form and their history (scripts/checks/migrations.ts);
 * here they are also run, from an empty database and from every earlier state of a mailbox.
 */
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
	applyMigrations,
	MAILBOX_SCHEMA,
	mailboxMigrations as written,
} from "../../modules/mail/worker/durableObject/migrations.ts";
import {
	APPLIED,
	check,
	d1Problems,
	digest,
	historyProblems,
	mailboxMigrations,
} from "../../scripts/checks/migrations.ts";

describe("pnpm static migrations: the form", () => {
	it("refuses a D1 file out of its number, repeated, or without one", () => {
		expect(d1Problems(["0001_a.sql", "0002_b.sql"])).toEqual([]);
		expect(d1Problems(["0001_a.sql", "0003_c.sql"])).toEqual([
			'migrations: "0003_c.sql" is number 3 in place 2 (rule D3)',
		]);
		expect(d1Problems(["0001_a.sql", "0001_b.sql"])).toHaveLength(1);
		expect(d1Problems(["0001_a.sql", "notes.sql"])[0]).toMatch(/not a numbered name/);
	});

	it("reads the mailbox's list in order, and refuses a gap and SQL that is built", () => {
		const list = (entries: string) =>
			`export const mailboxMigrations: Migration[] = [${entries}\n];`;
		const good = list(`
	{ name: "1_a", sql: txn(\`CREATE TABLE a (id TEXT);\`) },
	// A comment between entries is prose.
	{ name: "2_b", sql: \`ALTER TABLE a ADD COLUMN b TEXT;\` },`);
		const read = mailboxMigrations(good);
		expect(read.problems).toEqual([]);
		expect(read.migrations.map((m) => m.id)).toEqual(["mailbox/1_a", "mailbox/2_b"]);
		expect(read.migrations[1]?.sql).toBe("ALTER TABLE a ADD COLUMN b TEXT;");

		const gap = list(`{ name: "1_a", sql: \`SELECT 1;\` }, { name: "3_c", sql: \`SELECT 1;\` },`);
		expect(mailboxMigrations(gap).problems).toEqual([
			'modules/mail/worker/durableObject/migrations.ts: "3_c" is number 3 in place 2 (rule D3)',
		]);
		const built = list(`{ name: "1_a", sql: \`ALTER TABLE a ADD COLUMN \${column} TEXT;\` },`);
		expect(mailboxMigrations(built).problems[0]).toMatch(/built with/);
		const notLiteral = list(`{ name: "1_a", sql: makeSql() },`);
		expect(mailboxMigrations(notLiteral).problems[0]).toMatch(/no SQL written as one literal/);
	});
});

describe("pnpm static migrations: the history", () => {
	const create = { id: "d1/0001_a", sql: "-- the first\ncreate table a (id text);" };
	const applied = { [create.id]: digest(create.sql) };

	it("takes a migration that was written, also with its comments and spacing changed", () => {
		expect(historyProblems([create], applied)).toEqual([]);
		const reworded = { ...create, sql: "-- the first table\nCREATE TABLE a (\n\tid text\n);" };
		expect(historyProblems([reworded], applied)).toEqual([]);
	});

	it("refuses a migration changed after it was written", () => {
		const changed = { ...create, sql: "create table a (id text, more text);" };
		expect(historyProblems([changed], applied)).toEqual([
			"d1/0001_a was changed after it was written; write a new migration instead (rule D3)",
		]);
	});

	it("refuses a new migration until its digest is written, and says the line", () => {
		const next = { id: "d1/0002_b", sql: "alter table a add column b text;" };
		expect(historyProblems([create, next], applied)).toEqual([
			`d1/0002_b is new: add "d1/0002_b": "${digest(next.sql)}", to APPLIED in scripts/checks/migrations.ts`,
		]);
	});

	it("refuses a migration that was removed", () => {
		expect(historyProblems([], applied)).toEqual([
			"d1/0001_a is in APPLIED and no longer exists (rule D3)",
		]);
	});

	it("refuses a migration that drops or renames", () => {
		const takes = [
			"DROP TABLE a;",
			"drop index a_idx;",
			"ALTER TABLE a DROP COLUMN b;",
			"alter table a rename to b;",
			"ALTER TABLE a RENAME COLUMN b TO c;",
			"drop view v; ",
		];
		for (const sql of takes) {
			const migration = { id: "d1/0002_b", sql };
			const problems = historyProblems([migration], { [migration.id]: digest(sql) });
			expect(problems, sql).toHaveLength(1);
			expect(problems[0]).toMatch(/takes something away/);
		}
		// Words in a comment take nothing away.
		const commented = {
			id: "d1/0002_b",
			sql: "-- never drop table a\nalter table a add column b text;",
		};
		expect(historyProblems([commented], { [commented.id]: digest(commented.sql) })).toEqual([]);
	});

	it("passes on this repository, and has every migration in its history", async () => {
		expect(await check.run()).toEqual([]);
		const d1 = readdirSync("migrations").filter((f) => f.endsWith(".sql"));
		expect(Object.keys(APPLIED)).toEqual([
			...d1.sort().map((f) => `d1/${f.replace(/\.sql$/, "")}`),
			...written.map((m) => `mailbox/${m.name}`),
		]);
	});
});

/** A mailbox's database as Node's SQLite gives it, through the calls the runner makes. */
function mailboxDatabase() {
	const db = new DatabaseSync(":memory:");
	const sql = {
		exec(query: string) {
			if (/^\s*select\b/i.test(query)) return db.prepare(query).all();
			db.exec(query);
			return [];
		},
	} as unknown as SqlStorage;
	const storage = {
		transactionSync<T>(run: () => T): T {
			db.exec("BEGIN");
			try {
				const result = run();
				db.exec("COMMIT");
				return result;
			} catch (error) {
				db.exec("ROLLBACK");
				throw error;
			}
		},
	};
	return { db, apply: (list: typeof written) => applyMigrations(sql, list, storage) };
}

/** Every table, index, view and trigger, as SQLite keeps them. */
function schemaOf(db: DatabaseSync): unknown[] {
	return db
		.prepare(
			"SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
		)
		.all();
}

const namesIn = (db: DatabaseSync) =>
	db
		.prepare("SELECT name FROM d1_migrations ORDER BY id")
		.all()
		.map((row) => row.name);

describe("the mailbox's migrations, run", () => {
	it("build a mailbox from empty, record each once in order, and the last is the schema the code names", () => {
		const { db, apply } = mailboxDatabase();
		apply(written);
		expect(namesIn(db)).toEqual(written.map((m) => m.name));
		expect(MAILBOX_SCHEMA).toBe(written.at(-1)?.name);
		const built = schemaOf(db);
		apply(written);
		expect(schemaOf(db)).toEqual(built);
		expect(namesIn(db)).toHaveLength(written.length);
	});

	it("bring a mailbox that stopped at any earlier migration to the same schema", () => {
		const fresh = mailboxDatabase();
		fresh.apply(written);
		const expected = schemaOf(fresh.db);
		for (let stopped = 1; stopped < written.length; stopped++) {
			const { db, apply } = mailboxDatabase();
			apply(written.slice(0, stopped));
			apply(written);
			expect(schemaOf(db), `from ${written[stopped - 1]?.name}`).toEqual(expected);
			expect(namesIn(db)).toEqual(written.map((m) => m.name));
		}
	});
});

describe("the D1 migrations, run", () => {
	it("build the index from empty, in the order of their numbers", () => {
		const db = new DatabaseSync(":memory:");
		const files = readdirSync("migrations")
			.filter((f) => f.endsWith(".sql"))
			.sort();
		for (const file of files) db.exec(readFileSync(`migrations/${file}`, "utf8"));
		const tables = schemaOf(db)
			.filter((row) => (row as { type: string }).type === "table")
			.map((row) => (row as { name: string }).name);
		// The tables the index's code reads (packages/auth/, the routes, mail's count of what left).
		for (const table of ["user", "session", "account", "instance_roles", "mailboxes", "audit"]) {
			expect(tables, table).toContain(table);
		}
	});
});
