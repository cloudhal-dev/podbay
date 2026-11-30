/**
 * Tier 3: a picture put into the text of a message leaves as a part of the message that the
 * text points to (ADR-0044; boundaries B6 and B4).
 *
 * - a picture is a file of the draft declared `inline`: the Worker makes its content id, and its
 *   type is the kind its first bytes are, never the declared one; bytes of no such kind are
 *   refused with `PICTURE_KIND` and removed;
 * - 2 MiB for one picture and 8 MiB for a message's pictures, refused at the declaration with
 *   `PICTURE_TOO_LARGE`; pictures count in the 32 files and the 18 MiB of a message;
 * - a reader cannot declare one, and someone without a membership is told nothing;
 * - a draft's save and a send refuse a `data:` or `blob:` source and a `cid:` that names no
 *   picture of the draft with `PICTURE_SOURCE`, and store nothing;
 * - the send binding is handed the pictures the text names as inline parts with their content
 *   ids and the kind read from their bytes; one the text no longer names is not sent and its
 *   bytes go; the text part shows a picture as its text in brackets;
 * - an answer and a forward carry the earlier message's pictures with new content ids, each
 *   checked again by its bytes, and none from Spam.
 */
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
	MAX_ATTACHMENTS,
	MAX_ATTACHMENTS_BYTES,
} from "../../modules/mail/shared/sending-limits.ts";
import { sourcesOf } from "../../modules/mail/worker/lib/picture-sources.ts";
import {
	Browser,
	createMailbox,
	json,
	migrate,
	objectAt,
	seedMembership,
	seedUser,
	setupOwner,
} from "./helpers.ts";
import { type FakeSender, fakeSender, letLeave } from "./sending-helpers.ts";

const MAILBOX = "pictures@example.com";
const M = `/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`;
const bucket = (env as unknown as { BUCKET: R2Bucket }).BUCKET;
const MiB = 1024 * 1024;
const CONTENT_ID = /^[0-9a-f]{32}@podbay\.invalid$/;

const PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1,
]);
const GIF = new TextEncoder().encode("GIF89a\x01\x00\x01\x00\x80\x00\x00");
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
const PAGE = new TextEncoder().encode("<!doctype html><script>alert(1)</script>");

interface Shown {
	id: string;
	filename: string;
	type: string;
	size: number;
	content_id?: string;
}
interface Row {
	id: string;
	mimetype: string;
	content_id: string | null;
	disposition: string | null;
	uploading_since: string | null;
	storage_key: string | null;
}
interface HandedPart {
	filename: string;
	type: string;
	content: string;
	disposition: string;
	contentId?: string;
}

const browsers: Record<string, Browser> = {};
const as = (who: string) => browsers[who] as Browser;
const put = (who: string, path: string, body: BodyInit) =>
	as(who).fetch(path, { method: "PUT", body });
let sender: FakeSender;

async function inMailbox<T>(run: (sql: SqlStorage) => T) {
	const stub = await objectAt(MAILBOX);
	return runInDurableObject(stub, (_object, state) => run(state.storage.sql));
}
const rowsOf = (emailId: string) =>
	inMailbox(
		(sql) =>
			[
				...sql.exec(
					`SELECT id, mimetype, content_id, disposition, uploading_since, storage_key
					 FROM attachments WHERE email_id = ? ORDER BY rowid`,
					emailId,
				),
			] as unknown as Row[],
	);
const folderOf = (id: string) =>
	inMailbox((sql) =>
		String([...sql.exec(`SELECT folder_id FROM emails WHERE id = ?`, id)][0]?.folder_id),
	);
const bodyOf = (id: string) =>
	inMailbox((sql) => String([...sql.exec(`SELECT body FROM emails WHERE id = ?`, id)][0]?.body));
const inBucket = async (key: string | null) => key !== null && (await bucket.head(key)) !== null;

async function draft(body = "<p>x</p>", subject = "With a picture"): Promise<string> {
	const res = await as("owner").post(`${M}/drafts`, { to: "to@elsewhere.test", subject, body });
	expect(res.status).toBe(201);
	return (await json<{ id: string }>(res)).id;
}
const declare = (who: string, draftId: string, file: Record<string, unknown>) =>
	as(who).post(`${M}/drafts/${draftId}/attachments`, file);
