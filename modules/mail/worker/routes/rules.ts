// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { writeAudit } from "@podbay/auth/store";
/**
 * The rules of a mailbox for its incoming mail (ADR-0008, decisions 7, 8 and 12).
 *
 * - `GET …/rules` answers the filters in their order and the blocked senders.
 * - `PUT …/rules` replaces the filters with the list it is given, in that order.
 * - `POST …/blocked-senders` blocks an address, or everything at a domain; `DELETE` unblocks
 *   it. The sender is named in the body, never in the address of the request.
 * - `GET …/auto-reply` answers the automatic reply; `PUT` saves it.
 * - `GET …/image-senders` answers the addresses whose remote images are shown (ADR-0021);
 *   `POST` puts one on the list and `DELETE` takes it off, named in the body, one whole address.
 * - `GET …/trusted-senders` answers the addresses whose proven mail is trusted (ADR-0035);
 *   `POST` and `DELETE` change them in the same way. An address is never trusted and blocked:
 *   the second of the two is refused with 409.
 * - `POST …/emails/:emailId/phishing` reports a message as phishing (ADR-0034); `DELETE` takes
 *   the mark off. They are here, beside blocking, because a report offers the block.
 *
 * Seeing them needs `mailbox.read`. Changing them needs `mailbox.manage`: in a shared mailbox
 * a rule decides where everyone's mail goes. The automatic reply makes the mailbox send, so
 * saving it also needs fresh proof (`packages/auth/route-table.ts`). Every change is on the
 * record with who, which mailbox and how many, never with a word of a rule or an address.
 *
 * The guard has already checked the right and picked the mailbox, so what a request names
 * only ever reaches the database of the mailbox in the address. A body is held to the strict
 * schema of `shared/rules-schema.ts`: nothing is stored that the one function which runs the
 * rules does not know. No tool of the assistant or of MCP calls any of this.
 */
import { Hono } from "hono";
import {
	IMAGE_SENDER_CODES,
	IMAGE_SENDER_LIMIT,
	type ImageSendersAnswer,
} from "../../shared/image-senders";
import { MAIL_CODES } from "../../shared/refusals";
import { type AutoReplyAnswer, RULE_CODES, RULE_LIMITS } from "../../shared/rules";
import {
	parseAutoReply,
	parseImageSender,
	parseRules,
	parseSender,
	parseTrustedSender,
} from "../../shared/rules-schema";
import {
	TRUSTED_SENDER_CODES,
	TRUSTED_SENDER_LIMIT,
	type TrustedSendersAnswer,
} from "../../shared/trusted-senders";
import type { MailContext } from "../context";
import { bodyWithin } from "../lib/body";
import { AUTO_REPLY_RIGHT, standingOf } from "../standing";

const M = "/api/v1/mailboxes/:mailboxId";

/** A body is read up to this size and no further. */
const MAX_BODY_BYTES = 256 * 1024;

const INVALID = { error: "Invalid request.", code: RULE_CODES.invalid } as const;
const NO_SENDER = {
	error: "Give an address, or a domain such as example.com.",
	code: RULE_CODES.invalid,
} as const;
/** An address is never on both lists (ADR-0035, decision 4), whichever it is to be put on. */
const TRUSTED = {
	error: "This address is a trusted sender. Take it off that list before blocking it.",
	code: TRUSTED_SENDER_CODES.both,
} as const;
const BLOCKED = {
	error: "This address is blocked. Unblock it before trusting it.",
	code: TRUSTED_SENDER_CODES.both,
} as const;
const NO_ADDRESS = { error: "Give one whole address.", code: RULE_CODES.invalid } as const;

/**
 * The JSON of a request's body, or `null` when it is too large or is not JSON. Reading stops
 * at the limit: a larger body is never read to its end.
 */
async function bodyOf(request: Request): Promise<unknown> {
	try {
		const text = await bodyWithin(request, MAX_BODY_BYTES);
		return text === null ? null : (JSON.parse(text) as unknown);
	} catch {
		return null;
	}
}

export const rules = new Hono<MailContext>();

rules.get(`${M}/rules`, async (c) => c.json(await c.var.mailboxStub.getRules()));

rules.put(`${M}/rules`, async (c) => {
	const parsed = parseRules(await bodyOf(c.req.raw));
	if ("refused" in parsed) {
		return parsed.refused === "too_many"
			? c.json(
					{
						error: `A mailbox has at most ${RULE_LIMITS.rules} filters.`,
						code: RULE_CODES.tooMany,
					},
					409,
				)
			: c.json(INVALID, 400);
	}
	const stub = c.var.mailboxStub;
	const saved = await stub.setRules(parsed.rules, c.var.user.id);
	if (saved === "limit") return c.json(INVALID, 400);
	// Who, which mailbox and how many. Never a condition: it may hold a correspondent's address.
	await writeAudit(c.env.DB, {
		actorUserId: c.var.user.id,
		action: "mailbox.rules_changed",
		target: c.var.mailbox.address,
		detail: JSON.stringify(saved),
	});
	return c.json(await stub.getRules());
});

