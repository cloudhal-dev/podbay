// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

/**
 * Shared types and Zod schemas for email data.
 *
 * Types (from email-types.ts): used by the agent, MCP server, and route
 * handlers to avoid `as any` casting.
 *
 * Zod schemas: used across route handlers to eliminate duplication.
 */
import { z } from "zod";
import { RECIPIENT_NAME_LIMITS } from "../../shared/recipient-names";
import { UNDO_SECONDS } from "../../shared/sending";
import { MAX_MESSAGE_BYTES, MAX_RECIPIENTS, messageBytes } from "../../shared/sending-limits";

// ── TypeScript Interfaces ──────────────────────────────────────────

export interface EmailMetadata {
	id: string;
	subject: string;
	sender: string;
	recipient: string;
	cc?: string | null;
	bcc?: string | null;
	/** The names a person gave its recipients, as JSON (ADR-0024). */
	recipient_names?: string | null;
	date: string;
	read: boolean;
	starred: boolean;
	in_reply_to?: string | null;
	email_references?: string | null;
	thread_id?: string | null;
	folder_id?: string | null;
	snippet?: string | null;
}

export interface EmailFull extends EmailMetadata {
	body?: string | null;
	message_id?: string | null;
	raw_headers?: string | null;
	attachments?: AttachmentInfo[];
}

export interface AttachmentInfo {
	id: string;
	filename: string;
	mimetype: string;
	size: number;
	content_id?: string | null;
	disposition?: string | null;
}

// ── Zod Schemas ────────────────────────────────────────────────────

const RecipientFieldSchema = z.union([z.string().email(), z.array(z.string().email()).min(1)]);

/**
 * The names of a message's recipients as a request gives them (ADR-0024): keys and names are
 * held to a length here, so a very long one is refused before a character of it is read.
 */
export const RecipientNamesSchema = z.record(
	z.string().max(RECIPIENT_NAME_LIMITS.key),
	z.string().max(RECIPIENT_NAME_LIMITS.given),
);

export const ErrorResponseSchema = z.object({
	error: z.string(),
});

export const SendEmailRequestSchema = z
	.object({
		to: RecipientFieldSchema,
		cc: RecipientFieldSchema.optional(),
		bcc: RecipientFieldSchema.optional(),
		from: z.union([z.string().email(), z.object({ email: z.string().email(), name: z.string() })]),
		subject: z.string(),
		html: z.string().optional(),
		text: z.string().optional(),
		/**
		 * The draft this message is sent from (ADR-0011). Its stored files are the message's
		 * files, and its row becomes the sent message. A message without files needs none.
		 */
		draft_id: z.string().max(128).optional(),
		/**
		 * When the message leaves (ADR-0016, decision 12): an instant in UTC, written with `Z`.
		 * Without it the message is an ordinary send and waits for the undo window.
		 */
		send_at: z.string().max(40).datetime().optional(),
		/** The undo window the person chose: 5, 10 or 30 seconds; 10 when nothing is said. */
		undo_seconds: z
			.union([z.literal(UNDO_SECONDS[0]), z.literal(UNDO_SECONDS[1]), z.literal(UNDO_SECONDS[2])])
			.optional(),
		in_reply_to: z.string().optional(),
		references: z.array(z.string()).optional(),
		thread_id: z.string().optional(),
		/**
		 * The names a person gave recipients (ADR-0024, decision 4): an address of To, Cc or Bcc,
		 * in lower case, to its name. It never decides where the message goes; `sendRequest`
		 * holds it to the recipients and each name to the rules of `recipientName`.
		 */
		recipient_names: RecipientNamesSchema.optional(),
	})
	.refine((data) => data.html || data.text, {
		message: "Either 'html' or 'text' must be provided",
	})
	.refine(
		(data) => {
			const count = (field: string | string[] | undefined) =>
				field === undefined ? 0 : Array.isArray(field) ? field.length : 1;
			return count(data.to) + count(data.cc) + count(data.bcc) <= MAX_RECIPIENTS;
		},
		{ message: `A message goes to at most ${MAX_RECIPIENTS} recipients` },
	)
	// The whole message, so that nothing is stored as sent that the sending service will refuse.
	.refine((data) => messageBytes(data) <= MAX_MESSAGE_BYTES, {
		message: "The message is too large to send",
	});

/** A send is answered when the mailbox took the message; it has not left yet (ADR-0016). */
export const SendEmailResponseSchema = z.object({
	id: z.string(),
	status: z.literal("waiting"),
	send_at: z.string(),
});

/** `POST …/emails/:id/reschedule`: a new time, or none for "now". */
export const RescheduleRequestSchema = z.strictObject({
	send_at: z.string().max(40).datetime().optional(),
});

/** `POST …/emails/:emailId/snooze`: the time the conversation comes back (ADR-0010). */
export const SnoozeRequestSchema = z.strictObject({
	until: z.string().max(40).datetime(),
});

/** Characters in each text of a search: more than anyone types, and an end to it. */
const SEARCH_TEXT = 10_000;
const searchText = z.string().max(SEARCH_TEXT).optional();

/**
 * What a search asks for, in its body (ADR-0049, decision 4): the fields the route always took,
 * each with its own type. `order` is held to its closed set by the route, which says so.
 */
export const SearchSchema = z.strictObject({
	query: searchText,
	folder: searchText,
	from: searchText,
	to: searchText,
	subject: searchText,
	date_start: searchText,
	date_end: searchText,
	is_read: z.boolean().optional(),
	is_starred: z.boolean().optional(),
	has_attachment: z.boolean().optional(),
	is_muted: z.boolean().optional(),
	label: searchText,
	page: z.number().int().optional(),
	limit: z.number().int().optional(),
	order: z.string().max(20).optional(),
});
