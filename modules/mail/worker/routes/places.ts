// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Deleting for good from Trash and Spam (ADR-0009; issue #35). Only those two places can be
 * emptied, so a mistaken id can never empty the inbox, and nothing outside the place in the
 * address is ever taken, whatever the request names. The guard has already checked the right
 * (`mailbox.write`) and picked the mailbox. The scopes are in `../../shared/emptying`:
 *
 * - everything there, one batch for each call, while `more`;
 * - the ticked lines, all of them in one request;
 * - what a search finds there: counted first, then deleted with the count the person was shown.
 *
 * No tool of the assistant or MCP calls this (ADR-0009, decision 5).
 */
import { log } from "@podbay/platform/log";
import { Hono } from "hono";
import { EmptyRequestSchema } from "../../shared/emptying";
import type { MailContext } from "../context";
import { EMPTIABLE, type EmptyScope } from "../durableObject/emptying";
import { deleteObjects, tellDeleted } from "../lib/messages";

const M = "/api/v1/mailboxes/:mailboxId";

const INVALID = { error: "Invalid request", code: "INVALID" } as const;

/**
 * The batches one request for ticked lines may delete. A page of lines is one request; a line
 * of very many messages leaves `more`, and the app asks again with the same lines. Each batch
 * is two calls to the mailbox and one to the bucket, well under what one request may make
 * (`limit.workers.subrequests` in docs/cloudflare/ledger.json).
 */
export const LINE_BATCHES = 4;

export const places = new Hono<MailContext>();

places.post(`${M}/folders/:folderId/empty`, async (c) => {
	const place = c.req.param("folderId");
	if (!EMPTIABLE.includes(place)) {
		return c.json({ error: "Only Trash and Spam can be emptied.", code: "NOT_EMPTIABLE" }, 400);
	}
	// Everything in the place is asked for in words, `{}`: a request without a body deletes nothing.
	const body = EmptyRequestSchema.safeParse(await c.req.json().catch(() => null));
	if (!body.success) return c.json(INVALID, 400);
	const { ids, unit, filter, expect } = body.data;
	if (ids !== undefined && filter !== undefined) return c.json(INVALID, 400);
	// A unit is for lines, and the count a person was shown for a search.
	if (unit !== undefined && ids === undefined) return c.json(INVALID, 400);
	if (expect !== undefined && filter === undefined) return c.json(INVALID, 400);
	// A search is held to the place of the address: one that names another place is refused.
	if (filter?.folder !== undefined && filter.folder.toLowerCase() !== place) {
		return c.json(INVALID, 400);
	}

	// What was there when it was asked: a later call names the same moment, and a moment that
	// has not come yet is not taken.
	const now = new Date().toISOString();
	const asked = body.data.before;
	const before = asked !== undefined && asked < now ? asked : now;
	const stub = c.var.mailboxStub;

	if (filter !== undefined && asked === undefined) {
		// No single request deletes what a search finds (as ADR-0014, decision 9, for a deed):
		// this one counts, and the app asks with that count.
		return c.json({ ...(await stub.countToEmpty(place, before, filter)), before });
	}
	if (filter !== undefined && expect === undefined) return c.json(INVALID, 400);
	const scope: EmptyScope =
		ids !== undefined ? { ids, unit } : filter !== undefined ? { filter } : {};

	// Objects before rows (ADR-0015, decision 22): the mailbox names a batch and what it has in
	// the bucket, the objects go, and only then the rows of exactly that batch.
	let deleted = 0;
	let more = false;
	let lines: number | undefined;
	for (let batches = 0; batches < (ids !== undefined ? LINE_BATCHES : 1); batches++) {
		const batch = await stub.batchToEmpty(place, before, scope, expect);
		if (batch === "grew") {
			return c.json(
				{
					error: "This search finds more now than when it was asked. Ask again.",
					code: "SCOPE_GREW",
				},
				409,
			);
		}
		lines ??= batch.lines;
		await deleteObjects(c.env.BUCKET, batch.keys);
		const emptied = await stub.emptyBatch(place, before, batch.ids, scope);
		// The files' keys as their rows had them when they went, in case one was being moved.
		await deleteObjects(c.env.BUCKET, emptied.keys);
		deleted += emptied.deleted;
		more = emptied.more;
		if (!more) break;
	}
	// The batches wrote nothing but `DELETE`; the open app is told by one call after them
	// (ADR-0040, decision 3), whose failure costs the signal and never the delete.
	if (deleted > 0) await tellDeleted(stub);
	log.info("empty.batch", { scope: ids ? "lines" : filter ? "search" : "place", deleted, more });
	return c.json({
		deleted,
		more,
		before,
		...(lines === undefined ? {} : { conversations: lines }),
	});
});
