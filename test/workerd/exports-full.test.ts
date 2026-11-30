/**
 * Tier 3: the export of a mailbox at a full mailbox (ADR-0032 with ADR-0027 and ADR-0040).
 *
 * - from 98 percent of the instance's limit an export is not asked for (`MAILBOX_FULL`);
 * - an export that reaches 98 percent while it is made, or whose write the database refuses as
 *   full, ends as failed with the reason `full`, its upload aborted, and does not try for ever;
 * - a first step that opened its upload and then meets a full error leaves no upload open.
 *
 * Kept apart from `exports.test.ts` so each file stays within its size.
 */
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { step } from "../../modules/mail/worker/durableObject/export-steps.ts";
import { runExports } from "../../modules/mail/worker/durableObject/exports.ts";
import { STORAGE_LIMITS } from "../../packages/contract/storage-limit.ts";
import {
	alarmNow,
	as,
	askHere,
	audited,
	type ExportAnswer,
	finishByAlarm,
	freshly,
	ids,
	inMailbox,
	mailbox,
	noise,
	oneStep,
	people,
	rowOf,
	seed,
	uploadIsOpen,
} from "./export-helpers.ts";
import { fill, makeRoom, seamOf, sizeAt } from "./full-helpers.ts";
import { json } from "./helpers.ts";

beforeAll(people);

const exportsOf = async (who: string, address: string) =>
	json<ExportAnswer[]>(
		await as(who).fetch(`/api/v1/mailboxes/${encodeURIComponent(address)}/exports`),
	);
const download = (who: string, base: string, id: string) =>
	as(who).fetch(`${base}/exports/${id}/download`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: "download=1",
	});

