// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import {
	ALIAS_LIMITS,
	IMAGE_SENDER_LIMIT,
	LABEL_LIMITS,
	RECIPIENT_NAME_LIMITS,
	RULE_LIMITS,
} from "@podbay/mail/shared";
import type { RefusalCode } from "shared/refusals";
import { TEMPLATE_LIMITS } from "shared/templates";
import { m, t } from "~/i18n";

/**
 * The app's own words for every refusal the Worker answers with (#39). The Worker says why in
 * English for programs (`error`) and by a code for the app (`code`, the list in
 * `apps/podbay/shared/refusals.ts`); a screen shows only these words, in the person's language, so no
 * English sentence from the Worker reaches a screen in another one. An answer without a code
 * known here is said in the words of the place it happened, or in `SOMETHING_FAILED`.
 * `test/unit/refusal-words.test.ts` holds that every code has words, in each language.
 */
export const REFUSAL_WORDS: Readonly<Record<RefusalCode, string>> = {
	// What every route may answer.
	INVALID: m("Something in the request is not right. Check it and try again."),
	NOT_FOUND: m("That could not be found. It may have been deleted."),
	UNAUTHORIZED: m("You are signed out. Sign in again."),
	FORBIDDEN: m("You are not allowed to do that here."),
	CROSS_ORIGIN: m("The request came from another site and was refused."),
	UPGRADE_REQUIRED: m("The connection could not be opened. Reload the page."),
	SIGN_IN_OFF: m("Sign-in is not set up on this instance yet."),
	LIMITED: m("Too many tries. Wait a few minutes and try again."),
	TOO_LARGE: m("That is more than can be saved at once."),
	SESSION_NOT_FRESH: m("Confirm it is you to continue."),
	SECOND_STEP_REQUIRED: m(
		"Set up an authenticator app first. Until then, only that is open to you.",
	),
	// The shell's routes: setup, accounts, invitations, members, recovery, choices.
	SETUP_OFF: m("This is off: the setup token is not set on this instance."),
	SETUP_TOKEN_WRONG: m("That setup token is not right."),
	HAS_OWNER: m("This instance already has an owner."),
	ACCOUNT_NOT_MADE: m("The account could not be created."),
	ACCOUNT_EXISTS: m("That address already has an account."),
	OWNER_INVITES_ADMIN: m("Only an owner can invite an administrator."),
	INVITATION_GONE: m("This invitation is not valid any more."),
	NO_SUCH_PERSON: m("Nobody with that address has an account here."),
	ALREADY_MEMBER: m("That person is already a member."),
	LAST_OWNER: m("A mailbox must keep an owner."),
	RECOVERY_GONE: m("This recovery link is not valid any more."),
	RECOVERY_OF_SELF: m("You cannot make a recovery link for yourself. Ask another owner."),
	OWNER_RECOVERS_ADMIN: m("Only an owner can recover an owner or an administrator."),
	NO_SUCH_OWNER: m("No owner has that address."),
	PASSWORD_NOT_SET: m("The password could not be set."),
	INVALID_CODE: m("That code is not right, or it has run out. Try again."),
	NEWER_VERSION: m(
		"Your choices were saved by a newer version of Podbay and are left as they are.",
	),
	TOO_MANY_TEMPLATES: m(
		"You have {templates} templates, as many as you can keep. Delete one first.",
	),
	TEMPLATE_EXISTS: m("You have a template with this name. Choose another name."),
	PLACE_MISMATCH: m(
		"This instance is configured to keep its data in another place than it was set up in. Mail is off until the person who deployed it puts the setting back.",
	),
	PLACE_INVALID: m("This instance's data place is not set to a place Podbay offers."),
	RECOVERY_ADDRESS_INSIDE: m(
		"A recovery address must be outside Podbay. Give an address at another provider.",
	),
	RECOVERY_CODE_WRONG: m(
		"That code is not right, or it has run out. Try again or ask for a new one.",
	),
	RESET_GONE: m("This link is not valid any more. Ask for a new one."),
	// Mail's routes.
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

/**
 * Codes that sign-in's library answers with on its own routes, which a screen may show: changing
 * a password. Sign-in itself says one sentence for every reason and shows none of these.
 */
const SIGN_IN_WORDS: Readonly<Record<string, string>> = {
	INVALID_PASSWORD: m("That password is not right."),
	PASSWORD_TOO_SHORT: m("The password is too short."),
	PASSWORD_TOO_LONG: m("The password is too long."),
};

/** The values the words above take. */
const VALUES = {
	length: LABEL_LIMITS.nameLength,
	filters: RULE_LIMITS.rules,
	blocked: RULE_LIMITS.blocked,
	images: IMAGE_SENDER_LIMIT,
	characters: RECIPIENT_NAME_LIMITS.name,
	templates: TEMPLATE_LIMITS.count,
	aliases: ALIAS_LIMITS.perMailbox,
};

/** What the app says when nothing more is known. */
export const SOMETHING_FAILED = m("That did not work. Try again.");

/** The app's words for the code of a refusal, or `null` for a code it has none for. */
export function wordsForCode(code: unknown): string | null {
	if (typeof code !== "string") return null;
	const words = Object.hasOwn(REFUSAL_WORDS, code)
		? REFUSAL_WORDS[code as RefusalCode]
		: Object.hasOwn(SIGN_IN_WORDS, code)
			? SIGN_IN_WORDS[code]
			: undefined;
	return words === undefined ? null : t(words, VALUES);
}
