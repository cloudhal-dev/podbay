// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox's own figures (ADR-0019, decision 2), as `GET …/figures` answers them: counts of
 * what the mailbox holds, by UTC day for the last thirty days, and two counts of now. No word
 * of any message: no address, no subject, no name, no id. The answer has a fixed size.
 *
 * How full a mailbox is joins this answer when its own record decides how it is read
 * (ADR-0027, #119), and "bounced" when delivery events are kept (ADR-0037, #33).
 */
import type { Day } from "@podbay/contract/days";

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

export interface MailboxFigures {
	/** The last thirty UTC days, oldest first, every day present. */
	readonly days: readonly MailboxDay[];
	/** Messages that wait to leave, handed over or not. */
	readonly waiting: number;
	/** Drafts marked not sent: messages that could not leave and are drafts again. */
	readonly notSent: number;
}