describe("an export at a full mailbox (ADR-0027, ADR-0040)", () => {
	/** A first step that opens the upload and stops at a read of the bucket that fails. */
	const unreadable = (real: R2Bucket): R2Bucket =>
		({
			get: () => Promise.reject(new Error("the bucket is down")),
			createMultipartUpload: (key: string, options?: R2MultipartOptions) =>
				real.createMultipartUpload(key, options),
			resumeMultipartUpload: (key: string, uploadId: string) =>
				real.resumeMultipartUpload(key, uploadId),
		}) as unknown as R2Bucket;
	const opened = async (address: string, id: string) => {
		await expect(oneStep(address, unreadable)).rejects.toThrow();
		const row = await rowOf(address, id);
		const key = String(row?.object_key);
		const uploadId = String(row?.upload_id);
		expect(await uploadIsOpen(key, uploadId)).toBe(true);
		return { key, uploadId };
	};

	it("is not asked for from 98 percent of the limit: MAILBOX_FULL, and nothing written", async () => {
		const box = await mailbox("full-ask");
		await seed(box.address, [{ id: "a", original: noise(10, 1) }]);
		await sizeAt(box.address, 98, STORAGE_LIMITS.free);
		const refused = await (await freshly("owner")).post(`${box.base}/exports`);
		expect(refused.status).toBe(409);
		expect(await json<{ code: string }>(refused)).toMatchObject({ code: "MAILBOX_FULL" });
		expect(await inMailbox(box.address, (sql) => [...sql.exec(`SELECT id FROM exports`)])).toEqual(
			[],
		);
		await sizeAt(box.address, 97.9, STORAGE_LIMITS.free);
		expect((await as("owner").post(`${box.base}/exports`)).status).toBe(202);
		await seamOf(box.address, { size: null });
		await finishByAlarm(box.address);
	});

	it("ends as failed, its upload aborted, when its mailbox reaches 98 percent while it is made", async () => {
		const box = await mailbox("full-step");
		await seed(box.address, [{ id: "a", original: noise(10, 1) }]);
		const id = await askHere(box.address, ids.owner as string);
		const upload = await opened(box.address, id);
		await sizeAt(box.address, 98, STORAGE_LIMITS.free);
		await alarmNow(box.address);
		expect(await uploadIsOpen(upload.key, upload.uploadId)).toBe(false);
		expect(await exportsOf("owner", box.address)).toMatchObject([
			{ id, state: "failed", reason: "full" },
		]);
		expect(
			await inMailbox(box.address, (sql) => [
				...sql.exec(
					`SELECT (SELECT COUNT(*) FROM export_entries) AS entries, (SELECT COUNT(*) FROM export_pieces) AS pieces`,
				),
			]),
		).toEqual([{ entries: 0, pieces: 0 }]);
		expect(await audited(box.address, "mailbox.export_failed")).toHaveLength(1);
		// It is not taken on again: nothing of it runs.
		expect((await rowOf(box.address, id))?.state).toBe("failed");
		await seamOf(box.address, { size: null });
	});

	it("aborts the upload a first step opened when a write after it is refused as full", async () => {
		// The row the alarm handed the step had no upload yet: the one it opened is named later, or
		// not at all when that write is refused too.
		for (const [name, refused] of [
			["entries", /INTO export_entries/],
			["named", /SET upload_id = \?2/],
		] as const) {
			const box = await mailbox(`full-first-${name}`);
			await seed(box.address, [{ id: "a", original: noise(10, 1) }]);
			const id = await askHere(box.address, ids.owner as string);
			const key = String((await rowOf(box.address, id))?.object_key);
			let uploadId = "";
			await inMailbox(box.address, async (_sql, state) => {
				const failing = refusing(state, refused, (opened) => {
					uploadId = opened;
				});
				await runExports({ ctx: failing, env: env as never }, Date.now, step);
			});
			expect(uploadId, name).not.toBe("");
			expect(await uploadIsOpen(key, uploadId), name).toBe(false);
			expect((await rowOf(box.address, id))?.state, name).toBe("failed");
		}
	});

	it("ends as failed when the database refuses its writes as full, and says so from memory", async () => {
		const box = await mailbox("full-error");
		await seed(box.address, [{ id: "a", original: noise(10, 1) }]);
		const id = await askHere(box.address, ids.owner as string);
		const upload = await opened(box.address, id);
		// Every write but a delete is refused, as the platform does over its limit.
		await fill(box.address);
		await alarmNow(box.address);
		expect(await uploadIsOpen(upload.key, upload.uploadId)).toBe(false);
		// The mark found no room either: the row went by a delete, and the failure is told.
		expect(await rowOf(box.address, id)).toBeUndefined();
		expect(await exportsOf("owner", box.address)).toMatchObject([
			{ id, state: "failed", reason: "full", size: null },
		]);
		await freshly("owner");
		expect((await download("owner", box.base, id)).status).toBe(410);
		expect(await audited(box.address, "mailbox.export_failed")).toHaveLength(1);
		await makeRoom(box.address);
	});
});

/**
 * The mailbox object's state, whose database refuses as full only the statements `refused`
 * matches; every other statement goes through. `opened` is told the upload a first step names.
 */
function refusing(
	state: DurableObjectState,
	refused: RegExp,
	opened: (uploadId: string) => void,
): DurableObjectState {
	const bound = <T extends object>(target: T, name: string | symbol): unknown => {
		const value: unknown = Reflect.get(target, name, target);
		return typeof value === "function" ? value.bind(target) : value;
	};
	const sql = new Proxy(state.storage.sql, {
		get(target, name) {
			if (name !== "exec") return bound(target, name);
			return (query: string, ...bindings: SqlStorageValue[]) => {
				if (/SET upload_id = \?2/.test(query)) opened(String(bindings[1]));
				if (refused.test(query)) throw new Error("database or disk is full: SQLITE_FULL");
				return target.exec(query, ...bindings);
			};
		},
	});
	const storage = new Proxy(state.storage, {
		get: (target, name) => (name === "sql" ? sql : bound(target, name)),
	});
	return new Proxy(state, {
		get: (target, name) => (name === "storage" ? storage : bound(target, name)),
	});
}
