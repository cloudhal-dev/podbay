// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { type Context, Hono } from "hono";
import { z } from "zod";
import {
	attachmentRisk,
	NEEDS_ACKNOWLEDGEMENT_CODE,
	servedContentType,
} from "../shared/attachment-risk";
import { isLabelId } from "../shared/labels";
import type { MailContext } from "./context";
import { fileKey } from "./durableObject/drafts";
import { features } from "./lib/features";
import { headerFilename } from "./lib/filenames";
import { parseListOrder, type SearchFilterOptions } from "./lib/list-options";
import { mailboxQueries } from "./lib/mailbox-rpc";
import { deleteMessage } from "./lib/messages";
import { sendRequest, takeMessage, WAITS } from "./lib/outgoing";
import { withRemoteImages } from "./lib/remote-images";
import { SearchSchema } from "./lib/schemas";
import { withoutFileKeys } from "./lib/storage-keys";
import { addresses } from "./routes/addresses";
import { bulk } from "./routes/bulk";
import { drafts } from "./routes/drafts";
import { exportRoutes } from "./routes/exports";
import { figures } from "./routes/figures";
import { keys } from "./routes/keys";
import { knownAddresses } from "./routes/known-addresses";
import { labels } from "./routes/labels";
import { live } from "./routes/live";
import { mailboxes } from "./routes/mailboxes";
import { original } from "./routes/original";
import { places } from "./routes/places";
import { handleForwardEmail, handleReplyEmail } from "./routes/reply-forward";
import { rules } from "./routes/rules";
import { sending } from "./routes/sending";
import { snooze } from "./routes/snooze";
import { fullAnswer, storage } from "./routes/storage";

type AppContext = Context<MailContext>;

// -- Request body schemas (kept for validation) ---------------------

// -- Helpers --------------------------------------------------------

function intQuery(c: AppContext, key: string): number | undefined {
	const v = c.req.query(key);
	if (!v) return undefined;
	const n = Number(v);
	return Number.isNaN(n) ? undefined : n;
}

const BAD_ORDER = { error: "A list is ordered newest, unread or starred.", code: "INVALID" };

/** The order asked for, `undefined` for none, or `null` for a value that names none. */
function orderQuery(c: AppContext) {
	const value = c.req.query("order");
	if (value === undefined || value === "") return undefined;
	return parseListOrder(value) ?? null;
}

function boolQuery(c: AppContext, key: string): boolean | undefined {
	const v = c.req.query(key);
	if (v === undefined || v === "") return undefined;
	return v === "true" || v === "1";
}

// -- App & middleware -----------------------------------------------

const app = new Hono<MailContext>();

// Mail's routes. The shell mounts them behind its guard (apps/podbay/workers/index.ts), which decides access
// for every one of them; nothing here checks access again.
// How full the mailbox is (ADR-0027): first, so a write that adds data is weighed before any
// route of mail's runs. A full error from the mailbox, wherever it is met, is `MAILBOX_FULL`.
app.route("/", storage);
app.onError(fullAnswer);
app.route("/", mailboxes);
app.route("/", addresses);
app.route("/", keys);
app.route("/", drafts);
app.route("/", labels);
app.route("/", places);
app.route("/", original);
app.route("/", bulk);
app.route("/", knownAddresses);
app.route("/", live);
app.route("/", sending);
app.route("/", rules);
app.route("/", snooze);
app.route("/", figures);
app.route("/", exportRoutes);

// -- Config ---------------------------------------------------------

app.get("/api/v1/config", (c) => {
	const domainsRaw = c.env.DOMAINS || "";
	const domains = domainsRaw
		.split(",")
		.map((d) => d.trim())
		.filter(Boolean);
	const emailAddresses = c.env.EMAIL_ADDRESSES ?? [];
	return c.json({ domains, emailAddresses, features: features(c.env) });
});

// -- Emails ---------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/emails", async (c: AppContext) => {
	const folder = c.req.query("folder");
	const threaded = boolQuery(c, "threaded");
	const page = intQuery(c, "page");
	const limit = intQuery(c, "limit");
	// Newest first unless the request says otherwise (ADR-0014, decision 25).
	const order = orderQuery(c);
	if (order === null) return c.json(BAD_ORDER, 400);
	const stub = c.var.mailboxStub;

	if (threaded && folder) {
		const emails = await mailboxQueries(stub).getThreadedEmails({ folder, page, limit, order });
		const totalCount = await mailboxQueries(stub).countThreadedEmails(folder);
		return c.json({ emails, totalCount });
	}
	const emails = await stub.getEmails({
		folder,
		page,
		limit,
		order,
	});
	if (folder) {
		const totalCount = await stub.countEmails({ folder });
		return c.json({ emails, totalCount });
	}
	return c.json(emails);
});