/** Declares a picture of the text and sends its bytes; gives the stored picture. */
async function picture(
	draftId: string,
	content: Uint8Array<ArrayBuffer>,
	filename = "harbour.png",
) {
	const declared = await declare("owner", draftId, {
		filename,
		// A declared type is never read for a picture: this one says GIF whatever it is.
		type: "image/gif",
		size: content.length,
		inline: true,
	});
	expect(declared.status, filename).toBe(201);
	const file = await json<Shown>(declared);
	const stored = await put("owner", `${M}/drafts/${draftId}/attachments/${file.id}`, content);
	return { file, stored };
}
const save = (id: string, body: string) =>
	put(
		"owner",
		`${M}/drafts/${id}`,
		JSON.stringify({ to: "to@elsewhere.test", subject: "s", body }),
	);
const send = (body: Record<string, unknown>) =>
	as("owner").post(`${M}/emails`, {
		to: "to@elsewhere.test",
		from: MAILBOX,
		subject: "Pictures",
		...body,
	});
const code = async (res: Response) => (await json<{ code: string }>(res)).code;

beforeAll(async () => {
	await migrate();
	expect((await setupOwner()).status).toBe(201);
	browsers.owner = new Browser();
	expect((await as("owner").signIn("owner@example.com")).status).toBe(200);
	expect((await createMailbox(as("owner").cookie, MAILBOX)).status).toBe(201);
	const reader = await seedUser("reader@example.com", "member");
	await seedUser("outsider@example.com", "member");
	await seedMembership(MAILBOX, reader, "reader");
	for (const who of ["reader", "outsider"]) {
		browsers[who] = new Browser();
		expect((await as(who).signIn(`${who}@example.com`)).status).toBe(200);
	}

	// Two received messages whose text has pictures: one in the Inbox, one in Spam. In the first,
	// one picture is a PNG, one says it is a PNG and is an SVG, and one is an ordinary file.
	await inMailbox((sql) => {
		const now = new Date().toISOString();
		for (const [id, folder] of [
			["received", "inbox"],
			["spammed", "spam"],
		]) {
			sql.exec(
				`INSERT INTO emails (id, folder_id, subject, sender, recipient, date, body) VALUES (?, ?, 'Pictures', 'ada@sender.test', ?, ?, ?)`,
				id,
				folder,
				MAILBOX,
				now,
				'<p>Here <img src="cid:logo@sender.test"> and <img src="cid:lie@sender.test"></p>',
			);
		}
		sql.exec(
			`INSERT INTO attachments (id, email_id, filename, mimetype, size, content_id, disposition) VALUES
				('logo', 'received', 'logo.png', 'image/png', ?1, 'logo@sender.test', 'inline'),
				('lie', 'received', 'lie.png', 'image/png', ?2, 'lie@sender.test', 'inline'),
				('report', 'received', 'report.png', 'image/png', ?1, NULL, 'attachment'),
				('spam-logo', 'spammed', 'logo.png', 'image/png', ?1, 'logo@sender.test', 'inline')`,
			PNG.length,
			SVG.length,
		);
	});
	await bucket.put("attachments/received/logo/logo.png", PNG);
	await bucket.put("attachments/received/lie/lie.png", SVG);
	await bucket.put("attachments/received/report/report.png", PNG);
	await bucket.put("attachments/spammed/spam-logo/logo.png", PNG);
});