rules.post(`${M}/blocked-senders`, async (c) => {
	const sender = parseSender(await bodyOf(c.req.raw));
	if (sender === null) return c.json(NO_SENDER, 400);
	const made = await c.var.mailboxStub.blockSender(sender, c.var.user.id);
	if (made === "limit") {
		return c.json(
			{
				error: `A mailbox blocks at most ${RULE_LIMITS.blocked} senders.`,
				code: RULE_CODES.blockedLimit,
			},
			409,
		);
	}
	if (made === "trusted") return c.json(TRUSTED, 409);
	if (made.made) {
		await writeAudit(c.env.DB, {
			actorUserId: c.var.user.id,
			action: "mailbox.sender_blocked",
			target: c.var.mailbox.address,
			detail: JSON.stringify({ kind: sender.startsWith("@") ? "domain" : "address" }),
		});
	}
	return c.json(made.blocked, made.made ? 201 : 200);
});

rules.delete(`${M}/blocked-senders`, async (c) => {
	const sender = parseSender(await bodyOf(c.req.raw));
	if (sender === null) return c.json(NO_SENDER, 400);
	if (!(await c.var.mailboxStub.unblockSender(sender))) {
		return c.json({ error: "This sender is not blocked.", code: RULE_CODES.notBlocked }, 404);
	}
	await writeAudit(c.env.DB, {
		actorUserId: c.var.user.id,
		action: "mailbox.sender_unblocked",
		target: c.var.mailbox.address,
		detail: JSON.stringify({ kind: sender.startsWith("@") ? "domain" : "address" }),
	});
	return c.body(null, 204);
});

rules.get(`${M}/auto-reply`, async (c) => {
	const held = await c.var.mailboxStub.getAutoReply();
	// A reply leaves on the standing of the person who saved it. When that person may no longer
	// send here nothing is answered, and the answer says so instead of showing a reply that is
	// on and does nothing.
	// A save that was marked as stopped stays stopped until it is saved again.
	const stopped =
		held.reply.isEnabled && held.by !== null && held.at !== null
			? held.stopped ||
				(await standingOf(c.env.DB, c.var.mailbox.address, held.by, held.at, AUTO_REPLY_RIGHT)) !==
					"ok"
			: false;
	const answer: AutoReplyAnswer = { ...held.reply, stopped, knowsAnyone: held.knowsAnyone };
	return c.json(answer);
});

rules.put(`${M}/auto-reply`, async (c) => {
	const body = await bodyOf(c.req.raw);
	const parsed = parseAutoReply(body);
	if ("refused" in parsed) {
		return parsed.refused === "empty"
			? c.json(
					{
						error: "An automatic reply that is on needs a message.",
						code: RULE_CODES.noBody,
					},
					400,
				)
			: c.json(INVALID, 400);
	}
	// A save that leaves the choice of ADR-0023 out keeps it as it is: a client written before it
	// must not quietly widen who the mailbox answers.
	const given = body !== null && typeof body === "object" && "knownSendersOnly" in body;
	const reply = given
		? parsed.reply
		: {
				...parsed.reply,
				knownSendersOnly: (await c.var.mailboxStub.getAutoReply()).reply.knownSendersOnly,
			};
	const { was, knowsAnyone } = await c.var.mailboxStub.setAutoReply(reply, c.var.user.id);
	// Whether it is on, whom it answers and between which dates. Never its words.
	await writeAudit(c.env.DB, {
		actorUserId: c.var.user.id,
		action: "mailbox.auto_reply_changed",
		target: c.var.mailbox.address,
		detail: JSON.stringify({
			was,
			enabled: reply.isEnabled,
			knownOnly: reply.knownSendersOnly,
			from: reply.fromDate,
			until: reply.toDate,
		}),
	});
	const answer: AutoReplyAnswer = { ...reply, stopped: false, knowsAnyone };
	return c.json(answer);
});

// ── Remote images shown for a sender (ADR-0021, decisions 7 to 11) ──
// The list is the mailbox's, so in a shared mailbox it changes what every member's browser
// contacts: changing it is `mailbox.manage`. The record names the mailbox and never the address
// (the audit table holds "never an address of a correspondent").

rules.get(`${M}/image-senders`, async (c) => {
	const answer: ImageSendersAnswer = { senders: await c.var.mailboxStub.getImageSenders() };
	return c.json(answer);
});

rules.post(`${M}/image-senders`, async (c) => {
	const sender = parseImageSender(await bodyOf(c.req.raw));
	if (sender === null) return c.json(NO_ADDRESS, 400);
	const made = await c.var.mailboxStub.addImageSender(sender, c.var.user.id);
	if (made === "limit") {
		return c.json(
			{
				error: `A mailbox shows images always for at most ${IMAGE_SENDER_LIMIT} senders.`,
				code: IMAGE_SENDER_CODES.limit,
			},
			409,
		);
	}
	if (made.made) {
		await writeAudit(c.env.DB, {
			actorUserId: c.var.user.id,
			action: "mailbox.image_sender_added",
			target: c.var.mailbox.address,
		});
	}
	return c.json(made.added, made.made ? 201 : 200);
});

