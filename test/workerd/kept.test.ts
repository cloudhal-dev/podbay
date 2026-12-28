/**
 * Tier 3: what a mailbox keeps in the bucket (ADR-0047), as `GET …/storage` answers it.
 *
 * - `files` is what the bucket holds of the mailbox, original by original and file by file, and
 *   goes down when mail is deleted for good; it has no limit and no part in the state;
 * - an export, which is one person's, and a file still on its way are not counted;
 * - the index it is read from is made only while the mailbox has room, never at a wake, and until
 *   then the size is not known, which is not zero;
 * - a size that cannot be read costs the figure and not the answer.
 *
 * Who is answered at all is held in `full-mailbox.test.ts`, with the rest of the same answer.
 */
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { MailboxStorage } from "../../modules/mail/shared/storage.ts";
import { STORAGE_LIMITS } from "../../packages/contract/storage-limit.ts";
import { clearSeen, fill, makeRoom, seamOf, seen, sizeAt } from "./full-helpers.ts";
import { createMailbox, json, mime, seedMembership } from "./helpers.ts";
import { as, deliver, ids, inMailbox, path, people, rows } from "./rules-helpers.ts";

const GB = STORAGE_LIMITS.free;
const bucket = (env as unknown as { BUCKET: R2Bucket }).BUCKET;

let made = 0;
async function mailbox(): Promise<{ address: string; base: string }> {
	made += 1;
	const address = `kept${made}@example.com`;
	expect((await createMailbox(as("owner").cookie, address)).status).toBe(201);
	await seedMembership(address, ids.reader as string, "reader");
	return { address, base: path(address) };
}

/** A message put straight into the mailbox, without an original. */
const seed = (address: string, id: string) =>
	inMailbox((sql) => {
		sql.exec(
			`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, read, starred, body, thread_id)
			 VALUES (?1, 'inbox', 'Seed', 'ada@sender.test', ?2, ?3, 0, 0, 'x', ?1)`,
			id,
			address,
			new Date().toISOString(),
		);
	}, address);

beforeAll(() => people([]));

