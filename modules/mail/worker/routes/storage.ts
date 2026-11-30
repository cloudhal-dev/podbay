// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How full a mailbox is, on mail's routes (ADR-0027, decisions 7 and 10; ADR-0040).
 *
 * - `GET …/storage` answers `{ used, limit, assumed, state }`. The guard has already checked the
 *   right (`mailbox.read`: every member), so someone who manages the instance and is not a
 *   member is told the mailbox does not exist before this runs: managing is not reading.
 * - A person's write that adds data (a draft, a send, a filter, a label: `ADDS_DATA`) is weighed
 *   first, and refused from 98 percent of the limit, or while the mailbox remembers a full
 *   error, with 409 `MAILBOX_FULL`, before anything reaches the mailbox.
 * - Whatever a route meets, a full error from the mailbox is answered the same way, 409
 *   `MAILBOX_FULL`, and never as a failure of the server (`fullAnswer`).
 *
 * Moving, marking and the person's small changes are not weighed: the last 2 percent is theirs,
 * and the database itself refuses them at 100 percent. Deleting for good is never refused here.
 */
import { errorFields, log } from "@podbay/platform/log";
import type { Context, MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { isFullError } from "../../shared/storage";
import type { MailboxDO } from "../durableObject/index";
import { MAILBOX_FULL, roomForAddedData, storageOf } from "../lib/room";

const M = "/api/v1/mailboxes/:mailboxId";

/**
 * The routes whose write adds data (ADR-0027, decision 6): what a person writes and stores, and
 * not a move, a mark, a snooze, taking a message back, or a delete. Held by
 * `test/workerd/full-mailbox.test.ts`, so a route joins it on purpose.
 */
export const ADDS_DATA: readonly (readonly ["POST" | "PUT", string])[] = [
	["POST", `${M}/emails`],
	["POST", `${M}/drafts`],
	["PUT", `${M}/drafts/:draftId`],
	["POST", `${M}/drafts/:draftId/attachments`],
	["POST", `${M}/drafts/:draftId/attachments/copy`],
	["POST", `${M}/emails/:id/reply`],
	["POST", `${M}/emails/:id/forward`],
	["POST", `${M}/labels`],
	["PUT", `${M}/emails/:emailId/labels`],
	["PUT", `${M}/rules`],
	["POST", `${M}/blocked-senders`],
	["PUT", `${M}/auto-reply`],
	["POST", `${M}/image-senders`],
];

/**
 * What these routes take from the guard: the mailbox's storage, and nothing of the session. So
 * the file needs nothing of the shell's `workers/auth/` (ADR-0018, step 2.5).
 */
type Guarded = {
	Bindings: { DB: D1Database };
	Variables: { mailboxStub: DurableObjectStub<MailboxDO> };
};

/** Refuses a write that adds data when the mailbox has no room for it. */
export const roomFor: MiddlewareHandler<Guarded> = async (c, next) => {
	if (!(await roomForAddedData(c.env.DB, c.var.mailboxStub))) return c.json(MAILBOX_FULL, 409);
	await next();
};

/**
 * Mail's answer to what a route threw: a full error is `MAILBOX_FULL`; anything else is a
 * failure of the server, logged and answered as the framework would.
 */
export function fullAnswer(error: Error, c: Context): Response {
	if (isFullError(error)) return c.json(MAILBOX_FULL, 409);
	// What the framework answers by itself (an exception that carries its own response).
	if ("getResponse" in error && typeof error.getResponse === "function") {
		return error.getResponse() as Response;
	}
	log.error("mail.route_failed", errorFields(error));
	return c.text("Internal Server Error", 500);
}

export const storage = new Hono<Guarded>();

// Mounted before every other route of mail's, so the weighing runs first.
for (const [method, path] of ADDS_DATA) storage.on(method, path, roomFor);

storage.get(`${M}/storage`, async (c) => c.json(await storageOf(c.env.DB, c.var.mailboxStub)));
