/**
 * What the tests of exports and of deleting a mailbox share (ADR-0032): mailboxes with an owner,
 * a second owner, a sender, a reader, someone without a membership and an administrator of the
 * instance without one; mail put straight into a mailbox with its originals and files in the
 * bucket; the export driven a step at a time; and its archive read back by ranges.
 */
import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { expect } from "vitest";
import { type Stepped, step } from "../../modules/mail/worker/durableObject/export-steps.ts";
import * as exporting from "../../modules/mail/worker/durableObject/exports.ts";
import { type ExportRow, runningExport } from "../../modules/mail/worker/durableObject/exports.ts";
import { newFileKey, newRawKey } from "../../modules/mail/worker/lib/storage-keys.ts";
import { crc32 } from "../../modules/mail/worker/lib/zip.ts";
import { readZip } from "../helpers/zip-reader.ts";
import {
	Browser,
	createMailbox,
	indexStraight,
	json,
	mailboxName,
	migrate,
	objectAt,
	seedMembership,
	seedUser,
	setupOwner,
	testEnv,
} from "./helpers.ts";

export const bucket = (env as unknown as { BUCKET: R2Bucket }).BUCKET;
export const path = (mailbox: string) => `/api/v1/mailboxes/${encodeURIComponent(mailbox)}`;

const browsers: Record<string, Browser> = {};
export const as = (who: string) => browsers[who] as Browser;
/** The account ids of the people, by who they are. */
export const ids: Record<string, string> = {};

/** The people of the instance, signed in. None of them is a member of anything yet. */
export async function people(): Promise<void> {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	browsers.owner = new Browser();
	expect((await as("owner").signIn("owner@example.com")).status).toBe(200);
	ids.owner = String((await as("owner").me()).id);
	ids.second = await seedUser("second@example.com", "member");
	ids.sender = await seedUser("sender@example.com", "member");
	ids.reader = await seedUser("reader@example.com", "member");
	ids.outsider = await seedUser("outsider@example.com", "member");
	ids.admin = await seedUser("admin@example.com", "admin");
	for (const who of ["second", "sender", "reader", "outsider", "admin"]) {
		browsers[who] = new Browser();
		expect((await as(who).signIn(`${who}@example.com`)).status).toBe(200);
	}
}

/** Signs `who` in again, so their session is fresh for what follows. */
export async function freshly(who: string): Promise<Browser> {
	const browser = new Browser();
	expect((await browser.signIn(`${who}@example.com`)).status).toBe(200);
	browsers[who] = browser;
	return browser;
}

/** A mailbox of its own, owned by the owner, with the second owner, a sender and a reader. */
export async function mailbox(name: string) {
	const address = `${name}@example.com`;
	expect((await createMailbox(as("owner").cookie, address)).status).toBe(201);
	await seedMembership(address, ids.second as string, "owner");
	await seedMembership(address, ids.sender as string, "sender");
	await seedMembership(address, ids.reader as string, "reader");
	const { id } = await mailboxName(address);
	return { address, id, base: path(address) };
}

export async function inMailbox<T>(
	address: string,
	run: (sql: SqlStorage, state: DurableObjectState) => T | Promise<T>,
): Promise<T> {
	return runInDurableObject(await objectAt(address), (_object, state) =>
		run(state.storage.sql, state),
	);
}

export interface Message {
	id: string;
	place?: string;
	subject?: string;
	sender?: string;
	/** The bytes it arrived as: given, the message has an original in the bucket. */
	original?: Uint8Array;
	/** Files, with their names and bytes, in the bucket under the mailbox's id. */
	files?: { name: string; bytes: Uint8Array; type?: string }[];
	labels?: string[];
	read?: boolean;
	starred?: boolean;
	/** Minutes since it was stored. */
	ago?: number;
}

