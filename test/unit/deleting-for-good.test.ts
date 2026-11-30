// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * ADR-0040, decision 2: a path that deletes a message for good writes nothing but `DELETE` in
 * its call. At its limit a mailbox's database refuses every `INSERT` and `UPDATE` and goes on
 * deleting (docs/cloudflare/ledger.json, `runtime.durable_objects.sqlite_full.deletes`), so a
 * statement of another kind in the same call could fail as full and take the delete with it.
 *
 * Each path runs here on a mailbox's database as Node's SQLite gives it, every migration
 * applied, with a message that has a label, a file, a deed's record and its row in the search
 * index; every statement the path sends is recorded. Adding an `UPDATE` to either path (a moved
 * counter, an alarm's row) fails these tests.
 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { deleteMessageRows } from "../../modules/mail/worker/durableObject/deleting.ts";
import { emptyBatch } from "../../modules/mail/worker/durableObject/emptying.ts";
import {
	applyMigrations,
	mailboxMigrations,
} from "../../modules/mail/worker/durableObject/migrations.ts";
import { indexMessage } from "../../modules/mail/worker/durableObject/search-index.ts";

/** A mailbox's database, with every statement sent once `recording` is on. */
function mailbox() {
	const db = new DatabaseSync(":memory:");
	const sent: string[] = [];
	let recording = false;
	const sql = {
		exec(query: string, ...bindings: SQLInputValue[]) {
			if (recording) sent.push(query);
			const reads = /^\s*select\b/i.test(query) || /\breturning\b/i.test(query);
			if (reads) return db.prepare(query).all(...bindings);
			if (bindings.length === 0) db.exec(query);
			else db.prepare(query).run(...bindings);
			return [];
		},
	} as unknown as SqlStorage;
	const storage = {
		sql,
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
	applyMigrations(sql, mailboxMigrations, storage as unknown as DurableObjectStorage);
	const count = (table: string) =>
		Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
	return {
		db,
		storage,
		sent,
		count,
		record() {
			recording = true;
		},
	};
}

/** A message in `place` with a label, a file, a deed's record and its words in the index. */
function seed(box: ReturnType<typeof mailbox>, id: string, place: string) {
	const { db, storage } = box;
	db.prepare(
		`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, read, starred, body, thread_id, raw_key)
		 VALUES (?, ?, 'Seed', 'ada@sender.test', 'desk@example.com', ?, 0, 0, 'words to find', ?, ?)`,
	).run(id, place, new Date(Date.now() - 60_000).toISOString(), id, `mbx/raw/${id}`);
	db.prepare(
		`INSERT OR IGNORE INTO labels (id, name, color, created_at) VALUES ('lbl_seed', 'Seed', 0, '')`,
	).run();
	db.prepare(`INSERT INTO email_labels (email_id, label_id) VALUES (?, 'lbl_seed')`).run(id);
	db.prepare(
		`INSERT INTO attachments (id, email_id, filename, mimetype, size, storage_key)
		 VALUES (?, ?, 'a.txt', 'text/plain', 1, ?)`,
	).run(`file-${id}`, id, `mbx/file/${id}`);
	db.prepare(
		`INSERT INTO deed_changes (deed_id, email_id, kind, was) VALUES ('deed_seed', ?, 'place', 'inbox')`,
	).run(id);
	indexMessage(storage.sql, id);
}

/** Every statement a path sent is a read or a delete. */
function onlyReadsAndDeletes(sent: readonly string[]) {
	expect(sent.length).toBeGreaterThan(0);
	for (const statement of sent) {
		expect(statement.trim(), statement).toMatch(/^(select|delete)\b/i);
	}
}

describe("deleting for good writes nothing but DELETE (ADR-0040, decision 2)", () => {
	it("one message: its rows go, and every statement is a read or a delete", () => {
		const box = mailbox();
		seed(box, "m-1", "inbox");
		box.record();
		const keys = deleteMessageRows(box.storage, "m-1");
		expect(keys).toEqual(expect.arrayContaining(["mbx/raw/m-1", "mbx/file/m-1"]));
		onlyReadsAndDeletes(box.sent);
		for (const table of ["emails", "attachments", "email_labels", "deed_changes", "search_rows"]) {
			expect(box.count(table), table).toBe(0);
		}
	});

	it("a message that is not there, or waits to leave, is only read", () => {
		const box = mailbox();
		seed(box, "m-2", "scheduled");
		box.record();
		expect(deleteMessageRows(box.storage, "nothing")).toBeNull();
		expect(deleteMessageRows(box.storage, "m-2")).toBe("scheduled");
		for (const statement of box.sent) expect(statement.trim()).toMatch(/^select\b/i);
		expect(box.count("emails")).toBe(1);
	});

	it("a batch of Trash: its rows go, and every statement is a read or a delete", () => {
		const box = mailbox();
		for (const id of ["t-1", "t-2", "t-3"]) seed(box, id, "trash");
		box.record();
		const emptied = emptyBatch(box.storage, "trash", new Date().toISOString(), [
			"t-1",
			"t-2",
			"t-3",
		]);
		expect(emptied.deleted).toBe(3);
		onlyReadsAndDeletes(box.sent);
		for (const table of ["emails", "attachments", "email_labels", "deed_changes", "search_rows"]) {
			expect(box.count(table), table).toBe(0);
		}
	});

	it("ticked lines of Spam: every statement is a read or a delete", () => {
		const box = mailbox();
		for (const id of ["s-1", "s-2"]) seed(box, id, "spam");
		box.record();
		const emptied = emptyBatch(box.storage, "spam", new Date().toISOString(), ["s-1"], {
			ids: ["s-1"],
			unit: "message",
		});
		expect(emptied.deleted).toBe(1);
		onlyReadsAndDeletes(box.sent);
		expect(box.count("emails")).toBe(1);
	});
});