app.post("/api/v1/mailboxes/:mailboxId/emails", async (c: AppContext) => {
	const body = await sendRequest(c);
	if (body instanceof Response) return body;
	return takeMessage(c, body, {
		inReplyTo: body.in_reply_to || null,
		references: body.references || [],
		threadId: body.thread_id || null,
	});
});

app.get("/api/v1/mailboxes/:mailboxId/emails/:id", async (c: AppContext) => {
	const stub = c.var.mailboxStub;
	const email = await stub.getEmail(c.req.param("id") ?? "");
	if (!email) return c.json({ error: "Email not found", code: "NOT_FOUND" }, 404);
	// Whether its remote images are shown is the mailbox's answer (ADR-0021, decision 6).
	const [shown] = await withRemoteImages(stub, [withoutFileKeys(email)]);
	return new Response(JSON.stringify(shown), {
		headers: { "Content-Type": "application/json" },
	});
});

// The marks a person changes on one message, and nothing else (rule D2).
const MarksBody = z.strictObject({ read: z.boolean().optional(), starred: z.boolean().optional() });

// What a message is moved to: a place, which the mailbox checks (rule D2).
const MoveBody = z.object({ folderId: z.string().max(64) });

app.put("/api/v1/mailboxes/:mailboxId/emails/:id", async (c: AppContext) => {
	const parsed = MarksBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const { read, starred } = parsed.data;
	const email = await c.var.mailboxStub.updateEmail(c.req.param("id") ?? "", { read, starred });
	if (email === "scheduled") return c.json(WAITS, 409);
	return email
		? c.json(withoutFileKeys(email))
		: c.json({ error: "Email not found", code: "NOT_FOUND" }, 404);
});

app.delete("/api/v1/mailboxes/:mailboxId/emails/:id", async (c: AppContext) => {
	const deleted = await deleteMessage(c.env.BUCKET, c.var.mailboxStub, c.req.param("id") ?? "");
	// A message that waits to leave is taken back first: it is not deleted from under its send.
	if (deleted === "scheduled") return c.json(WAITS, 409);
	return deleted ? c.body(null, 204) : c.json({ error: "Not found", code: "NOT_FOUND" }, 404);
});

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/move", async (c: AppContext) => {
	const parsed = MoveBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const { folderId } = parsed.data;
	const moved = await c.var.mailboxStub.moveEmail(c.req.param("id") ?? "", folderId);
	// Scheduled is neither a source nor a target: only a send fills it (ADR-0016, decision 2).
	if (moved === "scheduled") return c.json(WAITS, 409);
	// Sent is filled by sending, and Drafts takes back only a draft (issue #31).
	if (moved === "not_a_target") {
		return c.json({ error: "This place cannot take that message", code: "NOT_A_TARGET" }, 400);
	}
	return moved
		? c.json({ status: "moved" })
		: c.json({ error: "Folder not found", code: "NOT_FOUND" }, 400);
});

// -- Threads --------------------------------------------------------

// A conversation is named by a message in it: its own name can be a text its first sender chose,
// which is no part of a path (ADR-0049, decision 4).
app.get("/api/v1/mailboxes/:mailboxId/emails/:id/thread", async (c: AppContext) => {
	const stub = c.var.mailboxStub;
	const thread = await stub.threadOf(c.req.param("id") ?? "");
	const messages = thread === null ? [] : await mailboxQueries(stub).getThreadEmails(thread);
	return c.json(await withRemoteImages(stub, messages.map(withoutFileKeys)));
});

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/thread/read", async (c: AppContext) => {
	const thread = await c.var.mailboxStub.threadOf(c.req.param("id") ?? "");
	if (thread !== null) await c.var.mailboxStub.markThreadRead(thread);
	return c.json({ status: "marked_read" });
});

// -- Reply / Forward ------------------------------------------------

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/reply", handleReplyEmail);
app.post("/api/v1/mailboxes/:mailboxId/emails/:id/forward", handleForwardEmail);

