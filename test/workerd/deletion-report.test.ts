/**
 * Tier 3: deleting a mailbox says what it removed, and finishes what it could not (ADR-0032,
 * decisions 15 and 16; boundary B4, rule S13).
 *
 * - after a mailbox with messages, files, an arrival half done and a finished export is deleted,
 *   the report's counts are what was put in: rows by table, objects by kind, the index's rows;
 *   the bucket holds none of its keys and nothing under its id, its object holds no row, the
 *   index holds no membership, grant or mark of it, and the audit log keeps the counts;
 * - a bucket that fails one delete leaves the index row and the memberships, answers 500 with
 *   `DELETE_UNFINISHED` and the report so far, and a second delete finishes.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../../apps/podbay/workers/app.ts";
import {
	as,
	askHere,
	bucket,
	finish,
	freshly,
	ids,
	inMailbox,
	listed,
	mailbox,
	newArrival,
	noise,
	oneStep,
	people,
	rowOf,
	seed,
	uploadIsOpen,
} from "./export-helpers.ts";
import { asked, byId, json, ORIGIN, testEnv } from "./helpers.ts";

beforeAll(people);

interface Report {
	rows: Record<string, number>;
	objects: { originals: number; files: number; arrivals: number; exports: number; unnamed: number };
	index: { mailbox: number; memberships: number; keyGrants: number; ownerMarks: number } | null;
	kept: { audit: true };
	checked: { rowsLeft: number; objectsListed: number };
}

/** Everything a mailbox can hold, put in: what each kind was given. */
async function filled(name: string) {
	const box = await mailbox(name);
	const keys = await seed(box.address, [
		{
			id: "one",
			original: noise(500, 1),
			files: [{ name: "a.txt", bytes: noise(10, 2) }],
			labels: ["Work"],
		},
		{ id: "two", original: noise(700, 3) },
		{
			id: "sent",
			place: "sent",
			sender: box.address,
			files: [{ name: "b.pdf", bytes: noise(20, 4) }],
		},
	]);
	// An arrival half done: its original is stored, its message not filed.
	keys.push(await newArrival(box.address, box.id));
	// A finished export.
	await askHere(box.address, ids.owner as string);
	await finish(box.address);
	const exportKey = await inMailbox(box.address, (sql) =>
		String([...sql.exec(`SELECT object_key FROM exports`)][0]?.object_key),
	);
	keys.push(exportKey);
	// A key for programs that names the mailbox, and an owner's mark of the changes they saw.
	const owner = await freshly("owner");
	const key = await owner.post("/api/v1/keys", {
		name: "Reader",
		access: "read",
		mailboxes: [box.address],
	});
	expect(key.status).toBe(201);
	await testEnv.DB.prepare(
		`insert into "manager_changes_seen" ("mailbox_id", "user_id", "seen_up_to") values (?1, ?2, ?3)`,
	)
		.bind(box.id, ids.owner, new Date().toISOString())
		.run();
	return { ...box, keys };
}

const indexRows = async (mailboxId: string) =>
	(await testEnv.DB.prepare(
		`select (select count(*) from "mailboxes" where "id" = ?1) as "mailbox",
			        (select count(*) from "memberships" where "mailbox_id" = ?1) as "memberships",
			        (select count(*) from "api_key_mailboxes" where "mailbox_id" = ?1) as "grants",
			        (select count(*) from "manager_changes_seen" where "mailbox_id" = ?1) as "marks"`,
	)
		.bind(mailboxId)
		.first<{ mailbox: number; memberships: number; grants: number; marks: number }>()) ?? {
		mailbox: -1,
		memberships: -1,
		grants: -1,
		marks: -1,
	};

const left = (address: string) =>
	inMailbox(address, (sql) => [
		...sql.exec(
			`SELECT (SELECT COUNT(*) FROM emails) AS emails, (SELECT COUNT(*) FROM attachments) AS files,
				(SELECT COUNT(*) FROM arrivals) AS arrivals, (SELECT COUNT(*) FROM exports) AS exports`,
		),
	]);