describe("a picture of the text is a file of the draft (decisions 6 to 8)", () => {
	it("gets a content id from the Worker and the type its bytes are, never the declared one", async () => {
		const id = await draft();
		const { file, stored } = await picture(id, PNG);
		expect(file.content_id).toMatch(CONTENT_ID);
		// Until its bytes have arrived, its type says nothing.
		expect(file.type).toBe("application/octet-stream");
		expect(stored.status).toBe(200);
		expect((await json<Shown>(stored)).type).toBe("image/png");
		const [row] = await rowsOf(id);
		expect(row).toMatchObject({
			id: file.id,
			mimetype: "image/png",
			content_id: file.content_id,
			disposition: "inline",
			uploading_since: null,
		});
	});

	it("nothing of the request becomes the content id", async () => {
		const id = await draft();
		const declared = await declare("owner", id, {
			filename: "x.png",
			type: "image/png",
			size: PNG.length,
			inline: true,
			content_id: "chosen@attacker.test",
			contentId: "chosen@attacker.test",
		});
		expect(declared.status).toBe(201);
		const file = await json<Shown>(declared);
		expect(file.content_id).toMatch(CONTENT_ID);
		const other = await json<Shown>(
			await declare("owner", id, { filename: "y.png", type: "image/png", size: 1, inline: true }),
		);
		expect(other.content_id).not.toBe(file.content_id);
	});

	it.each([
		["an SVG", SVG],
		["a page", PAGE],
	])(
		"declared a picture, %s is refused with PICTURE_KIND, and neither row nor bytes stay",
		async (_, content) => {
			const id = await draft();
			const declared = await declare("owner", id, {
				filename: "photo.png",
				type: "image/png",
				size: content.length,
				inline: true,
			});
			const file = await json<Shown>(declared);
			const before = await rowsOf(id);
			const key = before[0]?.storage_key ?? null;
			const stored = await put("owner", `${M}/drafts/${id}/attachments/${file.id}`, content);
			expect(stored.status).toBe(415);
			expect(await code(stored)).toBe("PICTURE_KIND");
			expect(await rowsOf(id)).toEqual([]);
			expect(await inBucket(key)).toBe(false);
		},
	);

	it("a file that is not declared a picture is a file as before, its declared type kept", async () => {
		const id = await draft();
		const declared = await declare("owner", id, {
			filename: "notes.txt",
			type: "text/plain",
			size: 5,
		});
		const file = await json<Shown>(declared);
		expect(file.content_id).toBeUndefined();
		expect((await put("owner", `${M}/drafts/${id}/attachments/${file.id}`, "hello")).status).toBe(
			200,
		);
		expect((await rowsOf(id))[0]).toMatchObject({ disposition: "attachment", content_id: null });
	});
});

describe("the limits of a picture, within a message's files (question 2, decision 8)", () => {
	it("one picture is 2 MiB at most, refused at the declaration", async () => {
		const id = await draft();
		const ok = await declare("owner", id, {
			filename: "a.png",
			type: "x",
			size: 2 * MiB,
			inline: true,
		});
		expect(ok.status).toBe(201);
		const over = await declare("owner", id, {
			filename: "b.png",
			type: "x",
			size: 2 * MiB + 1,
			inline: true,
		});
		expect(over.status).toBe(413);
		expect(await code(over)).toBe("PICTURE_TOO_LARGE");
		// The same size as a file is a file's to decide: it is taken.
		expect(
			(await declare("owner", id, { filename: "b.bin", type: "x", size: 2 * MiB + 1 })).status,
		).toBe(201);
	});

	it("the pictures of a message are 8 MiB together at most", async () => {
		const id = await draft();
		for (const name of ["1", "2", "3", "4"]) {
			const res = await declare("owner", id, {
				filename: `${name}.png`,
				type: "x",
				size: 2 * MiB,
				inline: true,
			});
			expect(res.status, name).toBe(201);
		}
		const fifth = await declare("owner", id, {
			filename: "5.png",
			type: "x",
			size: 1,
			inline: true,
		});
		expect(fifth.status).toBe(413);
		expect(await code(fifth)).toBe("PICTURE_TOO_LARGE");
	});

	it("pictures count in the 32 files of a message", async () => {
		const id = await draft();
		for (let n = 0; n < MAX_ATTACHMENTS - 1; n++) {
			expect(
				(await declare("owner", id, { filename: `f${n}.txt`, type: "text/plain", size: 1 })).status,
			).toBe(201);
		}
		expect(
			(await declare("owner", id, { filename: "last.png", type: "x", size: 1, inline: true }))
				.status,
		).toBe(201);
		const over = await declare("owner", id, {
			filename: "over.png",
			type: "x",
			size: 1,
			inline: true,
		});
		expect(over.status).toBe(409);
		expect(await code(over)).toBe("DRAFT_TOO_MANY_FILES");
	});

	it("pictures count in the 18 MiB of a message's files", async () => {
		const id = await draft();
		expect(
			(
				await declare("owner", id, {
					filename: "big.bin",
					type: "application/octet-stream",
					size: MAX_ATTACHMENTS_BYTES - MiB,
				})
			).status,
		).toBe(201);
		const over = await declare("owner", id, {
			filename: "p.png",
			type: "x",
			size: MiB + 1,
			inline: true,
		});
		expect(over.status).toBe(413);
		expect(await code(over)).toBe("DRAFT_FILES_TOO_LARGE");
	});
});

