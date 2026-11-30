// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox's export (ADR-0032, decisions 9 to 14): asked for, listed, deleted and downloaded.
 *
 * The guard has already decided: each route needs `mailbox.manage`, so only an owner of the
 * mailbox reaches it, and someone who is not a member, whatever they manage, is told it does not
 * exist; asking for one and downloading it also need fresh proof (`workers/auth/route-table.ts`).
 * Then the mailbox decides who the export is: every call names the signed-in person, and an
 * export that is not theirs, another owner's included, is not there for them.
 *
 * The download is a file and never a page (B2): a POST, which the guard takes from the app's own
 * page alone, answered with the bytes as `application/zip`, as an attachment under a name Podbay
 * makes, streamed from the bucket as it is read. The app posts a form, so the browser writes the
 * file to disk as it arrives; before that it asks the same route, in JSON, whether the download
 * would be served (`{ "check": true }`), so that a request for fresh proof is answered in the
 * app's own dialog and not as a page.
 *
 * Nothing here names `workers/auth/`: the route takes the person, the mailbox and its storage from
 * the guard, as `./figures` does (ADR-0018, step 2.5). The audit log is written through the one
 * writer the mailbox's alarm also uses (`../standing`).
 */
import { log } from "@podbay/platform/log";
import { Hono } from "hono";
import { z } from "zod";
import { EXPORT_CODES, exportFileName } from "../../shared/exports";
import { EXPORT_ID } from "../durableObject/exports";
import type { MailboxDO } from "../durableObject/index";
import type { MailEnv } from "../env";
import { MAILBOX_FULL, roomForAddedData } from "../lib/room";
import { writeAudit } from "../standing";

/** What these routes take from the guard: the person, the mailbox and its storage. */
type Guarded = {
	Bindings: MailEnv;
	Variables: {
		user: { id: string };
		mailbox: { id: string; address: string };
		mailboxStub: DurableObjectStub<MailboxDO>;
	};
};

const M = "/api/v1/mailboxes/:mailboxId";
const NOT_FOUND = { error: "Not found", code: "NOT_FOUND" };
const RUNNING = { error: "An export of this mailbox is being made.", code: EXPORT_CODES.running };
const TOO_LARGE = {
	error: "This mailbox is larger than one archive can be.",
	code: EXPORT_CODES.tooLarge,
};
const GONE = { error: "This export expired or was deleted.", code: EXPORT_CODES.gone };
const INVALID = { error: "Invalid request", code: "INVALID" };
/** The question the app asks before it posts the form: whether the download would be served. */
const CheckBody = z.strictObject({ check: z.literal(true) });

export const exportRoutes = new Hono<Guarded>();

/** One record of the audit log about an export: counts and a size, never a word of mail. */
async function audited(
	c: { env: MailEnv; var: Guarded["Variables"] },
	entry: {
		action: "mailbox.export_started" | "mailbox.export_deleted" | "mailbox.export_downloaded";
		detail: Record<string, number>;
	},
): Promise<void> {
	await writeAudit(c.env.DB, {
		actorUserId: c.var.user.id,
		action: entry.action,
		target: c.var.mailbox.address,
		detail: JSON.stringify(entry.detail),
	});
}

exportRoutes.post(`${M}/exports`, async (c) => {
	// An export writes rows of its own while it is made: from 98 percent of the instance's limit,
	// or while the mailbox remembers a full error, it is not asked for (ADR-0027, decision 7).
	if (!(await roomForAddedData(c.env.DB, c.var.mailboxStub))) return c.json(MAILBOX_FULL, 409);
	const asked = await c.var.mailboxStub.askExport(c.var.mailbox.id, c.var.user.id);
	if (asked === "running") return c.json(RUNNING, 409);
	if (asked === "too_large") return c.json(TOO_LARGE, 400);
	await audited(c, { action: "mailbox.export_started", detail: { messages: asked.total } });
	return c.json(asked, 202);
});

exportRoutes.get(`${M}/exports`, async (c) =>
	c.json(await c.var.mailboxStub.exportsOf(c.var.user.id)),
);

exportRoutes.delete(`${M}/exports/:exportId`, async (c) => {
	const id = c.req.param("exportId");
	if (!EXPORT_ID.test(id)) return c.json(NOT_FOUND, 404);
	const deleted = await c.var.mailboxStub.deleteExport(id, c.var.user.id);
	if (deleted === "not_found") return c.json(NOT_FOUND, 404);
	await audited(c, {
		action: "mailbox.export_deleted",
		detail: { messages: deleted.messages, size: deleted.size },
	});
	return c.body(null, 204);
});

exportRoutes.post(`${M}/exports/:exportId/download`, async (c) => {
	const id = c.req.param("exportId");
	if (!EXPORT_ID.test(id)) return c.json(NOT_FOUND, 404);
	const type = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
	// The app asks first, in JSON, whether the download would be served; then it posts the form.
	const checking = type === "application/json";
	if (checking) {
		const parsed = CheckBody.safeParse(await c.req.json().catch(() => null));
		if (!parsed.success) return c.json(INVALID, 400);
	} else if (type !== "application/x-www-form-urlencoded") {
		return c.json(INVALID, 400);
	}
	const found = await c.var.mailboxStub.exportFor(id, c.var.user.id);
	if (found === "not_found") return c.json(NOT_FOUND, 404);
	if (found === "running") return c.json(RUNNING, 409);
	if (found === "gone") return c.json(GONE, 410);
	if (checking) return c.body(null, 204);
	const object = await c.env.BUCKET.get(found.key);
	if (object === null) {
		log.error("export.missing", { exportId: id });
		return c.json(GONE, 410);
	}
	await audited(c, {
		action: "mailbox.export_downloaded",
		detail: { messages: found.messages, size: object.size },
	});
	// A file, whatever it holds: an archive type, an attachment, a name Podbay made.
	return new Response(object.body.pipeThrough(new FixedLengthStream(object.size)), {
		headers: {
			"Content-Type": "application/zip",
			"Content-Length": String(object.size),
			"Content-Disposition": `attachment; filename="${exportFileName(found.startedAt)}"`,
		},
	});
});
