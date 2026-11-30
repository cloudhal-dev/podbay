// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * What a deleted mailbox's own database held, and whether anything of it is left (ADR-0032,
 * decision 15). The counts are read inside the call that empties the object, before
 * `deleteAll`, which removes every row or none (docs/cloudflare/ledger.json,
 * `runtime.durable_objects.deleteAll.atomic`), so what they say is what went.
 */
import type { MailEnv } from "../env";
import { abortUploads } from "./exports";
import * as live from "./live";
import { applyMigrations, mailboxMigrations } from "./migrations";
import { keysByKind } from "./originals";

/** The tables that are the database's own bookkeeping, not what the mailbox held. */
const NOT_COUNTED = new Set(["d1_migrations"]);
/** The tables a full-text table keeps for itself (SQLite's FTS5): counted by `search_rows`. */
const SHADOW = /_(data|idx|content|docsize|config)$/;

/** The tables of the mailbox's database whose rows are counted: every real table it made. */
function tables(sql: SqlStorage): string[] {
	const all = [
		...sql.exec(
			`SELECT name, sql FROM sqlite_master WHERE type = 'table'
			 AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name`,
		),
	].map((row) => ({ name: String(row.name), sql: String(row.sql ?? "") }));
	const virtual = all
		.filter((one) => /^CREATE VIRTUAL TABLE/i.test(one.sql))
		.map((one) => one.name);
	return all
		.filter((one) => !NOT_COUNTED.has(one.name))
		.filter((one) => !virtual.includes(one.name))
		.filter(
			(one) => !virtual.some((name) => one.name.startsWith(`${name}_`) && SHADOW.test(one.name)),
		)
		.map((one) => one.name);
}

/** How many rows each table holds, by its name. Only tables with rows are named. */
export function rowCounts(sql: SqlStorage): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const table of tables(sql)) {
		// The name comes from the database's own schema, never from a request.
		const n = Number(
			[...sql.exec(`SELECT COUNT(*) AS n FROM "${table.replaceAll('"', '""')}"`)][0]?.n ?? 0,
		);
		if (n > 0) counts[table] = n;
	}
	return counts;
}

/** What is asked after the purge: rows of messages, files, arrivals and exports still there. */
export function rowsLeft(sql: SqlStorage): number {
	let left = 0;
	for (const table of [
		"emails",
		"attachments",
		"arrivals",
		"exports",
		"export_entries",
		"export_pieces",
	]) {
		left += Number([...sql.exec(`SELECT COUNT(*) AS n FROM ${table}`)][0]?.n ?? 0);
	}
	return left;
}

/** The keys of everything the mailbox has in the bucket, by kind, its exports' included. */
export function keysOf(storage: { sql: SqlStorage; transactionSync: <T>(closure: () => T) => T }) {
	const exports = [
		...storage.sql.exec(`SELECT object_key FROM exports WHERE object_key IS NOT NULL`),
	].map((row) => String(row.object_key));
	return { ...keysByKind(storage), exports };
}

export type KeysByKind = ReturnType<typeof keysOf>;

/**
 * Delete everything this mailbox holds (rule S13; ADR-0032, decision 15). The caller has deleted
 * its objects first (`keysOf`); this aborts what an export was uploading, names what the mailbox
 * held in the bucket at this moment, so that what arrived in between is deleted too, and counts
 * its rows by table before it empties the object.
 */
export async function purge(object: {
	ctx: DurableObjectState;
	env: MailEnv;
}): Promise<{ late: KeysByKind; rows: Record<string, number> }> {
	const { ctx } = object;
	await abortUploads(object);
	const late = keysOf(ctx.storage);
	const rows = rowCounts(ctx.storage.sql);
	// A mailbox that is gone tells nobody anything (ADR-0013, decision 12).
	live.end(ctx);
	// A deleted mailbox sends nothing: the rows that wait go with everything else, and the alarm
	// with them (ADR-0016, decision 21; docs/cloudflare/ledger.json).
	await ctx.storage.deleteAlarm();
	await ctx.storage.deleteAll();
	// The object may live on in memory. Leave it empty but usable, so a mailbox created again at
	// the same address starts from a clean schema instead of from missing tables.
	applyMigrations(ctx.storage.sql, mailboxMigrations, ctx.storage);
	return { late, rows };
}
