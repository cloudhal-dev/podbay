/**
 * What the tests of ADR-0014 (`bulk.test.ts`, `bulk-left.test.ts`) and of deleting for good
 * (`deleting.test.ts`) are built from: a mailbox of its own for each test, mail put straight
 * into its database, and its state read back as one line a message.
 */
import { env, runInDurableObject } from "cloudflare:test";
import { expect } from "vitest";
import { newFileKey } from "../../modules/mail/worker/lib/storage-keys.ts";
import {
	Browser,
	createMailbox,
	indexStraight,
	json,
	mailboxName,
	migrate,
	objectAt,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";

export interface Step {
	deed: string;
	conversations: number;
	messages: number;
	skipped: { not_found: number; place: number; label_limit: number };
	more: boolean;
}
export interface Counted {
	deed: string;
	conversations: number;
	messages: number;
	more?: boolean;
}
export interface Refusal {
	code: string;
}
export interface Seed {
	id: string;
	place?: string;
	/** The conversation; a message by itself when left out. */
	thread?: string;
	/** Minutes since it was stored. */
	ago?: number;
	read?: boolean;
	starred?: boolean;
	subject?: string;
}

export const browsers: Record<string, Browser> = {};
export const as = (who: string) => browsers[who] as Browser;
export const NO_DEED = "deed_000000000000000000000000";
export const NONE = { not_found: 0, place: 0, label_limit: 0 };

async function inMailbox<T>(
	address: string,
	run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) {
	const stub = await objectAt(address);
	return runInDurableObject(stub, (_object, state) => run(state.storage.sql, state.storage));
}

/** A mailbox of its own, so no test reads what another left. */
export async function mailbox(name: string) {
	const address = `${name}@example.com`;
	expect((await createMailbox(as("owner").cookie, address)).status).toBe(201);
	const base = `/api/v1/mailboxes/${encodeURIComponent(address)}`;
	return {
		address,
		base,
		bulk: (body: unknown, who = "owner") => as(who).post(`${base}/bulk`, body),
		/** A request that is expected to act: its answer. */
		act: async (body: unknown) => json<Step>(await as("owner").post(`${base}/bulk`, body)),
		/** A request with a filter: what was counted. */
		ask: async (body: unknown) => json<Counted>(await as("owner").post(`${base}/bulk`, body)),
		/** One step of a counted deed that is expected to run: its answer. */
		step: async (deed: string) => json<Step>(await as("owner").post(`${base}/bulk/${deed}/run`)),
		back: async (deed: string) =>
			json<{ messages: number; more: boolean }>(
				await as("owner").post(`${base}/bulk/${deed}/undo`),
			),
		run: (deed: string, who = "owner") => as(who).post(`${base}/bulk/${deed}/run`),
		undo: (deed: string, who = "owner") => as(who).post(`${base}/bulk/${deed}/undo`),
		seed: (list: Seed[]) => seed(address, list),
		/** Gives each message a file and an original, both in the bucket. */
		withFiles: (ids: string[]) => withFiles(address, ids),
		/** What of these messages is left in the bucket, by message. */
		inBucket: (ids: string[]) => inBucket(address, ids),
		state: () => state(address),
		sql: <T>(run: (sql: SqlStorage, storage: DurableObjectStorage) => T) => inMailbox(address, run),
	};
}

async function seed(address: string, list: Seed[]) {
	const now = Date.now();
	await inMailbox(address, (sql) => {
		list.forEach((one, index) => {
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, read, starred, body, thread_id)
					VALUES (?, ?, ?, 'ada@sender.test', ?, ?, ?, ?, 'x', ?)`,
				one.id,
				one.place ?? "inbox",
				one.subject ?? `Subject ${one.id}`,
				address,
				// Each a moment after the one before, so "newest" is never a tie.
				new Date(now - (one.ago ?? 60) * 60_000 + index).toISOString(),
				one.read ? 1 : 0,
				one.starred ? 1 : 0,
				one.thread ?? one.id,
			);
		});
		indexStraight(sql);
	});
}

const bucket = (env as unknown as { BUCKET: R2Bucket }).BUCKET;
/** A file's id names its mailbox too, so two tests' messages of one id have two objects. */
const fileId = (address: string, id: string) => `file-${address}-${id}`;
/** The key each seeded file was given, as a file stored since ADR-0029 has one in its row. */
const fileKeys = new Map<string, string>();
const fileOf = (address: string, id: string) => fileKeys.get(`${address} ${id}`) ?? "";
const originalOf = (address: string, id: string) => `originals/${address}/${id}`;

async function withFiles(address: string, ids: string[]) {
	const { id: mailboxId } = await mailboxName(address);
	for (const id of ids) fileKeys.set(`${address} ${id}`, newFileKey(mailboxId));
	await inMailbox(address, (sql) => {
		for (const id of ids) {
			sql.exec(
				`INSERT INTO attachments (id, email_id, filename, mimetype, size, storage_key) VALUES (?, ?, 'a.txt', 'text/plain', 1, ?)`,
				fileId(address, id),
				id,
				fileOf(address, id),
			);
			sql.exec(`UPDATE emails SET raw_key = ? WHERE id = ?`, originalOf(address, id), id);
		}
	});
	for (const id of ids) {
		await bucket.put(fileOf(address, id), "x");
		await bucket.put(originalOf(address, id), "raw");
	}
}

async function inBucket(address: string, ids: string[]): Promise<string[]> {
	const left: string[] = [];
	for (const id of ids) {
		const file = await bucket.head(fileOf(address, id));
		const original = await bucket.head(originalOf(address, id));
		if (file !== null || original !== null) left.push(id);
	}
	return left;
}

/** Every message as `place`, with `r` when read and `*` when starred, and its labels. */
async function state(address: string): Promise<Record<string, string>> {
	return inMailbox(address, (sql) => {
		const labels = new Map<string, string[]>();
		for (const row of sql.exec(
			`SELECT el.email_id, l.name FROM email_labels el JOIN labels l ON l.id = el.label_id ORDER BY l.name`,
		)) {
			labels.set(String(row.email_id), [
				...(labels.get(String(row.email_id)) ?? []),
				String(row.name),
			]);
		}
		const all: Record<string, string> = {};
		for (const row of sql.exec(`SELECT id, folder_id, read, starred FROM emails ORDER BY id`)) {
			const marks = `${row.read ? "r" : ""}${row.starred ? "*" : ""}`;
			const carried = labels.get(String(row.id)) ?? [];
			all[String(row.id)] = [String(row.folder_id), marks, ...carried].filter(Boolean).join(" ");
		}
		return all;
	});
}

export async function label(base: string, name: string): Promise<string> {
	const made = await as("owner").post(`${base}/labels`, { name });
	expect(made.status).toBe(201);
	return (await json<{ id: string }>(made)).id;
}

export const audit = async (address: string) =>
	(
		await testEnv.DB.prepare(
			`select "action", "detail", "actor_user_id" from "audit" where "target" = ?1 and "action" like 'mailbox.bulk%' order by "at"`,
		)
			.bind(address)
			.all<{ action: string; detail: string; actor_user_id: string }>()
	).results;

/** The instance, its owner, and two people who are not members of anything yet. */
export async function people() {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	browsers.owner = new Browser();
	expect((await as("owner").signIn("owner@example.com")).status).toBe(200);
	await seedUser("reader@example.com", "member");
	await seedUser("outsider@example.com", "member");
	for (const who of ["reader", "outsider"]) {
		browsers[who] = new Browser();
		expect((await as(who).signIn(`${who}@example.com`)).status).toBe(200);
	}
	browsers.nobody = new Browser();
}