/** Puts mail straight into the mailbox, its originals and files into the bucket. Answers the keys. */
export async function seed(address: string, list: Message[]): Promise<string[]> {
	const { id: mailboxId } = await mailboxName(address);
	const keys: string[] = [];
	const writes: { key: string; bytes: Uint8Array }[] = [];
	for (const one of list) {
		if (one.original !== undefined) {
			const key = newRawKey(mailboxId);
			keys.push(key);
			writes.push({ key, bytes: one.original });
			(one as Message & { rawKey?: string }).rawKey = key;
		}
		for (const file of one.files ?? []) {
			const key = newFileKey(mailboxId);
			keys.push(key);
			writes.push({ key, bytes: file.bytes });
			(file as typeof file & { key?: string }).key = key;
		}
	}
	for (const write of writes) await bucket.put(write.key, write.bytes);
	await inMailbox(address, (sql) => {
		const now = Date.now();
		list.forEach((one, n) => {
			const rawKey = (one as Message & { rawKey?: string }).rawKey ?? null;
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, read, starred, body, thread_id, raw_key, raw_size)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				one.id,
				one.place ?? "inbox",
				one.subject ?? `Subject ${one.id}`,
				one.sender ?? "ada@sender.test",
				one.place === "sent" || one.place === "draft" ? "bob@elsewhere.test" : address,
				new Date(now - (one.ago ?? 60) * 60_000 + n).toISOString(),
				one.read ? 1 : 0,
				one.starred ? 1 : 0,
				`<p>Body of ${one.id}</p>`,
				one.id,
				rawKey,
				one.original?.length ?? null,
			);
			(one.files ?? []).forEach((file, f) => {
				sql.exec(
					`INSERT INTO attachments (id, email_id, filename, mimetype, size, storage_key) VALUES (?, ?, ?, ?, ?, ?)`,
					`${one.id}-file-${f}`,
					one.id,
					file.name,
					file.type ?? "application/octet-stream",
					file.bytes.length,
					(file as typeof file & { key?: string }).key ?? null,
				);
			});
			for (const label of one.labels ?? []) {
				sql.exec(
					`INSERT OR IGNORE INTO labels (id, name, color, created_at) VALUES (?, ?, 0, ?)`,
					`lbl_${label
						.replace(/[^a-z0-9]/gi, "")
						.toLowerCase()
						.padEnd(24, "0")
						.slice(0, 24)}`,
					label,
					new Date().toISOString(),
				);
				sql.exec(
					`INSERT INTO email_labels (email_id, label_id) SELECT ?, id FROM labels WHERE name = ?`,
					one.id,
					label,
				);
			}
		});
		indexStraight(sql);
	});
	return keys;
}

/**
 * An arrival half done (ADR-0015, ADR-0030): its original is in the bucket and its row says so,
 * and no message is filed from it. Answers the key. The ring is a day off, so no alarm runs for it.
 */
export async function newArrival(address: string, mailboxId: string): Promise<string> {
	const key = newRawKey(mailboxId);
	const bytes = new TextEncoder().encode("Subject: on its way\r\n\r\nx\r\n");
	await bucket.put(key, bytes);
	await inMailbox(address, (sql) => {
		const now = Date.now();
		sql.exec(
			`INSERT INTO arrivals (id, raw_key, raw_size, envelope_from, started_at, attempts, ring_at)
			 VALUES (?1, ?2, ?3, 'ada@sender.test', ?4, 0, ?5)`,
			crypto.randomUUID(),
			key,
			bytes.length,
			new Date(now).toISOString(),
			new Date(now + 86_400_000).toISOString(),
		);
	});
	return key;
}

/** Bytes that are not text, of a length; each call with another seed gives others. */
export function noise(length: number, seed = 1): Uint8Array {
	const out = new Uint8Array(length);
	let x = seed;
	for (let i = 0; i < length; i++) {
		x = (x * 1103515245 + 12345) >>> 0;
		out[i] = x >>> 24;
	}
	return out;
}

export interface ExportAnswer {
	id: string;
	state: string;
	done: number;
	total: number;
	size: number | null;
	startedAt: string;
	expiresAt: string | null;
}

/** Asks for an export as `browser`, through its route, expecting it to start. */
export async function ask(browser: Browser, address: string): Promise<ExportAnswer> {
	const res = await browser.post(`${path(address)}/exports`);
	expect(res.status).toBe(202);
	return json<ExportAnswer>(res);
}

