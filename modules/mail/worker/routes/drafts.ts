// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A draft and its files (ADR-0011).
 *
 * A draft keeps its id: it is made once and then saved in place. A file is uploaded once, into
 * its draft, in two steps: it is declared (the limits are checked before a byte travels, and
 * the row is written), then its bytes arrive and go to the bucket as a stream. The key of a
 * file is built from its stored row and from nothing in the request.
 *
 * The guard has already checked the right (`mailbox.write`) and picked the mailbox, so an id
 * here only ever looks a row up in the database of the mailbox in the address.
 *
 * A picture in the text (ADR-0044) is a file of the draft declared with `inline: true`: the
 * Worker makes its content id, reads its kind from its first bytes when they have arrived, and
 * gives the row that kind as its type. A save holds the text to the draft's own pictures: no
 * `data:` or `blob:` source, and no `cid:` that names none of them (`lib/picture-sources.ts`).
 */
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import type { ApiContext } from "../../../../workers/auth/middleware";
import { isAddressOf } from "../../shared/addresses";
import { attachmentRisk } from "../../shared/attachment-risk";
import { Folders } from "../../shared/folders";
import { PICTURE_CODES } from "../../shared/picture-kinds";
import {
	INLINE_PICTURE_TYPES,
	inlinePictureKind,
	newContentId,
	PICTURE_HEAD_BYTES,
} from "../../shared/pictures";
import { checkedNames, namesColumn } from "../../shared/recipient-names";
import { MAIL_CODES } from "../../shared/refusals";
import {
	MAX_COPIED_AT_ONCE,
	MAX_FILE_TYPE_CHARS,
	MAX_FILENAME_BYTES,
} from "../../shared/sending-limits";
import { type Declared, type FileRow, fileKey } from "../durableObject/drafts";
import { addressesOf } from "../lib/addresses";
import { storageFilename } from "../lib/filenames";
import { NAME_REFUSED, NAMES_NOT_RECIPIENTS } from "../lib/outgoing";
import { namedPictures, PICTURE_SOURCE_REFUSED, pictureIdsOf } from "../lib/picture-sources";
import { storageLimit } from "../lib/room";
import { RecipientNamesSchema } from "../lib/schemas";
import { newFileKey } from "../lib/storage-keys";

const M = "/api/v1/mailboxes/:mailboxId";
type C = Context<ApiContext>;

const DraftBody = z.object({
	to: z.string().optional(),
	cc: z.string().optional(),
	bcc: z.string().optional(),
	subject: z.string().optional(),
	body: z.string(),
	in_reply_to: z.string().optional(),
	thread_id: z.string().optional(),
	/** The names a person gave its recipients (ADR-0024, decision 4), as the send routes take them. */
	recipient_names: RecipientNamesSchema.optional(),
	/** The address it is written from: one of the mailbox's (ADR-0036, decision 8). */
	from: z.string().max(254).optional(),
});
type Draft = z.infer<typeof DraftBody>;
const DeclareBody = z.object({
	filename: z.string().min(1),
	type: z.string().min(1).max(MAX_FILE_TYPE_CHARS),
	size: z.number().int().min(1),
	/** A picture in the text (ADR-0044, decision 6): its declared type is not read. */
	inline: z.boolean().optional(),
});
const CopyBody = z.object({
	emailId: z.string().max(128),
	attachmentIds: z.array(z.string().max(128)).min(1).max(MAX_COPIED_AT_ONCE),
	acknowledged: z.boolean().optional(),
	/** The earlier message's pictures in its text, for an answer or a forward (decision 17). */
	inline: z.boolean().optional(),
});

const NOT_A_DRAFT = { error: "No such draft.", code: "NOT_FOUND" } as const;
const REFUSED = {
	too_large: [
		{
			error: "The files of a draft are too large to send together.",
			code: "DRAFT_FILES_TOO_LARGE",
		},
		413,
	],
	too_many: [
		{ error: "A draft holds as many files as a message can carry.", code: "DRAFT_TOO_MANY_FILES" },
		409,
	],
	picture_too_large: [
		{
			error:
				"A picture in the text is at most 2 MiB, and the pictures of a message 8 MiB together.",
			code: PICTURE_CODES.tooLarge,
		},
		413,
	],
} as const;
const NOT_A_PICTURE = {
	error: "A picture in the text is a PNG, a JPEG, a GIF or a WebP picture, by its bytes.",
	code: PICTURE_CODES.kind,
} as const;

