// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Deleting for good from Trash and Spam (ADR-0009, rule S13; issue #35). The request of
 * `POST …/folders/:folderId/empty` is checked by the schema here, which the Worker parses with
 * and the app takes its types from (rule D2). It names one of three scopes, all inside the place
 * of the address, which is Trash or Spam and nothing else:
 *
 * - nothing: everything the place held when emptying was asked for (ADR-0009);
 * - `ids`: the ticked lines, one request for all of them. A line is a conversation in a place
 *   (ADR-0014, decision 4): every message of the conversation that is in this place, or with
 *   `unit: "message"` the named message alone. What is elsewhere is never taken;
 * - `filter`: what a search finds in this place. Without `before` it only counts (as a filter
 *   deed does, ADR-0014, decision 9); deleting is a second request with that `before` and the
 *   number the person was shown, and is refused when the search finds more than that now.
 *
 * The app imports types only from this module, so the schema library stays out of its bundle.
 */
import { z } from "zod";
import { BULK_LIMITS, BULK_UNITS, BulkFilterSchema } from "./bulk.ts";

export const EmptyRequestSchema = z.object({
	/** What an earlier answer gave: the moment it was asked for. Nothing stored after it goes. */
	before: z.string().datetime().optional(),
	/** The ticked lines, each by the id of a message of it: at most a page. */
	ids: z.array(z.string().min(1).max(BULK_LIMITS.idLength)).min(1).max(BULK_LIMITS.ids).optional(),
	/** What a line is: a conversation unless this says a message. */
	unit: z.enum(BULK_UNITS).optional(),
	/** The search route's fields. Its place, if it names one, is the place of the address. */
	filter: BulkFilterSchema.optional(),
	/** How many messages the person was shown, less what was deleted since. */
	expect: z.number().int().min(0).optional(),
});
export type EmptyRequest = z.infer<typeof EmptyRequestSchema>;

/** The answer to a request that deleted: how many messages went, and whether more is left. */
export interface EmptyAnswer {
	deleted: number;
	more: boolean;
	/** The moment it was asked for; a later call names the same one. */
	before: string;
	/** With `ids`: how many of the ticked lines were in this place. */
	conversations?: number;
}

/** The answer to a request with a filter and without `before`: what it finds. Nothing went. */
export interface EmptyCountAnswer {
	conversations: number;
	messages: number;
	before: string;
}