/**
 * Starts an export for `person` in the mailbox itself, without the route and without setting the
 * alarm: a test that steps it by hand has no alarm running beside it.
 */
export async function askHere(address: string, person: string): Promise<string> {
	const { id: mailboxId } = await mailboxName(address);
	return inMailbox(address, (sql) => {
		const asked = exporting.ask(sql, mailboxId, person, Date.now());
		if (typeof asked === "string") throw new Error(asked);
		return asked.id;
	});
}

/** Runs the mailbox's alarm until no export is being made, as the platform would. */
export async function finishByAlarm(address: string): Promise<void> {
	for (let n = 0; n < 500; n++) {
		if ((await inMailbox(address, (sql) => runningExport(sql))) === null) return;
		await alarmNow(address);
	}
	throw new Error("the export did not finish");
}

/** The running export's row. */
export const running = (address: string) =>
	inMailbox(address, (sql) => runningExport(sql) as ExportRow);

/**
 * One step of the running export, as the alarm takes it, with a bucket of the test's choosing.
 * Answers what the step read and did.
 */
export async function oneStep(
	address: string,
	bucketOf: (real: R2Bucket, state: DurableObjectState) => R2Bucket = (real) => real,
): Promise<Stepped | undefined> {
	return inMailbox(address, async (sql, state) => {
		const row = runningExport(sql);
		if (row === null) return undefined;
		const own = { ...(env as unknown as Record<string, unknown>), BUCKET: bucketOf(bucket, state) };
		return step({ ctx: state, env: own as never }, row, Date.now);
	});
}

/** Steps the export until it is no longer running. Answers every step's account. */
export async function finish(address: string, bucketOf?: (real: R2Bucket) => R2Bucket) {
	const steps: Stepped[] = [];
	for (let n = 0; n < 2000; n++) {
		const stepped = await oneStep(address, bucketOf);
		if (stepped === undefined) return steps;
		steps.push(stepped);
	}
	throw new Error("the export did not finish");
}

/** Runs the mailbox's alarm now, as the platform would. */
export async function alarmNow(address: string): Promise<void> {
	await inMailbox(address, (_sql, state) => state.storage.setAlarm(Date.now() + 3_600_000));
	await runDurableObjectAlarm(await objectAt(address));
}

export async function rowOf(address: string, exportId: string) {
	return inMailbox(
		address,
		(sql) =>
			[...sql.exec(`SELECT * FROM exports WHERE id = ?1`, exportId)][0] as unknown as
				| ExportRow
				| undefined,
	);
}

/** The archive of a ready export, read from the bucket by ranges and checked by the reader. */
export async function archiveOf(key: string) {
	const head = await bucket.head(key);
	if (head === null) throw new Error("no archive");
	return readZip(
		async (offset, length) => {
			const got = await bucket.get(key, { range: { offset, length } });
			if (got === null) throw new Error("the archive went");
			return new Uint8Array(await got.arrayBuffer());
		},
		head.size,
		(bytes) => crc32(bytes),
	);
}

/**
 * Whether a multipart upload is still open: a part can be put into it. A listing of the bucket
 * does not show an open upload, so this is the only way a test sees one. The part is the last
 * number an upload may have, so it never stands in an archive.
 */
export async function uploadIsOpen(key: string, uploadId: string): Promise<boolean> {
	try {
		await bucket.resumeMultipartUpload(key, uploadId).uploadPart(10_000, new Uint8Array(1));
		return true;
	} catch {
		return false;
	}
}

/** The audit log's records of a kind about a mailbox, oldest first. */
export async function audited(address: string, action: string) {
	return (
		await testEnv.DB.prepare(
			`select "actor_user_id", "detail" from "audit" where "target" = ?1 and "action" = ?2 order by "at"`,
		)
			.bind(address, action)
			.all<{ actor_user_id: string | null; detail: string | null }>()
	).results;
}

/** Every key in the bucket under a prefix. */
export async function listed(prefix: string): Promise<string[]> {
	const found: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await bucket.list({ prefix, cursor });
		found.push(...page.objects.map((object) => object.key));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor !== undefined);
	return found.sort();
}