rules.delete(`${M}/image-senders`, async (c) => {
	const sender = parseImageSender(await bodyOf(c.req.raw));
	if (sender === null) return c.json(NO_ADDRESS, 400);
	if (!(await c.var.mailboxStub.removeImageSender(sender))) {
		return c.json(
			{
				error: "Images from this sender are not always shown.",
				code: IMAGE_SENDER_CODES.notListed,
			},
			404,
		);
	}
	await writeAudit(c.env.DB, {
		actorUserId: c.var.user.id,
		action: "mailbox.image_sender_removed",
		target: c.var.mailbox.address,
	});
	return c.body(null, 204);
});

// ── Trusted senders (ADR-0035, decisions 1, 4, 7, 9 and 10) ──
// Being on the list proves nothing: when mail arrives, only a message whose sender's domain the
// platform proved is trusted (`trustedFor`). The record names the mailbox, never the address.

rules.get(`${M}/trusted-senders`, async (c) => {
	const answer: TrustedSendersAnswer = { senders: await c.var.mailboxStub.getTrustedSenders() };
	return c.json(answer);
});

rules.post(`${M}/trusted-senders`, async (c) => {
	const sender = parseTrustedSender(await bodyOf(c.req.raw));
	if (sender === null) return c.json(NO_ADDRESS, 400);
	const made = await c.var.mailboxStub.addTrustedSender(sender, c.var.user.id);
	if (made === "blocked") return c.json(BLOCKED, 409);
	if (made === "limit") {
		return c.json(
			{
				error: `A mailbox trusts at most ${TRUSTED_SENDER_LIMIT} senders.`,
				code: TRUSTED_SENDER_CODES.limit,
			},
			409,
		);
	}
	if (made.made) {
		await writeAudit(c.env.DB, {
			actorUserId: c.var.user.id,
			action: "mailbox.trusted_sender_added",
			target: c.var.mailbox.address,
		});
	}
	return c.json(made.added, made.made ? 201 : 200);
});

rules.delete(`${M}/trusted-senders`, async (c) => {
	const sender = parseTrustedSender(await bodyOf(c.req.raw));
	if (sender === null) return c.json(NO_ADDRESS, 400);
	if (!(await c.var.mailboxStub.removeTrustedSender(sender))) {
		return c.json(
			{ error: "This sender is not trusted.", code: TRUSTED_SENDER_CODES.notListed },
			404,
		);
	}
	await writeAudit(c.env.DB, {
		actorUserId: c.var.user.id,
		action: "mailbox.trusted_sender_removed",
		target: c.var.mailbox.address,
	});
	return c.body(null, 204);
});

// ── Reporting phishing (ADR-0034, decisions 2, 7, 10 and 11) ──
// `POST …/emails/:emailId/phishing` marks a received message for everyone in the mailbox and
// moves it to Spam: `mailbox.write`, as moving to Spam is. `DELETE` takes the mark off and moves
// nothing: `mailbox.manage`, so a sender who was fooled cannot clear it for the others. Neither
// takes a body, blocks anyone or sends anything: the offer to block is the app's, and calls the
// route above. The record names the mailbox and the person, never an address, a subject or the
// message's id. No tool of the assistant or of MCP reaches either (`agent/tools.ts`).

const NOT_FOUND = { error: "Email not found", code: "NOT_FOUND" } as const;
const NOT_RECEIVED = {
	error: "Only a message that arrived can be reported.",
	code: MAIL_CODES.notATarget,
} as const;

rules.post(`${M}/emails/:emailId/phishing`, async (c) => {
	const done = await c.var.mailboxStub.reportPhishing(c.req.param("emailId"), c.var.user.id);
	if (done === "not_found") return c.json(NOT_FOUND, 404);
	if (done === "not_received") return c.json(NOT_RECEIVED, 409);
	if (done.marked) {
		await writeAudit(c.env.DB, {
			actorUserId: c.var.user.id,
			action: "mailbox.phishing_reported",
			target: c.var.mailbox.address,
		});
	}
	return c.json({ status: "reported", marked: done.marked, moved: done.moved });
});

rules.delete(`${M}/emails/:emailId/phishing`, async (c) => {
	const done = await c.var.mailboxStub.clearPhishing(c.req.param("emailId"));
	if (done === "not_found") return c.json(NOT_FOUND, 404);
	if (done) {
		await writeAudit(c.env.DB, {
			actorUserId: c.var.user.id,
			action: "mailbox.phishing_cleared",
			target: c.var.mailbox.address,
		});
	}
	return c.body(null, 204);
});