describe("who may add a picture (B4, unchanged)", () => {
	it("a reader is refused, and someone without a membership is told nothing", async () => {
		const id = await draft();
		const file = { filename: "p.png", type: "image/png", size: PNG.length, inline: true };
		expect((await declare("reader", id, file)).status).toBe(403);
		expect((await declare("outsider", id, file)).status).toBe(404);
		expect(await rowsOf(id)).toEqual([]);
	});
});

describe("the sources of the text, at a draft's save (decision 9)", () => {
	it.each([
		["data:", '<p><img src="data:image/png;base64,iVBORw0KGgo="></p>'],
		[
			"data: written with character references",
			'<p><img src="&#100;ata:image/png;base64,AAAA"></p>',
		],
		["data: in a srcset", '<p><img src="x.png" srcset="data:image/png;base64,AAAA 2x"></p>'],
		["blob:", '<p><img src="blob:https://podbay.test/8d1e"></p>'],
		[
			"a cid: of no picture of the draft",
			'<p><img src="cid:0123456789abcdef0123456789abcdef@podbay.invalid"></p>',
		],
		["data: on another element", '<p><video src="data:video/mp4;base64,AAAA"></video></p>'],
		// The security review of 2026-11-30: forms a browser reads that a check could miss.
		[
			"data: with zeros before its hex reference",
			'<img src="&#x0000064;ata:image/png;base64,AAAA">',
		],
		["data: with zeros before its reference", '<img src="&#00000100;ata:image/png;base64,AAAA">'],
		[
			"data: in a srcset written with a reference",
			'<img src="x.png" srcset="x.png 1x, &#x64;ata:image/png;base64,AAAA 2x">',
		],
		["data: as a video's poster", '<video poster="data:image/png;base64,AAAA"></video>'],
		[
			"data: as a background",
			'<table background="data:image/png;base64,AAAA"><tr><td>x</td></tr></table>',
		],
		[
			"data: as an SVG image's href",
			'<svg><image href="data:image/png;base64,AAAA"></image></svg>',
		],
		[
			"data: as an SVG image's xlink:href",
			'<svg><image xlink:href="data:image/png;base64,AAAA"></image></svg>',
		],
		[
			"data: in an SVG feImage",
			'<svg><filter><feImage href="data:image/png;base64,AAAA"/></filter></svg>',
		],
		["data: in an SVG use", '<svg><use href="data:image/svg+xml;base64,AAAA#x"/></svg>'],
		["data: in a style attribute", '<p style="background:url(data:image/png;base64,AAAA)">x</p>'],
		[
			"a CSS escape in a style attribute",
			'<p style="background:url(\\64 ata:image/png;base64,AAAA)">x</p>',
		],
		[
			"data: in a style sheet",
			"<style>p{background:url('data:image/png;base64,AAAA')}</style><p>x</p>",
		],
		[
			"a cid: of no picture in a style attribute",
			'<p style="background:url(cid:0123456789abcdef0123456789abcdef@podbay.invalid)">x</p>',
		],
	])("%s is refused with PICTURE_SOURCE, and nothing is saved", async (_, html) => {
		const id = await draft("<p>before</p>");
		const saved = await save(id, html);
		expect(saved.status).toBe(400);
		expect(await code(saved)).toBe("PICTURE_SOURCE");
		expect(await bodyOf(id)).toBe("<p>before</p>");
		// A draft being made is held to the same.
		const made = await as("owner").post(`${M}/drafts`, { subject: "new", body: html });
		expect(made.status).toBe(400);
		expect(await code(made)).toBe("PICTURE_SOURCE");
	});

	it("a cid: of the draft's own picture is saved; one of another draft is not", async () => {
		const id = await draft();
		const { file } = await picture(id, PNG);
		const ok = await save(id, `<p><img src="cid:${file.content_id}" alt="harbour"></p>`);
		expect(ok.status).toBe(200);
		const other = await draft();
		const refused = await save(other, `<p><img src="cid:${file.content_id}"></p>`);
		expect(refused.status).toBe(400);
		expect(await code(refused)).toBe("PICTURE_SOURCE");
	});

	it("HTMLRewriter gives an attribute as it is written, its character references not decoded (ledger: runtime.html_rewriter)", async () => {
		// Pinned so that a change of the runtime is seen: the check decodes named references
		// itself and refuses numeric ones, which holds either way.
		expect(await sourcesOf('<img src="a&amp;b.png"><img src="&#100;ata:x">')).toEqual([
			"a&amp;b.png",
			"&#100;ata:x",
		]);
	});

	it("an ordinary text style and a remote background are saved", async () => {
		const id = await draft();
		const html =
			'<div data-text-style="" style="font-family: Georgia, serif; font-size: 16px; color: #1f2937"><p style="background-image:url(https://example.com/a.png)">x</p></div>';
		expect((await save(id, html)).status).toBe(200);
	});

	it("a remote picture is left as it is (a signature's are not decided by ADR-0044)", async () => {
		const id = await draft();
		const html = '<div data-signature=""><p><img src="https://example.com/logo.png"></p></div>';
		expect((await save(id, html)).status).toBe(200);
		expect(await bodyOf(id)).toBe(html);
	});
});

