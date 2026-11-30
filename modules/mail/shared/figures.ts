// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox's own figures (ADR-0019, decision 2), as `GET …/figures` answers them: counts of
 * what the mailbox holds, by UTC day for the last thirty days, and two counts of now. No word
 * of any message: no address, no subject, no name, no id. The answer has a fixed size.
 *
 * How full the mailbox is joins them as ADR-0027 reads it (decision 10, #119): the same object
 * `GET …/storage` answers. "Bounced" joins them when delivery events are kept (ADR-0037, #33).
 */
import type { Day } from "@podbay/contract/days";
import type { MailboxStorage } from "./storage.ts";

/** One day of a mailbox. */
export interface MailboxDay {
	readonly day: Day;
	/** Messages that arrived that day, in whatever place they are now. */
	readonly arrived: number;
	/** Messages that left that day, automatic replies included. */
	readonly sent: number;
	/** Of `sent`, the automatic replies the mailbox sent by itself (ADR-0008). */
	readonly automatic: number;
}

/** What the mailbox object counts of itself: the figures without how full it is. */
export interface MailboxCounts {
	/** The last thirty UTC days, oldest first, every day present. */
	readonly days: readonly MailboxDay[];
	/** Messages that wait to leave, handed over or not. */
	readonly waiting: number;
	/** Drafts marked not sent: messages that could not leave and are drafts again. */
	readonly notSent: number;
}

/** A mailbox's figures as the route answers them: its counts and how full it is. */
export interface MailboxFigures extends MailboxCounts {
	readonly storage: MailboxStorage;
}
