// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Deleting one message's rows for good (rule S13), the mailbox object's `deleteEmail`.
 *
 * It writes nothing but `DELETE` (ADR-0040, decision 2): at its limit a mailbox's database
 * refuses every `INSERT` and `UPDATE` and goes on deleting (docs/cloudflare/ledger.json,
 * `runtime.durable_objects.sqlite_full.deletes`), and a write that failed as full inside the
 * transaction could take the delete with it (`runtime.durable_objects.sqlite_full.transaction`).
 * So nothing here sets the alarm or moves a counter; the open app is told by a second call
 * (`mailChanged`) once this one has answered. What it reads first, it only reads.
 * `test/unit/deleting-for-good.test.ts` runs it on a recording database and holds that.
 */
import { forgetChangesOf } from "./deeds";
import { forgetLabelsOf } from "./labels";
import { messageKeys } from "./originals";
import { inScheduled } from "./submissions";

interface Storage {
	sql: SqlStorage;
	transactionSync: <T>(closure: () => T) => T;
}

/**
 * Deletes a message's rows and names the objects it had at that moment. `scheduled` for a
 * message that waits to leave, which is not deleted; `null` when there is no such message.
 */
export function deleteMessageRows(storage: Storage, id: string): string[] | null | "scheduled" {
	const { sql } = storage;
	return storage.transactionSync(() => {
		if (inScheduled(sql, id)) return "scheduled" as const;
		const keys = messageKeys(storage, id);
		if (keys === null) return null;
		forgetLabelsOf(sql, id);
		forgetChangesOf(sql, [id]);
		sql.exec(`DELETE FROM attachments WHERE email_id = ?1`, id);
		sql.exec(`DELETE FROM emails WHERE id = ?1`, id);
		return keys;
	});
}