describe("what leaves (decisions 9 to 11)", () => {
	it("the pictures the text names are handed over as inline parts with their ids; the rest go", async () => {
		const id = await draft();
		const named = (await picture(id, PNG, "harbour.png")).file;
		const unnamed = (await picture(id, GIF, "removed.gif")).file;
		const attached = await json<Shown>(
			await declare("owner", id, { filename: "notes.txt", type: "text/plain", size: 5 }),
		);
		await put("owner", `${M}/drafts/${id}/attachments/${attached.id}`, "notes");
		const unnamedKey = (await rowsOf(id)).find((row) => row.id === unnamed.id)?.storage_key ?? null;
		expect(await inBucket(unnamedKey)).toBe(true);

		const html = `<p>Look:</p><p><img src="cid:${named.content_id}" alt="Harbour at dawn"></p>`;
		sender = await fakeSender(MAILBOX);
		const calls = sender.calls.length;
		const sent = await send({ draft_id: id, html });
		expect(sent.status).toBe(202);
		// The picture the text no longer names is not part of the message: row and bytes are gone.
		expect((await rowsOf(id)).map((row) => row.id).sort()).toEqual([named.id, attached.id].sort());
		expect(await inBucket(unnamedKey)).toBe(false);

		await letLeave(MAILBOX);
		expect(await folderOf(id)).toBe("sent");
		expect(sender.calls.length).toBe(calls + 1);
		const handed = sender.calls.at(-1) as unknown as {
			html: string;
			text: string;
			attachments: HandedPart[];
		};
		const inline = handed.attachments.filter((part) => part.disposition === "inline");
		expect(inline).toHaveLength(1);
		expect(inline[0]).toMatchObject({
			filename: "harbour.png",
			type: "image/png",
			contentId: named.content_id,
		});
		expect(atob(inline[0]?.content ?? "")).toBe(String.fromCharCode(...PNG));
		expect(handed.html).toContain(`cid:${named.content_id}`);
		expect(handed.attachments.map((part) => part.filename).sort()).toEqual([
			"harbour.png",
			"notes.txt",
		]);
		// The text part shows the picture as its text in brackets.
		expect(handed.text).toContain("[Harbour at dawn]");
	});

	it.each([
		["data:", '<p><img src="data:image/png;base64,iVBORw0KGgo="></p>'],
		["blob:", '<p><img src="blob:https://podbay.test/1"></p>'],
		[
			"a cid: of no picture",
			'<p><img src="cid:0123456789abcdef0123456789abcdef@podbay.invalid"></p>',
		],
	])(
		"a send whose text has %s is refused, nothing is stored and nothing leaves",
		async (_, html) => {
			sender = await fakeSender(MAILBOX);
			const calls = sender.calls.length;
			// From a draft: it stays a draft, as it was.
			const id = await draft();
			const fromDraft = await send({ draft_id: id, html });
			expect(fromDraft.status).toBe(400);
			expect(await code(fromDraft)).toBe("PICTURE_SOURCE");
			expect(await folderOf(id)).toBe("draft");
			expect(
				await inMailbox(
					(sql) => [...sql.exec(`SELECT 1 FROM submissions WHERE email_id = ?`, id)].length,
				),
			).toBe(0);
			// Without a draft: no row is made.
			const before = await inMailbox((sql) =>
				Number([...sql.exec(`SELECT COUNT(*) AS n FROM emails`)][0]?.n),
			);
			const alone = await send({ html });
			expect(alone.status).toBe(400);
			expect(await code(alone)).toBe("PICTURE_SOURCE");
			expect(
				await inMailbox((sql) => Number([...sql.exec(`SELECT COUNT(*) AS n FROM emails`)][0]?.n)),
			).toBe(before);
			await letLeave(MAILBOX);
			expect(sender.calls.length).toBe(calls);
		},
	);

	it("the picture of a draft whose bytes have not arrived cannot be named by a send", async () => {
		const id = await draft();
		const declared = await json<Shown>(
			await declare("owner", id, { filename: "p.png", type: "x", size: PNG.length, inline: true }),
		);
		const sent = await send({ draft_id: id, html: `<img src="cid:${declared.content_id}">` });
		expect(sent.status).toBe(400);
		expect(await code(sent)).toBe("PICTURE_SOURCE");
	});
});

