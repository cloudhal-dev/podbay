/**
 * Tier 3: the export of a mailbox (ADR-0032; boundaries B8 and B4).
 *
 * - who may ask: an owner of the mailbox, with fresh proof. Someone without a membership, and an
 *   administrator of the instance without one, are told nothing on all four routes; a reader and
 *   a sender are refused; a session older than ten minutes is asked to prove itself again;
 * - who reaches it: only the person who asked. Another owner of the same mailbox does not see it,
 *   cannot delete it and cannot download it; neither can anyone after they stop being an owner,
 *   and their export is gone from the bucket at the alarm's next run;
 * - the archive: one zip of every message, an original as its exact bytes, a message without one
 *   rebuilt, every name inside it Podbay's whatever the message holds, and a manifest that says
 *   where each is, its labels and marks and where it came from, and what was gone;
 * - the work: an export larger than three parts is made over several runs, no run reads more than
 *   a part and a chunk or makes more than 200 calls, a run that throws is taken up again and
 *   gives the same archive, and six runs that fail in a row end it, its upload aborted;
 * - the download is a file, never a page; an export that expired is gone, object and all.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
	CALLS_PER_STEP,
	CHUNK_BYTES,
	MAX_TRIES,
} from "../../modules/mail/worker/durableObject/export-steps.ts";
import { PART_BYTES } from "../../modules/mail/worker/durableObject/exports.ts";
import { ENTRY_NAME, MANIFEST_NAME } from "../../modules/mail/worker/lib/zip.ts";
import { STORAGE_LIMITS } from "../../packages/contract/storage-limit.ts";
import {
	alarmNow,
	archiveOf,
	as,
	ask,
	askHere,
	audited,
	bucket,
	type ExportAnswer,
	finish,
	finishByAlarm,
	freshly,
	ids,
	inMailbox,
	listed,
	mailbox,
	noise,
	oneStep,
	people,
	rowOf,
	seed,
	uploadIsOpen,
} from "./export-helpers.ts";
import { fill, makeRoom, seamOf, sizeAt } from "./full-helpers.ts";
import { ageSessions, json, request } from "./helpers.ts";

beforeAll(people);

const exportsOf = async (who: string, address: string) =>
	json<ExportAnswer[]>(
		await as(who).fetch(`/api/v1/mailboxes/${encodeURIComponent(address)}/exports`),
	);
const download = (who: string, base: string, id: string, init: RequestInit = {}) =>
	as(who).fetch(`${base}/exports/${id}/download`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: "download=1",
		...init,
	});
const check = (who: string, base: string, id: string) =>
	as(who).post(`${base}/exports/${id}/download`, { check: true });

describe("who may ask for an export", () => {
	it("an owner, with fresh proof; nobody else, and a stale session is asked to prove itself", async () => {
		const box = await mailbox("asking");
		await seed(box.address, [{ id: "one" }]);
		const routes = (id: string) =>
			[
				["POST", `${box.base}/exports`],
				["GET", `${box.base}/exports`],
				["DELETE", `${box.base}/exports/${id}`],
				["POST", `${box.base}/exports/${id}/download`],
			] as const;
		const some = "exp_00000000000000000000000000000000";
		// Without a membership, whatever they manage: the mailbox does not exist for them.
		for (const who of ["outsider", "admin"]) {
			for (const [method, route] of routes(some)) {
				const res = await as(who).fetch(route, {
					method,
					body: method === "GET" ? undefined : "{}",
				});
				expect(res.status, `${who} ${method} ${route}`).toBe(404);
			}
		}
		// A reader and a sender are members, and may not.
		for (const who of ["reader", "sender"]) {
			for (const [method, route] of routes(some)) {
				const res = await as(who).fetch(route, {
					method,
					body: method === "GET" ? undefined : "{}",
				});
				expect(res.status, `${who} ${method} ${route}`).toBe(403);
				expect(await json<{ code: string }>(res)).toMatchObject({ code: "FORBIDDEN" });
			}
		}
		// Without a session: nobody.
		expect((await request(`${box.base}/exports`, { method: "POST", body: "{}" })).status).toBe(401);
		// From another site's page: refused before anything else.
		const foreign = await as("owner").fetch(`${box.base}/exports`, {
			method: "POST",
			body: "{}",
			headers: { origin: "https://evil.test" },
		});
		expect(foreign.status).toBe(403);
		// An owner whose sign-in is older than ten minutes is asked to prove it is them.
		const stale = await freshly("second");
		await ageSessions(ids.second as string, 11);
		const refused = await stale.post(`${box.base}/exports`);
		expect(refused.status).toBe(403);
		expect(await json<{ code: string }>(refused)).toMatchObject({ code: "SESSION_NOT_FRESH" });
		expect(await exportsOf("second", box.address)).toEqual([]);
		// An owner who signed in a moment ago may.
		const owner = await freshly("owner");
		const started = await ask(owner, box.address);
		expect(started).toMatchObject({ state: "running", total: 1, done: 0, size: null });
		expect(started.id).toMatch(/^exp_[0-9a-f]{32}$/);
		// A second while it runs: refused, and it is one export still.
		const again = await owner.post(`${box.base}/exports`);
		expect(again.status).toBe(409);
		expect(await json<{ code: string }>(again)).toMatchObject({ code: "EXPORT_RUNNING" });
		expect(await audited(box.address, "mailbox.export_started")).toEqual([
			{ actor_user_id: ids.owner, detail: JSON.stringify({ messages: 1 }) },
		]);
		await finishByAlarm(box.address);
	});

	it("one at a time in a mailbox: another owner is told that one is being made, and nothing more", async () => {
		// ADR-0032, decision 7: one export at a time. So an owner who asks while another owner's
		// export runs learns that one is running; they learn nothing of whose, and see none of it.
		const box = await mailbox("one-at-a-time");
		await seed(box.address, [{ id: "a" }]);
		const theirs = await askHere(box.address, ids.owner as string);
		const second = await freshly("second");
		const refused = await second.post(`${box.base}/exports`);
		expect(refused.status).toBe(409);
		expect(await json<Record<string, unknown>>(refused)).toEqual({
			error: "An export of this mailbox is being made.",
			code: "EXPORT_RUNNING",
		});
		expect(await exportsOf("second", box.address)).toEqual([]);
		expect((await check("second", box.base, theirs)).status).toBe(404);
		await finish(box.address);
	});

	it("a mailbox larger than an archive can be is refused at the start", async () => {
		const box = await mailbox("too-large");
		await inMailbox(box.address, (sql) => {
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, body, raw_key, raw_size)
				 VALUES ('huge', 'inbox', 'x', 'a@b.test', 'c@d.test', ?, '', ?, ?)`,
				new Date().toISOString(),
				`${box.id}/raw/${"0".repeat(32)}`,
				10_000 * PART_BYTES + 1,
			);
		});
		const res = await (await freshly("owner")).post(`${box.base}/exports`);
		expect(res.status).toBe(400);
		expect(await json<{ code: string }>(res)).toMatchObject({ code: "EXPORT_TOO_LARGE" });
		expect(await inMailbox(box.address, (sql) => [...sql.exec(`SELECT id FROM exports`)])).toEqual(
			[],
		);
	});
});

describe("who reaches an export", () => {
	it("only the person who asked: another owner sees none, deletes none, downloads none", async () => {
		const box = await mailbox("whose");
		await seed(box.address, [
			{ id: "a", original: new TextEncoder().encode("Subject: a\r\n\r\nA\r\n") },
		]);
		const mine = await ask(await freshly("owner"), box.address);
		await finishByAlarm(box.address);
		expect(await exportsOf("owner", box.address)).toMatchObject([{ id: mine.id, state: "ready" }]);
		await freshly("second");
		expect(await exportsOf("second", box.address)).toEqual([]);
		expect((await check("second", box.base, mine.id)).status).toBe(404);
		expect((await download("second", box.base, mine.id)).status).toBe(404);
		expect(
			(await as("second").fetch(`${box.base}/exports/${mine.id}`, { method: "DELETE" })).status,
		).toBe(404);
		// An id of another form names nothing at all.
		expect((await download("owner", box.base, "../../etc")).status).toBe(404);
		// It is still the asker's, and theirs to download.
		expect((await check("owner", box.base, mine.id)).status).toBe(204);
		expect((await download("owner", box.base, mine.id)).status).toBe(200);
	});

	it("is downloaded as a file with fresh proof, from the app's own page, by a form", async () => {
		const box = await mailbox("download");
		await seed(box.address, [
			{ id: "a", original: new TextEncoder().encode("Subject: a\r\n\r\nA\r\n") },
		]);
		const mine = await ask(await freshly("owner"), box.address);
		await finishByAlarm(box.address);
		const row = await rowOf(box.address, mine.id);
		const res = await download("owner", box.base, mine.id);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/zip");
		expect(res.headers.get("content-disposition")).toMatch(
			/^attachment; filename="mailbox-export-\d{8}\.zip"$/,
		);
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
		const bytes = new Uint8Array(await res.arrayBuffer());
		expect(bytes.length).toBe(Number(row?.archive_size));
		expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
		// Another kind of body, another site's page, a link: no bytes.
		const typed = await as("owner").fetch(`${box.base}/exports/${mine.id}/download`, {
			method: "POST",
			headers: { "content-type": "text/plain" },
			body: "x",
		});
		expect(typed.status).toBe(400);
		expect(
			(
				await download("owner", box.base, mine.id, {
					headers: {
						origin: "https://evil.test",
						"content-type": "application/x-www-form-urlencoded",
					},
				})
			).status,
		).toBe(403);
		expect((await as("owner").fetch(`${box.base}/exports/${mine.id}/download`)).status).toBe(404);
		// The page's form, as Chrome posts it under the page's `no-referrer`: `Origin: null`, and the
		// browser's own word that it is a top-level navigation from this origin. It is served.
		const form = (fetchSite: string, mode = "navigate", dest = "document") => ({
			origin: "null",
			"content-type": "application/x-www-form-urlencoded",
			"sec-fetch-site": fetchSite,
			"sec-fetch-mode": mode,
			"sec-fetch-dest": dest,
		});
		const posted = await download("owner", box.base, mine.id, { headers: form("same-origin") });
		expect(posted.status).toBe(200);
		expect(posted.headers.get("content-type")).toBe("application/zip");
		await posted.body?.cancel();
		// Another site's page, a frame with an opaque origin, a request that is not a navigation,
		// and the same words on a route no form posts to: refused.
		for (const headers of [
			form("cross-site"),
			form("same-site"),
			form("same-origin", "cors", "empty"),
			form("same-origin", "navigate", "iframe"),
			{ origin: "null", "content-type": "application/x-www-form-urlencoded" },
		]) {
			const refused = await download("owner", box.base, mine.id, { headers });
			expect(refused.status, JSON.stringify(headers)).toBe(403);
			expect(await json<{ code: string }>(refused)).toMatchObject({ code: "CROSS_ORIGIN" });
		}
		const notAForm = await as("owner").fetch(`${box.base}/exports`, {
			method: "POST",
			headers: form("same-origin"),
			body: "download=1",
		});
		expect(notAForm.status).toBe(403);
		// A sign-in older than ten minutes: asked to prove itself, and the check says so in JSON.
		await ageSessions(ids.owner as string, 11);
		as("owner").forget("session_data");
		const stale = await check("owner", box.base, mine.id);
		expect(stale.status).toBe(403);
		expect(await json<{ code: string }>(stale)).toMatchObject({ code: "SESSION_NOT_FRESH" });
		expect((await download("owner", box.base, mine.id)).status).toBe(403);
		await freshly("owner");
		expect(await audited(box.address, "mailbox.export_downloaded")).toHaveLength(2);
	});

	it("is lost by someone who stops being an owner: refused at once, and gone at the next run", async () => {
		const box = await mailbox("demoted");
		await seed(box.address, [
			{ id: "a", original: new TextEncoder().encode("Subject: a\r\n\r\nA\r\n") },
		]);
		const theirs = await ask(await freshly("second"), box.address);
		await finishByAlarm(box.address);
		const key = String((await rowOf(box.address, theirs.id))?.object_key);
		expect(await bucket.head(key)).not.toBeNull();
		// The first owner makes the second a reader.
		const owner = await freshly("owner");
		const changed = await owner.fetch(`${box.base}/members/${ids.second}`, {
			method: "PUT",
			body: JSON.stringify({ role: "reader" }),
		});
		expect(changed.status).toBe(200);
		expect((await download("second", box.base, theirs.id)).status).toBe(403);
		await alarmNow(box.address);
		expect(await bucket.head(key)).toBeNull();
		expect((await rowOf(box.address, theirs.id))?.state).toBe("gone");
		// Made an owner again, they do not have it back.
		await owner.fetch(`${box.base}/members/${ids.second}`, {
			method: "PUT",
			body: JSON.stringify({ role: "owner" }),
		});
		await freshly("second");
		expect(await exportsOf("second", box.address)).toEqual([]);
		const res = await download("second", box.base, theirs.id);
		expect(res.status).toBe(410);
		expect(await json<{ code: string }>(res)).toMatchObject({ code: "EXPORT_GONE" });
	});

	it("expires: after its time the download is refused and its object is gone", async () => {
		const box = await mailbox("expiring");
		await seed(box.address, [
			{ id: "a", original: new TextEncoder().encode("Subject: a\r\n\r\nA\r\n") },
		]);
		const mine = await ask(await freshly("owner"), box.address);
		await finishByAlarm(box.address);
		const row = await rowOf(box.address, mine.id);
		// Kept for 72 hours from when it was finished.
		const kept = Date.parse(String(row?.expires_at)) - Date.now();
		expect(kept).toBeGreaterThan(72 * 3_600_000 - 120_000);
		expect(kept).toBeLessThanOrEqual(72 * 3_600_000);
		await inMailbox(box.address, (sql) =>
			sql.exec(`UPDATE exports SET expires_at = ?1`, new Date(Date.now() - 1000).toISOString()),
		);
		const late = await download("owner", box.base, mine.id);
		expect(late.status).toBe(410);
		expect(await json<{ code: string }>(late)).toMatchObject({ code: "EXPORT_GONE" });
		await alarmNow(box.address);
		expect(await bucket.head(String(row?.object_key))).toBeNull();
		expect(await listed(`${box.id}/export/`)).toEqual([]);
		expect(await exportsOf("owner", box.address)).toEqual([]);
		expect(await audited(box.address, "mailbox.export_expired")).toHaveLength(1);
	});

	it("is deleted by its person: object first, then its rows", async () => {
		const box = await mailbox("deleting");
		await seed(box.address, [
			{ id: "a", original: new TextEncoder().encode("Subject: a\r\n\r\nA\r\n") },
		]);
		const mine = await ask(await freshly("owner"), box.address);
		await finishByAlarm(box.address);
		const key = String((await rowOf(box.address, mine.id))?.object_key);
		expect(
			(await as("owner").fetch(`${box.base}/exports/${mine.id}`, { method: "DELETE" })).status,
		).toBe(204);
		expect(await bucket.head(key)).toBeNull();
		expect(await exportsOf("owner", box.address)).toEqual([]);
		expect((await download("owner", box.base, mine.id)).status).toBe(410);
		expect(await audited(box.address, "mailbox.export_deleted")).toHaveLength(1);
	});
});

describe("the archive", () => {
	it("holds every message: an original exactly, the rest rebuilt, names Podbay's, and a manifest", async () => {
		const box = await mailbox("archive");
		const originalBytes = new Uint8Array([
			...new TextEncoder().encode("From: ada@sender.test\r\nSubject: ../../x\r\n\r\nHello\r\n"),
			0,
			0xff,
			...noise(3000, 5),
		]);
		const hostile = "../\\/x\u0000y\r\nz";
		await seed(box.address, [
			{
				id: "received",
				original: originalBytes,
				labels: ["Work/../x", "Line\r\nbreak"],
				starred: true,
			},
			{
				id: "sent-one",
				place: "sent",
				sender: box.address,
				subject: hostile,
				read: true,
				files: [{ name: hostile, bytes: noise(200_000, 8) }],
			},
			{ id: "draft-one", place: "draft", sender: box.address, subject: "Draft" },
			{ id: "old-one", place: "archive", subject: "Before originals" },
			{ id: "goes", subject: "Deleted meanwhile" },
		]);
		const id = await askHere(box.address, ids.owner as string);
		// A first run lists what is there and stops at the first read of the bucket, which fails;
		// then a message is deleted before it is written.
		const unreadable = (real: R2Bucket): R2Bucket =>
			({
				get: () => Promise.reject(new Error("the bucket is down")),
				createMultipartUpload: (key: string, options?: R2MultipartOptions) =>
					real.createMultipartUpload(key, options),
				resumeMultipartUpload: (key: string, uploadId: string) =>
					real.resumeMultipartUpload(key, uploadId),
			}) as unknown as R2Bucket;
		await expect(oneStep(box.address, unreadable)).rejects.toThrow();
		await inMailbox(box.address, (sql) => sql.exec(`DELETE FROM emails WHERE id = 'goes'`));
		// And one is stored after the export was asked for: it is not in it.
		await seed(box.address, [{ id: "later", subject: "After" }]);
		await finish(box.address);
		const row = await rowOf(box.address, id);
		expect(row?.state).toBe("ready");
		expect(Number(row?.done)).toBe(4);
		const zip = await archiveOf(String(row?.object_key));
		const names = zip.entries.map((entry) => entry.name);
		expect(names.at(-1)).toBe(MANIFEST_NAME);
		for (const name of names.slice(0, -1)) expect(name).toMatch(ENTRY_NAME);
		expect(names.slice(0, -1).map((name) => name.split("/")[0])).toEqual([
			"inbox",
			"sent",
			"draft",
			"archive",
		]);
		// The original is the bytes that arrived, exactly.
		const first = zip.entries[0];
		expect(Buffer.from((await first?.data()) ?? [])).toEqual(Buffer.from(originalBytes));
		// A rebuilt message is a message: a header block of Podbay's, its subject one field.
		const sent = new TextDecoder().decode(await zip.entries[1]?.data());
		expect(sent).toMatch(/^From: /);
		expect(sent).toContain("MIME-Version: 1.0\r\n");
		expect(sent).toContain("Content-Disposition: attachment;");
		expect(sent.split("\r\n").filter((line) => line.startsWith("Subject:"))).toHaveLength(1);
		const manifest = JSON.parse(new TextDecoder().decode(await zip.entries.at(-1)?.data())) as {
			format: number;
			started: string;
			files: {
				path: string;
				place: string;
				labels: string[];
				read: boolean;
				starred: boolean;
				source: string;
			}[];
			gone: string[];
			originalMissing: string[];
		};
		expect(manifest.format).toBe(1);
		expect(manifest.started).toBe(row?.started_at);
		expect(manifest.files.map((file) => [file.place, file.source])).toEqual([
			["inbox", "original"],
			["sent", "rebuilt"],
			["draft", "rebuilt"],
			["archive", "rebuilt"],
		]);
		expect(manifest.files[0]).toMatchObject({ starred: true, read: false });
		expect(manifest.files[0]?.labels.sort()).toEqual(["Line\r\nbreak", "Work/../x"].sort());
		expect(manifest.files[1]).toMatchObject({ read: true });
		expect(manifest.files.map((file) => file.path)).toEqual(names.slice(0, -1));
		expect(manifest.gone).toEqual(["goes"]);
		expect(manifest.originalMissing).toEqual([]);
		// Nothing of any message's address but in the messages themselves.
		const text = JSON.stringify(manifest);
		expect(text).not.toContain("@");
		// The steps' rows are gone with the work.
		expect(
			await inMailbox(box.address, (sql) => [
				...sql.exec(
					`SELECT (SELECT COUNT(*) FROM export_entries) AS entries, (SELECT COUNT(*) FROM export_pieces) AS pieces`,
				),
			]),
		).toEqual([{ entries: 0, pieces: 0 }]);
		expect(await audited(box.address, "mailbox.export_finished")).toEqual([
			{
				actor_user_id: ids.owner,
				detail: JSON.stringify({ messages: 4, size: Number(row?.archive_size) }),
			},
		]);
	});

	it("writes Bcc for mail this mailbox wrote, by its place or its way out, never by its From", async () => {
		const box = await mailbox("bcc");
		await inMailbox(box.address, (sql) => {
			const at = new Date().toISOString();
			const row = (id: string, place: string, sender: string) =>
				sql.exec(
					`INSERT INTO emails (id, folder_id, subject, sender, recipient, bcc, date, body, thread_id)
					 VALUES (?1, ?2, ?1, ?3, 'to@elsewhere.test', 'hidden@elsewhere.test', ?4, '<p>x</p>', ?1)`,
					id,
					place,
					sender,
					at,
				);
			// Sent from another address of the mailbox, then moved to Archive: its way out says so.
			row("from-alias", "archive", "alias@example.com");
			sql.exec(
				`INSERT INTO submissions (email_id, state, send_at, requested_at, requested_by, sent_at)
				 VALUES ('from-alias', 'sent', ?1, ?1, 'someone', ?1)`,
				at,
			);
			// A draft, written from another address too.
			row("draft", "draft", "alias@example.com");
			// Arrived with the mailbox's own address as its From: it was not written here.
			row("forged", "inbox", box.address);
		});
		const id = await askHere(box.address, ids.owner as string);
		await finish(box.address);
		const zip = await archiveOf(String((await rowOf(box.address, id))?.object_key));
		const head = async (n: number) => {
			const text = new TextDecoder().decode(await zip.entries[n]?.data());
			return text.slice(0, text.indexOf("\r\n\r\n"));
		};
		expect(await head(0)).toMatch(/^Bcc: hidden@elsewhere\.test$/m);
		expect(await head(1)).toMatch(/^Bcc: hidden@elsewhere\.test$/m);
		expect(await head(2)).not.toMatch(/^Bcc:/m);
	});

	it("rebuilds a message whose original is not in the bucket, and says so", async () => {
		const box = await mailbox("missing");
		await seed(box.address, [
			{ id: "lost", original: new TextEncoder().encode("Subject: x\r\n\r\nx\r\n") },
		]);
		const key = await inMailbox(box.address, (sql) =>
			String([...sql.exec(`SELECT raw_key FROM emails`)][0]?.raw_key),
		);
		await bucket.delete(key);
		const id = await askHere(box.address, ids.owner as string);
		await finish(box.address);
		const zip = await archiveOf(String((await rowOf(box.address, id))?.object_key));
		const manifest = JSON.parse(new TextDecoder().decode(await zip.entries.at(-1)?.data())) as {
			files: { path: string; source: string }[];
			originalMissing: string[];
		};
		expect(manifest.files).toMatchObject([{ source: "rebuilt" }]);
		expect(manifest.originalMissing).toEqual([manifest.files[0]?.path]);
		expect(new TextDecoder().decode(await zip.entries[0]?.data())).toContain("MIME-Version: 1.0");
	});
});

describe("the work, in steps", () => {
	/** Four originals of 13 MiB: more than three parts of 16 MiB. */
	const big = (n: number) => noise(13 * 1024 * 1024, 100 + n);

	it("is made over several runs, none reading more than a part and a chunk, none of more than 200 calls", async () => {
		const box = await mailbox("large");
		await seed(
			box.address,
			[0, 1, 2, 3].map((n) => ({ id: `big-${n}`, original: big(n) })),
		);
		const id = await askHere(box.address, ids.owner as string);
		const steps = await finish(box.address);
		expect(steps.length).toBeGreaterThanOrEqual(4);
		for (const stepped of steps) {
			expect(stepped.read).toBeLessThanOrEqual(PART_BYTES + CHUNK_BYTES);
			expect(stepped.calls).toBeLessThanOrEqual(CALLS_PER_STEP);
		}
		const row = await rowOf(box.address, id);
		expect(row?.state).toBe("ready");
		expect(Number(row?.archive_size)).toBeGreaterThan(3 * PART_BYTES);
		const zip = await archiveOf(String(row?.object_key));
		for (const n of [0, 1, 2, 3]) {
			const bytes = await zip.entries[n]?.data();
			expect(Buffer.from(bytes ?? []).equals(Buffer.from(big(n))), `original ${n}`).toBe(true);
		}
	}, 180_000);

	it("taken up again after a run that threw, gives the same archive", async () => {
		const box = await mailbox("resumed");
		await seed(
			box.address,
			[0, 1, 2].map((n) => ({ id: `big-${n}`, original: big(n) })),
		);
		// A clean export first.
		const clean = await askHere(box.address, ids.owner as string);
		await finish(box.address);
		const cleanZip = await archiveOf(String((await rowOf(box.address, clean))?.object_key));
		// Then one whose bucket fails once, at the second part it uploads.
		const broken = await askHere(box.address, ids.owner as string);
		let uploads = 0;
		const failingOnce = (real: R2Bucket): R2Bucket =>
			({
				get: (key: string, options?: R2GetOptions) => real.get(key, options),
				createMultipartUpload: (key: string, options?: R2MultipartOptions) =>
					real.createMultipartUpload(key, options),
				resumeMultipartUpload: (key: string, uploadId: string) => {
					const upload = real.resumeMultipartUpload(key, uploadId);
					return {
						key,
						uploadId,
						uploadPart: async (n: number, value: Uint8Array) => {
							uploads += 1;
							if (uploads === 2) throw new Error("the bucket failed");
							return upload.uploadPart(n, value);
						},
						abort: () => upload.abort(),
						complete: (parts: R2UploadedPart[]) => upload.complete(parts),
					};
				},
				delete: (keys: string | string[]) => real.delete(keys),
				head: (key: string) => real.head(key),
				list: (options?: R2ListOptions) => real.list(options),
			}) as unknown as R2Bucket;
		let threw = 0;
		for (let n = 0; n < 200; n++) {
			try {
				if ((await oneStep(box.address, failingOnce)) === undefined) break;
			} catch {
				threw += 1;
			}
		}
		expect(threw).toBe(1);
		const row = await rowOf(box.address, broken);
		expect(row?.state).toBe("ready");
		const brokenZip = await archiveOf(String(row?.object_key));
		// The same entries, byte for byte by their checksums; the manifests differ only in when
		// each export started.
		const lines = (zip: typeof cleanZip) =>
			zip.entries.slice(0, -1).map((entry) => [entry.name, entry.crc, entry.size]);
		expect(lines(brokenZip)).toEqual(lines(cleanZip));
		const filesOf = async (zip: typeof cleanZip) =>
			(JSON.parse(new TextDecoder().decode(await zip.entries.at(-1)?.data())) as { files: unknown })
				.files;
		expect(await filesOf(brokenZip)).toEqual(await filesOf(cleanZip));
		for (const n of [0, 1, 2]) {
			expect(
				Buffer.from((await brokenZip.entries[n]?.data()) ?? []).equals(Buffer.from(big(n))),
			).toBe(true);
		}
	}, 180_000);

	it("aborts the upload a step opened when its export was deleted while the bucket answered", async () => {
		const box = await mailbox("deleted-meanwhile");
		await seed(box.address, [{ id: "a", original: noise(100, 1) }]);
		const id = await askHere(box.address, ids.owner as string);
		let opened: { key: string; uploadId: string } | null = null;
		// The export is deleted while the bucket opens its upload: the delete found no upload in
		// the row to abort, so only the step can.
		const deletedMeanwhile = (real: R2Bucket, state: DurableObjectState): R2Bucket =>
			({
				createMultipartUpload: async (key: string, options?: R2MultipartOptions) => {
					const upload = await real.createMultipartUpload(key, options);
					opened = { key, uploadId: upload.uploadId };
					state.storage.sql.exec(
						`UPDATE exports SET state = 'gone', object_key = NULL WHERE id = ?1`,
						id,
					);
					return upload;
				},
				resumeMultipartUpload: (key: string, uploadId: string) =>
					real.resumeMultipartUpload(key, uploadId),
				get: (key: string, options?: R2GetOptions) => real.get(key, options),
			}) as unknown as R2Bucket;
		expect(await oneStep(box.address, deletedMeanwhile)).toBeUndefined();
		const made = opened as { key: string; uploadId: string } | null;
		expect(made).not.toBeNull();
		expect(await uploadIsOpen(String(made?.key), String(made?.uploadId))).toBe(false);
		expect((await rowOf(box.address, id))?.upload_id).toBeNull();
	});

	it("fails after six runs in a row that did not finish: its upload aborted, its rows removed", async () => {
		const box = await mailbox("failing");
		await seed(box.address, [{ id: "a", original: noise(1000, 1) }]);
		const id = await askHere(box.address, ids.owner as string);
		const broken = (real: R2Bucket): R2Bucket =>
			({
				get: () => Promise.reject(new Error("the bucket is down")),
				createMultipartUpload: (key: string, options?: R2MultipartOptions) =>
					real.createMultipartUpload(key, options),
				resumeMultipartUpload: (key: string, uploadId: string) =>
					real.resumeMultipartUpload(key, uploadId),
				delete: (keys: string | string[]) => real.delete(keys),
			}) as unknown as R2Bucket;
		for (let n = 0; n < MAX_TRIES; n++) {
			await expect(oneStep(box.address, broken)).rejects.toThrow();
		}
		const before = await rowOf(box.address, id);
		expect(Number(before?.tries)).toBe(MAX_TRIES);
		// The upload is open now: a part can be put into it.
		const key = String(before?.object_key);
		const uploadId = String(before?.upload_id);
		expect(await uploadIsOpen(key, uploadId)).toBe(true);
		await oneStep(box.address);
		// The upload was aborted: nothing more can be put into it or made of it.
		expect(await uploadIsOpen(key, uploadId)).toBe(false);
		const row = await rowOf(box.address, id);
		expect(row?.state).toBe("failed");
		expect(row?.upload_id).toBeNull();
		expect(row?.object_key).toBeNull();
		expect(await listed(`${box.id}/export/`)).toEqual([]);
		expect(
			await inMailbox(box.address, (sql) => [
				...sql.exec(
					`SELECT (SELECT COUNT(*) FROM export_entries) AS entries, (SELECT COUNT(*) FROM export_pieces) AS pieces`,
				),
			]),
		).toEqual([{ entries: 0, pieces: 0 }]);
		expect(await exportsOf("owner", box.address)).toMatchObject([{ id, state: "failed" }]);
		expect(await audited(box.address, "mailbox.export_failed")).toHaveLength(1);
		// It does not hold the mailbox: another may be asked for.
		expect((await (await freshly("owner")).post(`${box.base}/exports`)).status).toBe(202);
		await finishByAlarm(box.address);
	});

	it("is set going by the route through the mailbox's one alarm, and a ready one waits only for its expiry", async () => {
		const box = await mailbox("alarm-order");
		await seed(box.address, [{ id: "a", original: noise(10, 1) }]);
		await ask(await freshly("owner"), box.address);
		// The route set the mailbox's one alarm, for now; the alarm's run finishes it.
		await finishByAlarm(box.address);
		const left = await inMailbox(box.address, (_sql, state) => state.storage.getAlarm());
		// A ready export waits only for its expiry.
		const row = (await exportsOf("owner", box.address))[0];
		expect(left).toBe(Date.parse(String(row?.expiresAt)));
	});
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
