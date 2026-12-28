// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import type { Signature, SignatureFor, Submission } from "../../shared/index";

export interface MailboxSettings {
	fromName?: string;
	/** The mailbox's signatures (ADR-0022); the Worker gives them in this form only. */
	signatures?: readonly Signature[];
	/** The signature a new message and an answer start with, by id. */
	signatureFor?: SignatureFor;
	agentSystemPrompt?: string;
}

export interface Mailbox {
	id: string;
	email: string;
	/**
	 * Every address of the mailbox, its own first, then its aliases (ADR-0036): a message is
	 * written from one of them. Missing from an answer of an older Worker.
	 */
	addresses?: string[];
	name: string;
	settings?: MailboxSettings;
	/** Raised by every save of the settings; a save names the one it was made on (#32). */
	rev: number;
	/** The signed-in person's role in this mailbox. */
	role?: "owner" | "sender" | "reader";
}

export type MailboxRole = "owner" | "sender" | "reader";

export interface Member {
	userId: string;
	name: string;
	email: string;
	role: MailboxRole;
	addedAt: string;
	/** Who gave the membership: an address, or null when that account is gone. */
	addedBy: string | null;
}

/** One change to the members of a mailbox, as its owners read it afterwards. */
export interface MemberChange {
	at: string;
	/** A membership, or an address given to the mailbox or taken from it (ADR-0036). */
	change: "set" | "removed" | "address_added" | "address_removed";
	/** For an address: the address given or taken. */
	address?: string;
	/** For an address given: it was another mailbox's before. */
	wasAnothers?: boolean;
	by: string | null;
	person: string | null;
	role: MailboxRole | null;
	self: boolean;
	/** Made by someone who manages the instance and was not an owner of the mailbox. */
	asManager: boolean;
}

/**
 * What a mailbox's owner is told of member changes made by someone who was not one of its owners
 * (#13): the ones this owner has not marked seen, newest first.
 */
export interface ManagerChanges {
	changes: MemberChange[];
	/** How many are not seen yet, those in `changes` included. */
	total: number;
	/** The time of the newest change: what "seen" is marked up to. */
	upTo: string | null;
}

/** A mailbox as whoever manages the instance sees it: who owns it, never its mail. */
export interface RegistryMailbox {
	id: string;
	address: string;
	name: string;
	members: number;
	owners: string[];
	/** The signed-in person's own membership, or null. */
	role: MailboxRole | null;
}

/** A key for a program (an AI client). The token itself is shown once, when the key is made. */
export interface AccessKey {
	id: string;
	name: string;
	/** The last characters of the token, to tell keys apart. */
	hint: string;
	access: "read" | "write";
	mailboxes: string[];
	createdAt: string;
	expiresAt: string | null;
	lastUsedAt: string | null;
	state: "active" | "revoked" | "expired";
}

export interface CreatedAccessKey {
	id: string;
	token: string;
	endpoint: string;
}

export interface Email {
	id: string;
	thread_id?: string | null;
	folder_id?: string | null;
	/** The ids of the labels its conversation carries. */
	labels?: string[];
	/** Whether its conversation carries files, not counting pictures inside the text (#114). */
	has_files?: boolean;
	subject: string;
	sender: string;
	recipient: string;
	cc?: string;
	bcc?: string;
	/**
	 * The names a person gave the recipients of a draft or of mail sent from here, as JSON: an
	 * address in lower case to its name (ADR-0024). Mail that arrives has none.
	 */
	recipient_names?: string | null;
	/**
	 * The address a message that arrived came to: the mailbox's own or one of its aliases
	 * (ADR-0036, decision 5). Empty for mail the mailbox wrote and for mail from before.
	 */
	delivered_to?: string | null;
	date: string;
	read: boolean;
	starred: boolean;
	body?: string | null;
	in_reply_to?: string | null;
	email_references?: string | null;
	message_id?: string | null;
	raw_headers?: string | null;
	/** Whether the bytes it arrived as are kept (ADR-0015). Sent mail and drafts have none. */
	has_original?: boolean;
	/** The number of bytes of the original. */
	raw_size?: number | null;
	/** Set when Podbay could not read the message: it has its original and nothing else. */
	unparsed?: "parser" | "too_large" | "interrupted" | null;
	attachments?: Attachment[];
	/**
	 * What a message says about its way out (ADR-0016), when it was sent from here: it waits
	 * in Scheduled, has left, or came back to Drafts with the reason.
	 */
	submission?: Submission;
	/** Whether its conversation is muted (ADR-0010, decision 7). */
	muted?: boolean;
	/** In Snoozed, the time it comes back; `null` everywhere else. */
	snoozed_until?: string | null;
	/**
	 * The mailbox shows this message's remote images without being asked: its sender is on the
	 * mailbox's list and it is not in Spam (ADR-0021, decision 6). Absent when they stay out.
	 */
	remote_images?: "sender";
	/**
	 * The name the sender gave in From, cleaned when the message arrived and asked again when it
	 * is read (ADR-0033). A stranger's words: shown beside the address, never instead of it.
	 * `null` for mail sent from here, drafts, older mail and a name that is not taken.
	 */
	sender_name?: string | null;
	/** On a conversation's line: each participant's address, in lower case, to its sender's name. */
	sender_names?: Record<string, string>;
	/**
	 * The message was reported as phishing, and when (ADR-0034); on a line, a message of the
	 * conversation in that place was. Who reported it is never answered.
	 */
	phishing?: { at: string } | null;
	snippet?: string | null;
	// Thread aggregate fields (only present in threaded list view)
	thread_count?: number;
	thread_unread_count?: number;
	participants?: string;
	needs_reply?: boolean;
	has_draft?: boolean;
}

export interface Attachment {
	id: string;
	filename: string;
	mimetype: string;
	size: number;
	content_id?: string;
	disposition?: string;
}

/** A label of a mailbox (ADR-0007). A message is in one place and carries any number of labels. */
export interface Label {
	id: string;
	name: string;
	/** An index into the app's palette. */
	color: number;
	/** Messages that carry it, outside Spam and Trash. */
	total: number;
	unread: number;
}

export interface Folder {
	id: string;
	name: string;
	unreadCount: number;
	/** In Scheduled: how many messages wait to leave (ADR-0016). */
	waiting?: number;
	/** In Drafts: how many messages came back unsent, with the reason. */
	notSent?: number;
	/** In Drafts: how many drafts there are (#123). */
	drafts?: number;
}