const bytes = (text: string): number => new TextEncoder().encode(text).length;
const shown = (file: FileRow) => ({
	id: file.id,
	filename: file.filename,
	type: file.mimetype,
	size: file.size,
	// A picture in the text: the content id its `<img src="cid:…">` names (ADR-0044, decision 6).
	...(file.content_id !== null ? { content_id: file.content_id } : {}),
});

/** A new content id: 128 random bits, nothing of the request (ADR-0044, decision 6). */
const contentId = () => newContentId((random) => crypto.getRandomValues(random));

/**
 * The kind of a picture's stored bytes, read from their beginning (ADR-0044, decision 7), or
 * `null` when they are of none a picture in the text may be, or are not there.
 */
async function storedKind(bucket: R2Bucket, key: string, size: number): Promise<string | null> {
	const head = await bucket.get(key, {
		range: { offset: 0, length: Math.min(size, PICTURE_HEAD_BYTES) },
	});
	if (head === null) return null;
	return inlinePictureKind(new Uint8Array(await head.arrayBuffer()));
}

/**
 * Keeps a picture whose bytes have arrived: reads their kind and marks the row stored with it
 * as its type (decision 7). Bytes of no such kind are removed with their row, and `null` says so.
 */
async function keepPicture(c: C, file: FileRow): Promise<string | null> {
	const kind = await storedKind(c.env.BUCKET, fileKey(file), file.size);
	if (kind === null) {
		const keys = await c.var.mailboxStub.removeFile(file.email_id, file.id);
		await c.env.BUCKET.delete(keys ?? [fileKey(file)]);
	}
	return kind;
}

export const drafts = new Hono<ApiContext>();

/**
 * A draft's body, with its names held to its recipients and to the rules of a name, and its
 * sources to the draft's own pictures (`pictures`, their content ids; ADR-0044, decision 9), or
 * the answer that refuses it whole: nothing of a draft with a wrong name or source is stored.
 */
async function draftBody(c: C, pictures: readonly string[]): Promise<Draft | Response> {
	const parsed = DraftBody.safeParse(await c.req.json().catch(() => null));
	// A body that is not one, a name too long to read among them, is refused before it is read.
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const body = parsed.data;
	const names = checkedNames(body.recipient_names, [body.to, body.cc, body.bcc]);
	if ("refused" in names) {
		return c.json(names.refused === "name" ? NAME_REFUSED : NAMES_NOT_RECIPIENTS, 400);
	}
	// The address a draft is written from is one of the mailbox's, read from the index now, or
	// none given: its own (ADR-0036, decision 8). Any other refuses the save whole.
	const own = c.var.mailbox.address;
	if (body.from !== undefined) {
		const addresses = await addressesOf(c.env.DB, c.var.mailbox.id);
		if (!isAddressOf(addresses, body.from) || body.from.trim() !== body.from) {
			return c.json(
				{ error: "From address must be an address of the mailbox", code: MAIL_CODES.sender },
				400,
			);
		}
	}
	if ((await namedPictures(body.body, pictures)) === null) {
		return c.json(PICTURE_SOURCE_REFUSED, 400);
	}
	return {
		...body,
		from: (body.from ?? own).toLowerCase(),
		recipient_names: names.names ?? undefined,
	};
}

function fields(body: Draft, now: string) {
	return {
		subject: body.subject || "",
		sender: body.from ?? "",
		recipient: (body.to || "").toLowerCase(),
		cc: body.cc?.toLowerCase() || null,
		bcc: body.bcc?.toLowerCase() || null,
		recipient_names: namesColumn(body.recipient_names ?? null),
		date: now,
		body: body.body,
		in_reply_to: body.in_reply_to || null,
	};
}

drafts.post(`${M}/drafts`, async (c) => {
	// A draft being made has no picture yet: its text names none.
	const body = await draftBody(c, []);
	if (body instanceof Response) return body;
	const id = crypto.randomUUID();
	const now = new Date().toISOString();
	await c.var.mailboxStub.createEmail(
		Folders.DRAFT,
		{
			...fields(body, now),
			id,
			email_references: null,
			thread_id: body.thread_id || body.in_reply_to || id,
		},
		[],
		(await storageLimit(c.env.DB)).limit,
	);
	return c.json(
		{ id, status: "draft", subject: body.subject || "", recipient: body.to || "", date: now },
		201,
	);
});