// -- Folders --------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/folders", async (c: AppContext) =>
	c.json(await c.var.mailboxStub.getFolders()),
);

// -- Mail that has arrived and is not filed yet (ADR-0030, decision 10) --

app.get("/api/v1/mailboxes/:mailboxId/arrivals", async (c: AppContext) => {
	// How many wait longer than fifteen minutes, and when the oldest came: nothing of them.
	const { waiting, oldest } = await c.var.mailboxStub.waitingArrivals();
	return c.json({ waiting, oldest });
});

// -- Search ---------------------------------------------------------

app.post("/api/v1/mailboxes/:mailboxId/search", async (c: AppContext) => {
	// What is searched for is in the body: a URL never carries a word of mail (ADR-0049).
	const parsed = SearchSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const { page, limit, order: wanted, label, ...fields } = parsed.data;
	// A label that is asked for and is not one finds nothing, never everything.
	if (label !== undefined && !isLabelId(label)) return c.json({ emails: [], totalCount: 0 });
	const order = wanted === undefined ? undefined : parseListOrder(wanted);
	if (wanted !== undefined && order === undefined) return c.json(BAD_ORDER, 400);
	const searchOpts: SearchFilterOptions = { ...fields, query: fields.query ?? "", label };
	const stub = mailboxQueries(c.var.mailboxStub);
	const emails = await stub.searchEmails({ ...searchOpts, page, limit, order });
	const totalCount = await stub.countSearchResults(searchOpts);
	// How many messages the index has not reached yet: they are found the old way meanwhile, and
	// the app says that older mail is still being prepared for search (ADR-0031, decision 11).
	const indexing = await c.var.mailboxStub.searchIndexing();
	return c.json({ emails, totalCount, indexing });
});

// -- Attachments ----------------------------------------------------

// -- Attachments (rule S5) -------------------------------------------
//
// An attachment is a download, never a page: it leaves with `Content-Disposition: attachment`,
// a type the sender did not choose, `nosniff`, and the API's content policy, which sandboxes it
// and lets it load nothing. One that is dangerous by design is not handed over by a plain link:
// the reader has to ask for it, in a request only the app itself can make.

const DownloadBody = z.object({ acknowledged: z.literal(true) });

async function attachmentResponse(c: AppContext, acknowledged: boolean): Promise<Response> {
	const emailId = c.req.param("emailId") ?? "";
	const attachmentId = c.req.param("attachmentId") ?? "";
	const attachment = await c.var.mailboxStub.getAttachment(attachmentId);
	// The file must be one of the message in the address; the key below comes from its row.
	if (!attachment || attachment.email_id !== emailId) {
		return c.json({ error: "Attachment not found", code: "NOT_FOUND" }, 404);
	}
	const risk = attachmentRisk(attachment);
	if (risk !== null && !acknowledged) {
		return c.json(
			{
				error:
					"This attachment can do harm when opened. It is downloaded only when you ask for it.",
				code: NEEDS_ACKNOWLEDGEMENT_CODE,
				risk,
			},
			409,
		);
	}
	const obj = await c.env.BUCKET.get(fileKey(attachment));
	if (!obj) return c.json({ error: "Attachment file not found", code: "NOT_FOUND" }, 404);
	const headers = new Headers();
	// A risky file never leaves with a type a browser would show, whatever the sender called it.
	headers.set(
		"Content-Type",
		risk === null ? servedContentType(attachment.mimetype) : "application/octet-stream",
	);
	headers.set(
		"Content-Disposition",
		`attachment; filename="${headerFilename(attachment.filename)}"; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
	);
	return new Response(obj.body, { headers });
}

app.get("/api/v1/mailboxes/:mailboxId/emails/:emailId/attachments/:attachmentId", (c: AppContext) =>
	attachmentResponse(c, false),
);

// A POST is refused by the guard unless it comes from the app's own origin, so a link in a
// message, or on another site, can never be the acknowledgement.
app.post(
	"/api/v1/mailboxes/:mailboxId/emails/:emailId/attachments/:attachmentId/download",
	async (c: AppContext) => {
		const parsed = DownloadBody.safeParse(await c.req.json().catch(() => null));
		if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
		return attachmentResponse(c, true);
	},
);

export { app };
