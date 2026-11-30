// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

/**
 * Storing a message the mailbox's own people or its assistant wrote (`createEmail`), moved out of
 * index.ts when ADR-0027 was built, so that the mailbox object's file stays under its size.
 */
import { eq, or } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/durable-sqlite";
import { Folders } from "../../shared/folders";
import * as schema from "../db/schema";
import { indexWritten } from "./search-index";
import type { AttachmentData, EmailData } from "./shapes";

type Db = ReturnType<typeof drizzle>;

export function createEmail(
	storage: DurableObjectStorage,
	db: Db,
	folder: string,
	email: EmailData,
	attachments: AttachmentData[],
): void {
	// Resolve folder name or ID to the actual folder ID.
	const folderRow = db
		.select({ id: schema.folders.id })
		.from(schema.folders)
		.where(or(eq(schema.folders.id, folder), eq(schema.folders.name, folder)))
		.limit(1)
		.get();

	if (!folderRow) throw new Error(`createEmail: folder "${folder}" not found.`);

	const folderId = folderRow.id;
	// Sent holds only mail that left, Scheduled only mail on its way, and Snoozed only mail
	// with a time to come back: none is filled by storing a message (ADR-0016, ADR-0010).
	if (folderId === Folders.SENT || folderId === Folders.SCHEDULED || folderId === Folders.SNOOZED) {
		throw new Error(`createEmail: nothing is stored into "${folderId}".`);
	}

	// The row, its files and its words in one transaction (ADR-0031, decision 5).
	storage.transactionSync(() => {
		insertEmail(db, folderId, email, attachments);
		indexWritten(storage.sql, email.id);
	});
}

function insertEmail(db: Db, folderId: string, email: EmailData, attachments: AttachmentData[]) {
	db.insert(schema.emails)
		.values({
			id: email.id,
			folder_id: folderId,
			subject: email.subject,
			sender: email.sender,
			recipient: email.recipient,
			cc: email.cc ?? null,
			bcc: email.bcc ?? null,
			recipient_names: email.recipient_names ?? null,
			date: email.date,
			// A draft is never unread (#123): the mailbox's own people wrote it.
			read: email.read || folderId === Folders.DRAFT ? 1 : 0,
			starred: email.starred ? 1 : 0,
			body: email.body,
			in_reply_to: email.in_reply_to ?? null,
			email_references: email.email_references ?? null,
			thread_id: email.thread_id ?? null,
			message_id: email.message_id ?? null,
			raw_headers: email.raw_headers ?? null,
		})
		.run();

	if (attachments.length > 0) {
		db.insert(schema.attachments).values(attachments).run();
	}
}
