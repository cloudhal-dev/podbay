// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Snooze and mute (ADR-0010, decisions 2, 5, 6 and 10). Each acts on the conversation of the
 * message in the address.
 *
 * - `POST …/emails/:emailId/snooze` with `{ until }`: what of the conversation is in the Inbox
 *   goes to Snoozed until that time. A time that is not still to come is refused (400 `PAST`);
 *   a conversation with nothing in the Inbox is 409 `NOT_IN_INBOX`.
 * - `POST …/emails/:emailId/unsnooze`: what of it is in Snoozed comes back now; 409
 *   `NOT_SNOOZED` when nothing is.
 * - `POST …/emails/:emailId/mute`: every message of it carries the mark, and what is in the
 *   Inbox goes to Archive. `…/unmute` takes the mark off every message.
 *
 * The guard has already checked the right (`mailbox.write` for all four, as moving is) and
 * picked the mailbox, so an id here only ever looks a row up in the database of the mailbox in
 * the address. In a shared mailbox they are the mailbox's, not a person's (decision 9).
 */
import { Hono } from "hono";
import { SNOOZE_CODES, snoozeRefusal } from "../../shared/snooze";
import type { MailboxDO } from "../durableObject/index";
import { WAITS } from "../lib/outgoing";
import { SnoozeRequestSchema } from "../lib/schemas";

const M = "/api/v1/mailboxes/:mailboxId/emails/:emailId";

const NOT_FOUND = { error: "Email not found", code: "NOT_FOUND" } as const;
const PAST = {
	error: "The time to come back at is not one still to come.",
	code: SNOOZE_CODES.past,
};
const NOT_IN_INBOX = {
	error: "Nothing of this conversation is in the Inbox.",
	code: SNOOZE_CODES.notInInbox,
} as const;
const NOT_SNOOZED = {
	error: "Nothing of this conversation is snoozed.",
	code: SNOOZE_CODES.notSnoozed,
} as const;

/**
 * What these routes take from the guard: the mailbox's storage, and nothing of the session. So
 * the file needs nothing of the shell's `workers/auth/` (ADR-0018, step 2.5).
 */
type Guarded = { Variables: { mailboxStub: DurableObjectStub<MailboxDO> } };

export const snooze = new Hono<Guarded>();

snooze.post(`${M}/snooze`, async (c) => {
	const body = SnoozeRequestSchema.safeParse(await c.req.json().catch(() => null));
	if (!body.success) return c.json({ error: "Invalid request.", code: "INVALID" }, 400);
	const now = Date.now();
	if (snoozeRefusal(body.data.until, now) !== null) return c.json(PAST, 400);
	const done = await c.var.mailboxStub.snooze(c.req.param("emailId"), Date.parse(body.data.until));
	if (done === "not_found") return c.json(NOT_FOUND, 404);
	if (done === "scheduled") return c.json(WAITS, 409);
	if (done === "not_in_inbox") return c.json(NOT_IN_INBOX, 409);
	return c.json({ status: "snoozed", messages: done.messages, until: done.until });
});

snooze.post(`${M}/unsnooze`, async (c) => {
	const done = await c.var.mailboxStub.unsnooze(c.req.param("emailId"));
	if (done === "not_found") return c.json(NOT_FOUND, 404);
	if (done === "scheduled") return c.json(WAITS, 409);
	if (done === "not_snoozed") return c.json(NOT_SNOOZED, 409);
	return c.json({ status: "unsnoozed", messages: done.messages });
});

snooze.post(`${M}/mute`, async (c) => {
	const done = await c.var.mailboxStub.mute(c.req.param("emailId"));
	if (done === "not_found") return c.json(NOT_FOUND, 404);
	if (done === "scheduled") return c.json(WAITS, 409);
	return c.json({ status: "muted", messages: done.messages, archived: done.archived });
});

snooze.post(`${M}/unmute`, async (c) => {
	const done = await c.var.mailboxStub.unmute(c.req.param("emailId"));
	if (done === "not_found") return c.json(NOT_FOUND, 404);
	if (done === "scheduled") return c.json(WAITS, 409);
	return c.json({ status: "unmuted", messages: done.messages });
});