describe("deleting a mailbox", () => {
	it("answers what it removed, and nothing of it is left anywhere", async () => {
		const box = await filled("reported");
		for (const key of box.keys) expect(await bucket.head(key), key).not.toBeNull();
		const owner = await freshly("owner");
		const res = await owner.fetch(box.base, { method: "DELETE" });
		expect(res.status).toBe(200);
		const report = await json<Report>(res);
		expect(report.objects).toEqual({ originals: 2, files: 2, arrivals: 1, exports: 1, unnamed: 0 });
		expect(report.rows).toMatchObject({
			emails: 3,
			attachments: 2,
			arrivals: 1,
			exports: 1,
			labels: 1,
			email_labels: 1,
			identity: 1,
		});
		// The steps' own rows went when the export was ready.
		expect(report.rows.export_entries).toBeUndefined();
		expect(report.index).toEqual({ mailbox: 1, memberships: 4, keyGrants: 1, ownerMarks: 1 });
		expect(report.kept).toEqual({ audit: true });
		expect(report.checked).toEqual({ rowsLeft: 0, objectsListed: 0 });
		// Nothing of it is left: no object, no row of its own, no row of the index.
		for (const key of box.keys) expect(await bucket.head(key), key).toBeNull();
		expect(await listed(`${box.id}/`)).toEqual([]);
		expect(await left(box.address)).toEqual([{ emails: 0, files: 0, arrivals: 0, exports: 0 }]);
		expect(await indexRows(box.id)).toEqual({ mailbox: 0, memberships: 0, grants: 0, marks: 0 });
		// The audit log keeps what went, in counts.
		const audit = await testEnv.DB.prepare(
			`select "detail" from "audit" where "action" = 'mailbox.deleted' and "target" = ?1`,
		)
			.bind(box.address)
			.first<{ detail: string }>();
		expect(JSON.parse(String(audit?.detail))).toEqual({
			rows: report.rows,
			objects: report.objects,
			index: report.index,
		});
		// What the audit log answers is the totals, nothing else of it.
		const page = await json<{ rows: { action: string; detail: unknown }[] }>(
			await owner.post(
				`/api/v1/audit`,
				asked(`action=mailbox.deleted&mailbox=${encodeURIComponent(box.address)}`),
			),
		);
		const rows = Object.values(report.rows).reduce((sum, n) => sum + n, 0);
		expect(page.rows[0]?.detail).toEqual({ removed: { rows, objects: 6, memberships: 4 } });
	});

	it("aborts the upload of an export being made, which no listing of the bucket shows", async () => {
		const box = await mailbox("uploading");
		await seed(box.address, [{ id: "one", original: noise(500, 1) }]);
		const id = await askHere(box.address, ids.owner as string);
		// A first step opens the upload and stops at a read of the bucket that fails.
		const unreadable = (real: R2Bucket): R2Bucket =>
			({
				get: () => Promise.reject(new Error("the bucket is down")),
				createMultipartUpload: (key: string, options?: R2MultipartOptions) =>
					real.createMultipartUpload(key, options),
				resumeMultipartUpload: (key: string, uploadId: string) =>
					real.resumeMultipartUpload(key, uploadId),
			}) as unknown as R2Bucket;
		await expect(oneStep(box.address, unreadable)).rejects.toThrow();
		const row = await rowOf(box.address, id);
		expect(row?.state).toBe("running");
		const key = String(row?.object_key);
		const uploadId = String(row?.upload_id);
		expect(await uploadIsOpen(key, uploadId)).toBe(true);
		// A listing does not see it: the mailbox's id lists the original alone.
		expect(await listed(`${box.id}/export/`)).toEqual([]);
		const res = await (await freshly("owner")).fetch(box.base, { method: "DELETE" });
		expect(res.status).toBe(200);
		const report = await json<Report>(res);
		expect(report.rows.exports).toBe(1);
		expect(report.checked).toEqual({ rowsLeft: 0, objectsListed: 0 });
		expect(await uploadIsOpen(key, uploadId)).toBe(false);
	});

	it("that did not finish says so, keeps the index row, and a second delete finishes", async () => {
		const box = await filled("unfinished");
		const owner = await freshly("owner");
		let deletes = 0;
		const res = await deleteWith(owner, box.base, (keys, real) => {
			deletes += 1;
			if (deletes === 1) return Promise.reject(new Error("the bucket failed"));
			return real(keys);
		});
		expect(res.status).toBe(500);
		const answer = await json<{ code: string; report: Report }>(res);
		expect(answer.code).toBe("DELETE_UNFINISHED");
		expect(answer.report.index).toBeNull();
		// The index row and the memberships stay: the mailbox can be deleted again.
		expect(await indexRows(box.id)).toMatchObject({ mailbox: 1, memberships: 4 });
		expect(await as("reader").fetch(box.base)).toHaveProperty("status", 200);
		const again = await owner.fetch(box.base, { method: "DELETE" });
		expect(again.status).toBe(200);
		const report = await json<Report>(again);
		expect(report.checked).toEqual({ rowsLeft: 0, objectsListed: 0 });
		expect(report.index).toMatchObject({ mailbox: 1, memberships: 4 });
		for (const key of box.keys) expect(await bucket.head(key), key).toBeNull();
		expect(await listed(`${box.id}/`)).toEqual([]);
		expect(await indexRows(box.id)).toEqual({ mailbox: 0, memberships: 0, grants: 0, marks: 0 });
	});

	it("is not reported done while the listing under the mailbox's id still finds something", async () => {
		const box = await filled("listed");
		const owner = await freshly("owner");
		// A bucket whose delete answers that it worked and leaves one object of the mailbox.
		const kept = box.keys[0] as string;
		const res = await deleteWith(owner, box.base, (keys, real) =>
			real((Array.isArray(keys) ? keys : [keys]).filter((key) => key !== kept)),
		);
		expect(res.status).toBe(500);
		const answer = await json<{ code: string; report: Report }>(res);
		expect(answer.code).toBe("DELETE_UNFINISHED");
		expect(answer.report.checked).toEqual({ rowsLeft: 0, objectsListed: 1 });
		expect(answer.report.index).toBeNull();
		expect(await indexRows(box.id)).toMatchObject({ mailbox: 1, memberships: 4 });
		// Deleted again with a bucket that deletes, what is left goes and the mailbox is gone.
		const again = await owner.fetch(box.base, { method: "DELETE" });
		expect(again.status).toBe(200);
		const report = await json<Report>(again);
		expect(report.objects.unnamed).toBe(1);
		expect(report.checked).toEqual({ rowsLeft: 0, objectsListed: 0 });
		expect(await listed(`${box.id}/`)).toEqual([]);
		expect(await indexRows(box.id)).toEqual({ mailbox: 0, memberships: 0, grants: 0, marks: 0 });
	});
});

/** Deletes a mailbox through the Worker with a bucket whose `delete` the test decides. */
async function deleteWith(
	browser: { cookie: string; address: string },
	base: string,
	remove: (
		keys: string | string[],
		real: (keys: string | string[]) => Promise<void>,
	) => Promise<void>,
): Promise<Response> {
	const own = {
		...(env as unknown as Record<string, unknown>),
		BUCKET: new Proxy(bucket, {
			get(target, name) {
				if (name === "delete") {
					return (keys: string | string[]) => remove(keys, (some) => target.delete(some));
				}
				const value = Reflect.get(target, name);
				return typeof value === "function" ? value.bind(target) : value;
			},
		}),
	};
	const headers = new Headers({
		origin: ORIGIN,
		cookie: browser.cookie,
		"cf-connecting-ip": browser.address,
	});
	const ctx = createExecutionContext();
	const res = await worker.fetch(
		new Request(`${ORIGIN}${await byId(base)}`, { method: "DELETE", headers }),
		own as never,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return res;
}
