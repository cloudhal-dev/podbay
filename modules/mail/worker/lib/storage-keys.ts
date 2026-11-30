// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The keys of a mailbox's objects in the bucket (ADR-0015, decision 2; ADR-0029, decisions 10
 * to 13). Every new key is made here and nowhere else:
 *
 *   {mailbox id}/raw/{32 hex}    an original
 *   {mailbox id}/file/{32 hex}   a file of a message
 *   {mailbox id}/export/{32 hex} an export of the whole mailbox (ADR-0032, decision 8)
 *
 * The 32 characters are 16 random bytes, and the prefix is the mailbox's id in the index
 * (`mbx_` and a random UUID), so a key says nothing of an address, a sender, a message or a
 * file's name, and one listing by the prefix shows whatever of a mailbox is left in the bucket.
 * A key is written whole into its row when the row is written and read from the row ever after;
 * nothing builds the key of an existing object from parts, except `legacyFileKey`, which gives
 * the shape a file had before, for a row stored then, until the mailbox's alarm has moved it.
 */

/** A mailbox's id in the index: `mbx_` and a lower-case UUID (`packages/auth/store.ts`). */
export const MAILBOX_ID = /^mbx_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ID = "mbx_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** The key of an original made since ADR-0029. */
export const RAW_KEY = new RegExp(`^${ID}/raw/[0-9a-f]{32}$`);
/** The key of an original made before: `raw/` and the same 32 characters (ADR-0015). */
export const OLD_RAW_KEY = /^raw\/[0-9a-f]{32}$/;
/** The key of a file made since ADR-0029. */
export const FILE_KEY = new RegExp(`^${ID}/file/[0-9a-f]{32}$`);
/** The key of an export (ADR-0032). */
export const EXPORT_KEY = new RegExp(`^${ID}/export/[0-9a-f]{32}$`);

function random(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** What every key of a mailbox begins with. Only a mailbox's own id is ever a prefix. */
export function mailboxPrefix(mailboxId: string): string {
	if (!MAILBOX_ID.test(mailboxId)) throw new Error("Not a mailbox id");
	return `${mailboxId}/`;
}

/** A key for a new original of this mailbox. */
export function newRawKey(mailboxId: string): string {
	return `${mailboxPrefix(mailboxId)}raw/${random()}`;
}

/** A key for a new file of this mailbox. */
export function newFileKey(mailboxId: string): string {
	return `${mailboxPrefix(mailboxId)}file/${random()}`;
}

/**
 * A key for a new export of this mailbox (ADR-0032, decision 8): under the mailbox's prefix, so
 * deleting the mailbox lists it with everything else, and random, so the key says nothing and
 * nothing a request names can become one. It is written into the export's row and read from there.
 */
export function newExportKey(mailboxId: string): string {
	return `${mailboxPrefix(mailboxId)}export/${random()}`;
}

/**
 * A message as a person's routes answer it: its files without their keys. A key stays inside
 * the Worker, as the key of an original does (ADR-0015, decision 4); the app reaches a file by
 * its id alone.
 */
export function withoutFileKeys<T>(message: T): T {
	if (typeof message !== "object" || message === null) return message;
	const files = (message as { attachments?: unknown }).attachments;
	if (!Array.isArray(files)) return message;
	return {
		...message,
		attachments: files.map((file) => {
			if (typeof file !== "object" || file === null) return file;
			const {
				storage_key: _key,
				storage_key_next: _next,
				...shown
			} = file as Record<string, unknown>;
			return shown;
		}),
	};
}

/**
 * The key a file stored before ADR-0029 is under: built from its row, as it was then. Only
 * `fileKey` calls it, for a row whose `storage_key` is empty.
 */
export function legacyFileKey(file: { id: string; email_id: string; filename: string }): string {
	return `attachments/${file.email_id}/${file.id}/${file.filename}`;
}
