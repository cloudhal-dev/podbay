// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The message of the inbound queue (ADR-0030, decision 2): a pointer to an arrival and nothing
 * else. A queue message can be read in the account's dashboard, so it names the mailbox by its
 * id in the index, never by its address, and carries no subject, size, key or byte of mail.
 *
 * Anyone who can send to the queue (the dashboard, the API) can write a message, so the consumer
 * reads every message through the strict schema here and acknowledges one that is not a pointer
 * without doing anything else (decision 8). A pointer can only name an arrival that is already
 * in the mailbox, under an id nobody outside it knows.
 */
import { z } from "zod";
import { MAILBOX_ID } from "./storage-keys";

/** An arrival's id: a random UUID, as `crypto.randomUUID()` makes it. */
const ARRIVAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const ArrivalPointerSchema = z.strictObject({
	v: z.literal(1),
	kind: z.literal("arrival"),
	mailbox: z.string().regex(MAILBOX_ID),
	arrival: z.string().regex(ARRIVAL_ID),
});
export type ArrivalPointer = z.infer<typeof ArrivalPointerSchema>;

/** A queue message's body as a pointer, or `null` when it is not exactly one. */
export function parseArrivalPointer(body: unknown): ArrivalPointer | null {
	const parsed = ArrivalPointerSchema.safeParse(body);
	return parsed.success ? parsed.data : null;
}

/** The pointer to one arrival of one mailbox. */
export function arrivalPointer(mailboxId: string, arrivalId: string): ArrivalPointer {
	return { v: 1, kind: "arrival", mailbox: mailboxId, arrival: arrivalId };
}