// Saving again saves over the same draft. Only a draft is saved over: an id of a message
// anywhere else does not name one.
drafts.put(`${M}/drafts/:draftId`, async (c) => {
	const id = c.req.param("draftId");
	// The pictures its text may name are the draft's own, whose bytes have arrived.
	const held = (await c.var.mailboxStub.getEmail(id)) as {
		folder_id: string;
		attachments: FileRow[];
	} | null;
	if (held === null || held.folder_id !== Folders.DRAFT) return c.json(NOT_A_DRAFT, 404);
	const body = await draftBody(c, pictureIdsOf(held.attachments));
	if (body instanceof Response) return body;
	const now = new Date().toISOString();
	const saved = await c.var.mailboxStub.saveDraft(
		id,
		{
			...fields(body, now),
			thread_id: body.thread_id || null,
		},
		(await storageLimit(c.env.DB)).limit,
	);
	if (saved === null) return c.json(NOT_A_DRAFT, 404);
	// Files that were declared long ago and never arrived went with this save (#144).
	if (saved.swept.length > 0) await c.env.BUCKET.delete(saved.swept);
	return c.json({
		id,
		status: "draft",
		subject: body.subject || "",
		recipient: body.to || "",
		date: now,
	});
});

/** What a refused declaration answers, or the declared file. */
async function declare(
	c: C,
	file: {
		filename: string;
		mimetype: string;
		size: number;
		stored?: boolean;
		/** A picture in the text: the content id made for it here. */
		content_id?: string;
	},
): Promise<Declared> {
	const declared = await c.var.mailboxStub.declareFile(c.req.param("draftId") ?? "", {
		id: crypto.randomUUID(),
		...file,
		// Under the mailbox's id, and nothing of the file's name (ADR-0029, decision 10).
		storage_key: newFileKey(c.var.mailbox.id),
	});
	// Files that were declared long ago and never arrived went with this change.
	if ("swept" in declared && declared.swept.length > 0) await c.env.BUCKET.delete(declared.swept);
	return declared;
}

drafts.post(`${M}/drafts/:draftId/attachments`, async (c) => {
	const body = DeclareBody.safeParse(await c.req.json().catch(() => null));
	// A name is input like a sender's: it is held to a length and cleaned before it is stored.
	if (!body.success || bytes(body.data.filename) > MAX_FILENAME_BYTES) {
		return c.json({ error: "A file needs a name, a type and a size.", code: "BAD_FILE" }, 400);
	}
	const declared = await declare(c, {
		filename: storageFilename(body.data.filename),
		mimetype: body.data.type,
		size: body.data.size,
		// A picture in the text gets its content id here, from nothing of the request.
		...(body.data.inline === true ? { content_id: contentId() } : {}),
	});
	if ("refused" in declared) {
		if (declared.refused === "not_found") return c.json(NOT_A_DRAFT, 404);
		const [answer, status] = REFUSED[declared.refused];
		return c.json(answer, status);
	}
	return c.json(shown(declared.file), 201);
});

drafts.put(`${M}/drafts/:draftId/attachments/:attachmentId`, async (c) => {
	const draftId = c.req.param("draftId");
	const file = await c.var.mailboxStub.draftFile(draftId, c.req.param("attachmentId"));
	if (file === null) return c.json(NOT_A_DRAFT, 404);
	if (file.uploading_since === null) {
		return c.json({ error: "This file is already stored.", code: "FILE_STORED" }, 409);
	}
	const length = c.req.header("content-length");
	if (length === undefined) {
		return c.json({ error: "The length of the file must be given.", code: "LENGTH_REQUIRED" }, 411);
	}
	const body = c.req.raw.body;
	if (Number(length) !== file.size || body === null) {
		return c.json({ error: "The file is not the size that was declared.", code: "BAD_FILE" }, 400);
	}
	try {
		// The bytes pass through as a stream of exactly the declared length; more or fewer fail.
		await c.env.BUCKET.put(fileKey(file), body.pipeThrough(new FixedLengthStream(file.size)));
	} catch {
		await c.env.BUCKET.delete(fileKey(file));
		return c.json({ error: "The file is not the size that was declared.", code: "BAD_FILE" }, 400);
	}
	// A picture in the text is of the kind its first bytes say, or it is not kept (decision 7).
	let kind: string | undefined;
	if (file.disposition === "inline") {
		const read = await keepPicture(c, file);
		if (read === null) return c.json(NOT_A_PICTURE, 415);
		kind = read;
	}
	if (!(await c.var.mailboxStub.markStored(draftId, file.id, kind))) {
		return c.json({ error: "This file is already stored.", code: "FILE_STORED" }, 409);
	}
	return c.json(shown(kind === undefined ? file : { ...file, mimetype: kind }));
});

