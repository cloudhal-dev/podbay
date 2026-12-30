// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Every code mail's routes refuse with (#39), beyond the ones every route may answer with
 * (`@podbay/contract/refusals`). The app has words for each in both of its languages
 * (`apps/podbay/app/lib/refusal-words.ts`), so the English `error` beside a code is for a program that reads
 * it and never reaches a screen. A route that refuses with a code that is not here, or not in
 * the contract's list, fails `test/unit/refusal-words.test.ts`.
 */
import { ADDRESS_CODES } from "./addresses.ts";
import { NEEDS_ACKNOWLEDGEMENT_CODE } from "./attachment-risk.ts";
import { DELETE_UNFINISHED_CODE, EXPORT_CODES } from "./exports.ts";
import { IMAGE_SENDER_CODES } from "./image-senders.ts";
import { SETTINGS_STALE } from "./mailbox-settings.ts";
import { NO_ORIGINAL_CODE, ORIGINAL_MISSING_CODE } from "./original.ts";
import { PICTURE_CODES } from "./picture-kinds.ts";
import { RECIPIENT_NAME_CODE } from "./recipient-names.ts";
import { RULE_CODES } from "./rules.ts";
import { SEND_CODES } from "./sending.ts";
import { SNOOZE_CODES } from "./snooze.ts";
import { STORAGE_CODES } from "./storage.ts";
import { TRUSTED_SENDER_CODES } from "./trusted-senders.ts";

/** The codes of mail's refusals that are not named in a record of their own. */
export const MAIL_CODES = {
	/** A mailbox address that is not one. */
	address: "MAILBOX_ADDRESS",
	/** The instance does not take mail for the domain of the address. */
	domain: "DOMAIN_NOT_HANDLED",
	/** The instance takes mail only for the addresses it was configured with. */
	notListed: "ADDRESS_NOT_LISTED",
	/** The address the instance's own notices come from, which no mailbox has (ADR-0042). */
	noticeAddress: "NOTICE_ADDRESS",
	mailboxExists: "MAILBOX_EXISTS",
	/** The person named to own a new mailbox has no account here. */
	noSuchPerson: "NO_SUCH_PERSON",
	/** A key names a mailbox its maker is not a member of. */
	keyMailbox: "KEY_MAILBOX",
	keyLimit: "KEY_LIMIT",
	/** A message whose From is not an address of the mailbox (ADR-0036, decision 9). */
	sender: "WRONG_SENDER",
	/** The mailbox sent as many messages as an hour allows, or a day. */
	hourCap: "SEND_LIMIT_HOUR",
	dayCap: "SEND_LIMIT_DAY",
	tooLarge: "MESSAGE_TOO_LARGE",
	fileMissing: "FILE_MISSING",
	notATarget: "NOT_A_TARGET",
	notEmptiable: "NOT_EMPTIABLE",
	scopeGrew: "SCOPE_GREW",
	emptyFilter: "EMPTY_FILTER",
	deedLate: "DEED_LATE",
	deedUndone: "DEED_UNDONE",
	undoExpired: "UNDO_EXPIRED",
	labelName: "LABEL_NAME",
	labelExists: "LABEL_EXISTS",
	labelLimit: "LABEL_LIMIT",
	badFile: "BAD_FILE",
	fileStored: "FILE_STORED",
	lengthRequired: "LENGTH_REQUIRED",
	draftFilesTooLarge: "DRAFT_FILES_TOO_LARGE",
	draftTooManyFiles: "DRAFT_TOO_MANY_FILES",
} as const;

/** Every code of mail's refusals, once. */
export const MAIL_REFUSALS = [
	...new Set([
		...Object.values(MAIL_CODES),
		...Object.values(SEND_CODES),
		...Object.values(ADDRESS_CODES),
		...Object.values(SNOOZE_CODES),
		...Object.values(RULE_CODES),
		...Object.values(IMAGE_SENDER_CODES),
		...Object.values(TRUSTED_SENDER_CODES),
		...Object.values(STORAGE_CODES),
		...Object.values(EXPORT_CODES),
		DELETE_UNFINISHED_CODE,
		...Object.values(PICTURE_CODES),
		NO_ORIGINAL_CODE,
		ORIGINAL_MISSING_CODE,
		NEEDS_ACKNOWLEDGEMENT_CODE,
		SETTINGS_STALE,
		RECIPIENT_NAME_CODE,
	]),
];
export type MailRefusal = (typeof MAIL_REFUSALS)[number];