describe("answers and forwards carry the earlier message's pictures (question 3, decision 17)", () => {
	const carry = (draftId: string, emailId: string, attachmentIds: string[]) =>
		as("owner").post(`${M}/drafts/${draftId}/attachments/copy`, {
			emailId,
			attachmentIds,
			inline: true,
		});

	it("a picture is copied with a new content id and the kind its bytes are; one that lies is left", async () => {
		const id = await draft();
		const res = await carry(id, "received", ["logo", "lie", "report"]);
		expect(res.status).toBe(200);
		const answer = await json<{ copied: Shown[]; left: { id: string; reason: string }[] }>(res);
		expect(answer.copied).toHaveLength(1);
		const copy = answer.copied[0] as Shown;
		expect(copy).toMatchObject({ filename: "logo.png", type: "image/png" });
		expect(copy.content_id).toMatch(CONTENT_ID);
		expect(copy.content_id).not.toBe("logo@sender.test");
		// An SVG that said PNG is no picture, and a file that is not in the text is not carried.
		expect(answer.left).toEqual([
			{ id: "lie", reason: "kind" },
			{ id: "report", reason: "kind" },
		]);
		const rows = await rowsOf(id);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ disposition: "inline", content_id: copy.content_id });
		// The copy can be named by the draft's text and leaves with it.
		expect(
			(await save(id, `<p>&gt; quoted</p><p><img src="cid:${copy.content_id}" alt="logo"></p>`))
				.status,
		).toBe(200);
	});

	it("none comes from a message in Spam", async () => {
		const id = await draft();
		const res = await carry(id, "spammed", ["spam-logo"]);
		expect(res.status).toBe(200);
		expect(await json(res)).toEqual({ copied: [], left: [{ id: "spam-logo", reason: "spam" }] });
		expect(await rowsOf(id)).toEqual([]);
	});

	it("a reader cannot carry one", async () => {
		const id = await draft();
		const res = await as("reader").post(`${M}/drafts/${id}/attachments/copy`, {
			emailId: "received",
			attachmentIds: ["logo"],
			inline: true,
		});
		expect(res.status).toBe(403);
		expect(await rowsOf(id)).toEqual([]);
	});
});
