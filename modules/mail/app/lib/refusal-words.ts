// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Mail's own words for every refusal mail's routes answer with (#39): the codes of
 * `MAIL_REFUSALS` (`modules/mail/shared/refusals.ts`). A screen shows only these words, in the
 * person's language, never the English `error` of the answer. A code that is not mail's (one
 * every route may answer with, or one of the shell's routes) is said in the shell's words, which
 * the shell hands the app's requests itself (`@podbay/client/refusals`). `test/unit/refusal-words.test.ts`
 * holds that every code has words, in each language, in one of the two tables.
 */
import {
	ALIAS_LIMITS,
	IMAGE_SENDER_LIMIT,
	LABEL_LIMITS,
	type MailRefusal,
	RECIPIENT_NAME_LIMITS,
	RULE_LIMITS,
	TRUSTED_SENDER_LIMIT,
} from "../../shared/index";
import { m, t } from "../i18n/index";

export const MAIL_REFUSAL_WORDS: Readonly<Record<MailRefusal, string>> = {
	MAILBOX_ADDRESS: m("That is not a valid mailbox address."),
	DOMAIN_NOT_HANDLED: m("This instance does not take mail for that domain."),
	NOTICE_ADDRESS: m(
		"That address is the one this instance sends its own notices from. Choose another address.",
	),
	ADDRESS_NOT_LISTED: m("This instance takes only the addresses it was set up with."),
	MAILBOX_EXISTS: m("A mailbox with that address already exists."),
	KEY_MAILBOX: m("A key can name only mailboxes you are a member of."),
	KEY_LIMIT: m("You have as many keys as you can. Revoke one first."),
	WRONG_SENDER: m("A message from this mailbox must be sent from one of its addresses."),
	SEND_LIMIT_HOUR: m("This mailbox has sent as many messages as an hour allows. Try again later."),
	SEND_LIMIT_DAY: m("This mailbox has sent as many messages as a day allows. Try again tomorrow."),
	MESSAGE_TOO_LARGE: m("The message is too large to send."),
	FILE_MISSING: m("A file of this draft cannot be read. Remove it and try again."),
	NOT_A_TARGET: m("That message cannot be moved there."),
	NOT_EMPTIABLE: m("Only Trash and Spam can be emptied."),
	SCOPE_GREW: m("This changed while you were asked. Nothing was changed: choose again."),
	EMPTY_FILTER: m("Choose a place, a label or a search first."),
	DEED_LATE: m("This changed while you were asked. Nothing was changed: choose again."),
	DEED_UNDONE: m("This was taken back and does not run again."),
	UNDO_EXPIRED: m("This can no longer be taken back."),
	LABEL_NAME: m("A label needs a name of at most {length} characters."),
	LABEL_EXISTS: m("A label with this name already exists."),
	LABEL_LIMIT: m("This mailbox or message has as many labels as it can hold."),
	BAD_FILE: m("The file could not be added. Try again."),
	FILE_STORED: m("This file is already attached."),
	LENGTH_REQUIRED: m("The file could not be added. Try again."),
	DRAFT_FILES_TOO_LARGE: m("The files of a draft are too large to send together."),
	DRAFT_TOO_MANY_FILES: m("A draft holds as many files as a message can carry."),
	PICTURE_KIND: m("Only a PNG, JPEG, GIF or WebP picture can go into the text."),
	PICTURE_TOO_LARGE: m(
		"A picture in the text can be 2 MB, and the pictures of a message 8 MB together.",
	),
	PICTURE_SOURCE: m(
		"A picture in the text is not one of this message's pictures. Remove it and try again.",
	),
	SCHEDULED: m("This message is waiting to be sent. Take it back before changing it."),
	SEND_STARTED: m("The message has already gone."),
	SEND_AT_TOO_FAR: m("A message can be sent later by a year at most."),
	TOO_MANY_WAITING: m("This mailbox holds as many waiting messages as it can."),
	PAST: m("That time has passed. Choose one still to come."),
	NOT_IN_INBOX: m("Nothing of this conversation is in the Inbox."),
	NOT_SNOOZED: m("Nothing of this conversation is snoozed."),
	RULE_LIMIT: m("A mailbox has at most {filters} filters."),
	BLOCKED_LIMIT: m("A mailbox blocks at most {blocked} senders."),
	NOT_BLOCKED: m("This sender is not blocked."),
	IMAGE_SENDERS_LIMIT: m("A mailbox shows images always for at most {images} senders."),
	NOT_AN_IMAGE_SENDER: m("Images from this sender are not always shown."),
	// Trusted senders (ADR-0035).
	TRUSTED_SENDERS_LIMIT: m("A mailbox trusts at most {trusted} senders."),
	NOT_A_TRUSTED_SENDER: m("This sender is not trusted."),
	TRUSTED_AND_BLOCKED: m(
		"An address cannot be trusted and blocked. Take it off the other list first.",
	),
	// A mailbox that fills up (ADR-0027, ADR-0040).
	MAILBOX_FULL: m(
		"This mailbox is full. Delete messages for good, or empty Trash and Spam, to make room.",
	),
	AUTO_REPLY_EMPTY: m("An automatic reply that is on needs a message."),
	NO_ORIGINAL: m("This message has no original."),
	ORIGINAL_MISSING: m("The original of this message is no longer in storage."),
	// The export of a mailbox, and deleting one (ADR-0032).
	EXPORT_RUNNING: m("An export of this mailbox is being made. Wait until it is ready."),
	EXPORT_TOO_LARGE: m("This mailbox is larger than one archive can hold."),
	EXPORT_GONE: m("This export expired or was deleted. Export the mailbox again."),
	DELETE_UNFINISHED: m("The mailbox was not wholly deleted. Delete it again to finish."),
	ATTACHMENT_NEEDS_ACKNOWLEDGEMENT: m(
		"This attachment can do harm when opened. It is downloaded only when you ask for it.",
	),
	STALE: m("The settings were changed in the meantime. Try again."),
	// The addresses of a mailbox (ADR-0036).
	ADDRESS_TAKEN: m("That address already belongs to a mailbox."),
	TOO_MANY_ADDRESSES: m("A mailbox has at most {aliases} addresses besides its own."),
	OWN_ADDRESS: m("A mailbox's own address cannot be taken away or changed."),
	NOT_AN_ALIAS: m("That address is not one of this mailbox's."),
	RECIPIENT_NAME: m(
		"A recipient's name has at most {characters} characters, with no line breaks, no invisible marks or unusual spaces, and none of @ < > ‹ › \" \\ , ; : or =?",
	),
};

/** The values the words above take. */
const VALUES = {
	length: LABEL_LIMITS.nameLength,
	filters: RULE_LIMITS.rules,
	blocked: RULE_LIMITS.blocked,
	images: IMAGE_SENDER_LIMIT,
	trusted: TRUSTED_SENDER_LIMIT,
	characters: RECIPIENT_NAME_LIMITS.name,
	aliases: ALIAS_LIMITS.perMailbox,
};

/** What the app says when nothing more is known. */
export const SOMETHING_FAILED = m("That did not work. Try again.");

/**
 * Mail's words for the code of a refusal, or `null` for a code that is not mail's. Mail hands
 * them to the app's requests (`@podbay/client/refusals`), beside the shell's.
 */
export function wordsForCode(code: string): string | null {
	if (!Object.hasOwn(MAIL_REFUSAL_WORDS, code)) return null;
	return t(MAIL_REFUSAL_WORDS[code as MailRefusal], VALUES);
}