drafts.delete(`${M}/drafts/:draftId/attachments/:attachmentId`, async (c) => {
	const keys = await c.var.mailboxStub.removeFile(
		c.req.param("draftId"),
		c.req.param("attachmentId"),
	);
	if (keys === null) return c.json(NOT_A_DRAFT, 404);
	await c.env.BUCKET.delete(keys);
	return c.body(null, 204);
});

/** Why a file of another message was not copied into a draft. */
type LeftReason = "risk" | "size" | "count" | "missing" | "kind" | "spam";

/**
 * Whether a file of another message is a picture of its text that an answer or a forward may
 * carry (ADR-0044, decision 17): marked `inline` with a content id, declared of a kind a picture
 * in the text may be. Its bytes are read again once they are copied.
 */
const isTextPicture = (source: FileRow): boolean =>
	source.disposition === "inline" &&
	typeof source.content_id === "string" &&
	source.content_id !== "" &&
	INLINE_PICTURE_TYPES.includes((source.mimetype ?? "").split(";")[0]?.trim().toLowerCase() ?? "");

// A forward carries the files of the message it forwards: they are copied inside the account,
// and the bytes never reach the browser. A file that can do harm is copied only when the
// person agreed, as for a download. With `inline`, an answer or a forward carries the pictures
// of the earlier message's text (ADR-0044, decision 17): each gets a new content id and is held
// to the limits of a picture, its kind is read again from its bytes, and none comes from Spam.
drafts.post(`${M}/drafts/:draftId/attachments/copy`, async (c) => {
	const body = CopyBody.safeParse(await c.req.json().catch(() => null));
	if (!body.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const { emailId, attachmentIds, acknowledged } = body.data;
	const inline = body.data.inline === true;
	const stub = c.var.mailboxStub;

	const copied: ReturnType<typeof shown>[] = [];
	const left: { id: string; reason: LeftReason }[] = [];
	const ids = [...new Set(attachmentIds)];
	if (inline) {
		// A stranger's mail in Spam gives an answer nothing of its own (question 3).
		const from = (await stub.getEmail(emailId)) as { folder_id: string } | null;
		if (from === null || from.folder_id === Folders.SPAM) {
			return c.json({ copied, left: ids.map((id) => ({ id, reason: "spam" as const })) });
		}
	}
	for (const id of ids) {
		const source = (await stub.getAttachment(id)) as FileRow | null;
		if (source === null || source.email_id !== emailId) {
			left.push({ id, reason: "missing" });
			continue;
		}
		if (inline && !isTextPicture(source)) {
			left.push({ id, reason: "kind" });
			continue;
		}
		if (attachmentRisk(source) !== null && acknowledged !== true) {
			left.push({ id, reason: "risk" });
			continue;
		}
		// Name and type come from the stored row, never from the request.
		const declared = await declare(c, {
			filename: source.filename,
			mimetype: source.mimetype,
			size: source.size,
			...(inline ? { content_id: contentId() } : {}),
		});
		if ("refused" in declared) {
			if (declared.refused === "not_found") return c.json(NOT_A_DRAFT, 404);
			left.push({ id, reason: declared.refused === "too_many" ? "count" : "size" });
			continue;
		}
		const object = await c.env.BUCKET.get(fileKey(source));
		if (object === null) {
			await stub.removeFile(declared.file.email_id, declared.file.id);
			left.push({ id, reason: "missing" });
			continue;
		}
		await c.env.BUCKET.put(fileKey(declared.file), object.body);
		// A copied picture is checked again by its bytes, as an uploaded one is (decision 17).
		let kind: string | undefined;
		if (inline) {
			const read = await keepPicture(c, declared.file);
			if (read === null) {
				left.push({ id, reason: "kind" });
				continue;
			}
			kind = read;
		}
		await stub.markStored(declared.file.email_id, declared.file.id, kind);
		copied.push(shown(kind === undefined ? declared.file : { ...declared.file, mimetype: kind }));
	}
	return c.json({ copied, left });
});
