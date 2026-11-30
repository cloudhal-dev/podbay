// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { errorFields, log } from "@podbay/platform/log";
import type { MailEnv as Env } from "../env";
import { mailboxPrefix } from "./storage-keys";

/** What the mailbox answers for a message that waits to leave: it is not deleted (ADR-0016). */
type Waits = "scheduled";

/** The mailbox calls that name a message's objects, delete its rows and tell the open app. */
interface Deleter {
	messageKeys(id: string): Promise<string[] | null | Waits>;
	deleteEmail(id: string): Promise<string[] | null | Waits>;
	mailChanged(): Promise<unknown>;
}

/**
 * The second call after a delete for good (ADR-0040, decision 3): the delete wrote nothing but
 * `DELETE`, and only now is the open app told. When this fails the delete stands and is answered
 * as done; the failure is logged by the mailbox's object id, and the other open apps find the
 * change by their slow looking (ADR-0013).
 */
export async function tellDeleted(stub: { mailChanged(): Promise<unknown> }): Promise<void> {
	try {
		await stub.mailChanged();
	} catch (error) {
		const id = (stub as { id?: { toString(): string } }).id;
		log.error("mail.signal_failed", {
			...(id === undefined ? {} : { mailbox: id.toString() }),
			...errorFields(error),
		});
	}
}

/** One call to the bucket deletes at most this many objects (docs/cloudflare/ledger.json). */
export const DELETE_AT_ONCE = 1000;

/** Deletes objects from the bucket, a thousand at a time. */
export async function deleteObjects(bucket: Env["BUCKET"], keys: readonly string[]): Promise<void> {
	for (let from = 0; from < keys.length; from += DELETE_AT_ONCE) {
		await bucket.delete(keys.slice(from, from + DELETE_AT_ONCE));
	}
}

/**
 * After a mailbox's objects were deleted by its rows: whatever is still listed under its prefix
 * is deleted too, and counted in the log, never named (ADR-0029, decision 13). A listing by
 * prefix gives only keys that begin with it (docs/cloudflare/ledger.json,
 * `runtime.r2.list.prefix`). Answers how many were found.
 */
export async function deleteUnder(bucket: Env["BUCKET"], mailboxId: string): Promise<number> {
	const prefix = mailboxPrefix(mailboxId);
	let found = 0;
	let cursor: string | undefined;
	do {
		const listed = await bucket.list({ prefix, cursor, limit: DELETE_AT_ONCE });
		const keys = listed.objects.map((object) => object.key);
		found += keys.length;
		if (keys.length > 0) await bucket.delete(keys);
		cursor = listed.truncated ? listed.cursor : undefined;
	} while (cursor !== undefined);
	if (found > 0) log.warn("mailbox.objects_left", { count: found });
	return found;
}

/**
 * The check after a mailbox is deleted (ADR-0032, decision 15): how many objects a listing by
 * its prefix still finds. One page is enough to say whether anything is left.
 */
export async function listedUnder(bucket: Env["BUCKET"], mailboxId: string): Promise<number> {
	const listed = await bucket.list({ prefix: mailboxPrefix(mailboxId), limit: DELETE_AT_ONCE });
	return listed.objects.length;
}

/**
 * Deletes a message for good: the objects that hold its files, stored or not, and its
 * original, and then its rows (rule S13; ADR-0011, decision 9; ADR-0015, decision 22). Every
 * path that deletes one message goes through here, so none can leave an object behind.
 * Objects go before rows: a failure in between leaves rows that can be deleted again, never
 * an object that no row names; the keys the rows had when they went are deleted once more.
 * False when there is no such message, and `scheduled` for one that waits to leave: nothing of
 * it is deleted, it is taken back first.
 */
export async function deleteMessage(
	bucket: Env["BUCKET"],
	stub: Deleter,
	id: string,
): Promise<boolean | Waits> {
	const keys = await stub.messageKeys(id);
	if (keys === null) return false;
	if (keys === "scheduled") return keys;
	await deleteObjects(bucket, keys);
	// The rows say what the message had when they went: a file that was declared in between
	// is deleted now, so that it is not left without its row.
	const last = await stub.deleteEmail(id);
	if (last === null) return true;
	// Sent in the moment between: its rows stay, and it fails at leaving for want of its files.
	if (last === "scheduled") return last;
	// Every key the rows had when they went, again: a file being moved meanwhile may have been
	// written under one of them after it was deleted above (ADR-0029, `durableObject/moving.ts`).
	await deleteObjects(bucket, last);
	await tellDeleted(stub);
	return true;
}