describe("what a mailbox keeps in the bucket (ADR-0047)", () => {
	const read = async (address: string) =>
		json<MailboxStorage>(await as("reader").fetch(`${path(address)}/storage`));
	/** What the bucket itself holds of this mailbox, object by object. */
	const inTheBucket = async (address: string) => {
		const keys = await inMailbox(
			(sql) =>
				[
					...sql.exec(
						`SELECT raw_key AS k FROM emails WHERE raw_key IS NOT NULL
						 UNION ALL SELECT raw_key FROM arrivals
						 UNION ALL SELECT storage_key FROM attachments`,
					),
				].map((row) => String(row.k)),
			address,
		);
		const sizes = await Promise.all(keys.map(async (key) => (await bucket.head(key))?.size ?? 0));
		return { objects: keys.length, bytes: sizes.reduce((sum, size) => sum + size, 0) };
	};
	const withFile = (to: string, subject: string, size: number) =>
		mime(
			{
				From: "ada@sender.test",
				To: to,
				Subject: subject,
				"Content-Type": 'multipart/mixed; boundary="b"',
			},
			[
				"--b",
				"Content-Type: text/plain",
				"",
				"See the file.",
				"--b",
				'Content-Type: text/csv; name="list.csv"',
				'Content-Disposition: attachment; filename="list.csv"',
				"",
				"x".repeat(size),
				"--b--",
			].join("\r\n"),
		);

	it("is the sum of its originals and files as the bucket holds them, and goes down when mail is deleted for good", async () => {
		const { address, base } = await mailbox();
		expect((await read(address)).files).toBe(0);
		await deliver(withFile(address, "With a file", 5000), { to: address });
		await deliver(mime({ From: "ada@sender.test", To: address, Subject: "Without one" }), {
			to: address,
		});
		const held = await inTheBucket(address);
		// Two originals, and the file kept beside the original it came in.
		expect(held.objects).toBe(3);
		expect(held.bytes).toBeGreaterThan(10_000);
		expect((await read(address)).files).toBe(held.bytes);

		const [row] = await rows<{ id: string }>(
			`SELECT id FROM emails WHERE subject = 'With a file'`,
			address,
		);
		expect(
			(await as("owner").fetch(`${base}/emails/${row?.id}`, { method: "DELETE" })).status,
		).toBe(204);
		const left = await inTheBucket(address);
		expect(left.objects).toBe(1);
		expect((await read(address)).files).toBe(left.bytes);
	});

	it("has no part in the state: a mailbox with far more files than its limit takes new mail", async () => {
		const { address } = await mailbox();
		await seed(address, "big");
		await inMailbox((sql) => sql.exec(`UPDATE emails SET raw_size = ?1`, 50 * GB), address);
		expect(await read(address)).toMatchObject({ files: 50 * GB, state: "ok" });
	});

	it("does not count an export, which is its person's alone, or a file whose bytes are not there yet", async () => {
		const { address } = await mailbox();
		await seed(address, "one");
		await inMailbox((sql) => {
			sql.exec(
				`INSERT INTO attachments (id, email_id, filename, mimetype, size, uploading_since)
				 VALUES ('f1', 'one', 'a.txt', 'text/plain', 70, NULL), ('f2', 'one', 'b.txt', 'text/plain', 900, ?1)`,
				new Date().toISOString(),
			);
			sql.exec(
				`INSERT INTO arrivals (id, raw_key, raw_size, envelope_from, started_at, attempts)
				 VALUES ('a1', 'raw/a1', 1000, 'ada@sender.test', ?1, 0)`,
				new Date().toISOString(),
			);
			sql.exec(
				`INSERT INTO exports (id, user_id, state, phase, started_at, last_row, total, archive_size)
				 VALUES ('exp_1', 'someone', 'ready', 'done', ?1, 0, 0, 123456)`,
				new Date().toISOString(),
			);
		}, address);
		// The original that waits to be filed is in the bucket already.
		expect((await read(address)).files).toBe(1070);
	});

	it("is not known, and writes nothing, in a mailbox that fills up before its sizes were indexed", async () => {
		const { address } = await mailbox();
		await seed(address, "one");
		const index = () =>
			rows(`SELECT name FROM sqlite_master WHERE name = 'idx_emails_raw_size'`, address);
		for (const percent of [80, 95, 100]) {
			await sizeAt(address, percent);
			expect((await read(address)).files, String(percent)).toBeNull();
			expect(await index()).toEqual([]);
		}
		// With room again it is made, once, and then read at any size.
		await sizeAt(address, 10);
		expect((await read(address)).files).toBe(0);
		expect(await index()).toHaveLength(1);
		await sizeAt(address, 100);
		await fill(address);
		expect((await read(address)).files).toBe(0);
		await makeRoom(address);
	});

	it("that the database has no room to index stays not known, is tried once, and refuses no mail", async () => {
		const { address, base } = await mailbox();
		await seed(address, "one");
		// The object reads as almost empty, and yet the database is full.
		await sizeAt(address, 10);
		await fill(address);
		await clearSeen(address);
		for (let n = 0; n < 3; n++) {
			expect(await read(address)).toMatchObject({ files: null, state: "ok" });
		}
		const tried = (await seen(address)).statements.filter((one) => one.startsWith("CREATE INDEX"));
		expect(tried).toHaveLength(1);
		// Nothing was remembered of it: a write is tried as soon as there is room.
		await seamOf(address, { failWith: null });
		expect((await as("owner").post(`${base}/emails/one/move`, { folderId: "trash" })).status).toBe(
			200,
		);
	});

	it("writes a row of the index for each message with an original, once", async () => {
		const { address } = await mailbox();
		await inMailbox((sql) => {
			for (let n = 0; n < 500; n++) {
				sql.exec(
					`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, read, starred, body, thread_id, raw_key, raw_size)
					 VALUES (?1, 'inbox', 's', 'ada@sender.test', ?2, ?3, 0, 0, ?4, ?1, ?1, 10)`,
					`m${n}`,
					address,
					new Date().toISOString(),
					"x".repeat(100_000),
				);
			}
		}, address);
		await clearSeen(address);
		expect((await read(address)).files).toBe(5000);
		const { written } = await seen(address);
		expect(written).toBeLessThanOrEqual(502);
		await clearSeen(address);
		await read(address);
		expect((await seen(address)).written).toBe(0);
	});

	it("that cannot be read costs the figure and not the answer", async () => {
		const { address } = await mailbox();
		await inMailbox((sql) => sql.exec(`ALTER TABLE arrivals RENAME TO arrivals_away`), address);
		const res = await as("reader").fetch(`${path(address)}/storage`);
		await inMailbox((sql) => sql.exec(`ALTER TABLE arrivals_away RENAME TO arrivals`), address);
		expect(res.status).toBe(200);
		expect(await json<MailboxStorage>(res)).toMatchObject({ files: null, state: "ok" });
	});
});
