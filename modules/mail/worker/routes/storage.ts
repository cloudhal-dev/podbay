// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How full a mailbox is, on mail's routes (ADR-0027, decisions 7 and 10; ADR-0040).
 *
 * - `GET …/storage` answers `{ used, limit, assumed, state, files }`. The guard has already checked the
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
import { answersFull } from "../../shared/storage";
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
	["POST", `${M}/trusted-senders`],
];

/**
 * Every other route of one mailbox that writes (`POST` or `PUT`), and why it is not weighed.
 * `test/workerd/full-mailbox.test.ts` holds that each such route of the route table is in
 * `ADDS_DATA` or here, so a writing route added later is placed on purpose. A draft and a
 * message stored by the mailbox's assistant or a program's key are weighed in the mailbox object
 * itself (`createEmail`, `saveDraft`), whatever route or tool asked.
 */
export const NOT_WEIGHED: Readonly<Record<string, string>> = {
	[`PUT ${M}`]: "the mailbox's settings are in the index, not in its database",
	[`POST ${M}/members`]: "memberships are in the index",
	[`PUT ${M}/members/:userId`]: "memberships are in the index",
	[`POST ${M}/manager-changes/seen`]: "a mark kept in the index",
	[`PUT ${M}/drafts/:draftId/attachments/:attachmentId`]:
		"the bytes go to the bucket; the file's row was weighed when it was declared",
	[`PUT ${M}/emails/:id`]: "a read or star mark: a small change",
	[`POST ${M}/emails/:id/move`]: "a move",
	[`POST ${M}/emails/:emailId/phishing`]: "a move to Spam and a mark: a small change (ADR-0034)",
	[`POST ${M}/emails/:emailId/snooze`]: "a small change of a message's row",
	[`POST ${M}/emails/:emailId/unsnooze`]: "a small change of a message's row",
	[`POST ${M}/emails/:emailId/mute`]: "a small change of a conversation",
	[`POST ${M}/emails/:emailId/unmute`]: "a small change of a conversation",
	[`POST ${M}/emails/:id/unsend`]: "takes a message back into Drafts",
	[`POST ${M}/emails/:id/reschedule`]: "a new time for a waiting message",
	[`POST ${M}/emails/:emailId/attachments/:attachmentId/download`]: "a read",
	[`POST ${M}/emails/:id/original/download`]: "a read",
	[`POST ${M}/search`]: "a read, whose words are in the body (ADR-0049)",
	[`POST ${M}/known-addresses`]: "a read, whose words are in the body (ADR-0049)",
	[`POST ${M}/emails/:id/thread/read`]: "a read mark",
	[`POST ${M}/folders/:folderId/empty`]: "deleting for good, which is never refused",
	[`POST ${M}/bulk`]: "a deed on many conversations: moves and marks",
	[`POST ${M}/bulk/:deedId/run`]: "a step of a deed",
	[`POST ${M}/bulk/:deedId/undo`]: "a deed taken back",
	[`PUT ${M}/labels/:labelId`]: "a label renamed or recoloured",
	[`POST ${M}/exports`]:
		"weighed in its own route, and each of its steps in the mailbox, which ends it as failed when there is no room (ADR-0032)",
	[`POST ${M}/exports/:exportId/download`]: "a read",
};

/**
 * What these routes take from the guard: the mailbox's storage, and nothing of the session. So
 * the file needs nothing of sign-in and access (`@podbay/auth`).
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
	if (answersFull(error)) return c.json(MAILBOX_FULL, 409);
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
