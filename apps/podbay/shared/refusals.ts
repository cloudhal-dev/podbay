// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The codes of every refusal the Worker answers with (#39), joined once: the ones every route
 * may answer with (`@podbay/contract/refusals`), the shell's own routes' (below) and mail's
 * (`@podbay/mail/shared`). A refusal is `{ error, code }`; the app shows its own words for the
 * code (`apps/podbay/app/lib/refusal-words.ts`), never the English `error`, which is kept for programs.
 *
 * `test/unit/refusal-words.test.ts` holds both halves: every code here has words in English and
 * Turkish, and every code a Worker file writes is here.
 */
import { COMMON_REFUSALS } from "@podbay/contract/refusals";
import { MAIL_REFUSALS } from "@podbay/mail/shared";

/** The codes of the shell's own routes: setup, accounts, invitations, members, recovery, choices, templates. */
export const SHELL_CODES = {
	/** Setup, or the operator's recovery call, without the setup token configured. */
	setupOff: "SETUP_OFF",
	setupToken: "SETUP_TOKEN_WRONG",
	hasOwner: "HAS_OWNER",
	/** Sign-in refused to make the account, for a reason it keeps to itself. */
	accountNotMade: "ACCOUNT_NOT_MADE",
	accountExists: "ACCOUNT_EXISTS",
	/** Only an owner invites an administrator. */
	ownerInvitesAdmin: "OWNER_INVITES_ADMIN",
	invitationGone: "INVITATION_GONE",
	noSuchPerson: "NO_SUCH_PERSON",
	alreadyMember: "ALREADY_MEMBER",
	lastOwner: "LAST_OWNER",
	recoveryGone: "RECOVERY_GONE",
	recoverySelf: "RECOVERY_OF_SELF",
	/** Only an owner recovers an owner or an administrator. */
	ownerRecoversAdmin: "OWNER_RECOVERS_ADMIN",
	noSuchOwner: "NO_SUCH_OWNER",
	passwordNotSet: "PASSWORD_NOT_SET",
	/** An authenticator code that is wrong or was used: Better Auth's code, kept for both. */
	wrongCode: "INVALID_CODE",
	/** A person's choices written by a later version, left as they are. */
	newerChoices: "NEWER_VERSION",
	/** A person keeps as many templates as they may (ADR-0025, decision 6). */
	tooManyTemplates: "TOO_MANY_TEMPLATES",
	/** A person's other template has this name, whatever its case. */
	templateExists: "TEMPLATE_EXISTS",
	/** The configured data place is not the one the instance was set up in (ADR-0029). */
	placeMismatch: "PLACE_MISMATCH",
	/** Setup, with a data place Podbay does not offer configured (ADR-0029). */
	placeInvalid: "PLACE_INVALID",
	/** A recovery address under one of the instance's domains (ADR-0042, decision 7). */
	recoveryInside: "RECOVERY_ADDRESS_INSIDE",
	/** A code that does not prove the recovery address, for whatever reason (decision 8). */
	recoveryCodeWrong: "RECOVERY_CODE_WRONG",
	/** A link to choose a new password that is unknown, used, replaced or run out (decision 10). */
	resetGone: "RESET_GONE",
} as const;

/** Every code the Worker refuses with, once. */
export const REFUSAL_CODES = [
	...new Set([...Object.values(COMMON_REFUSALS), ...Object.values(SHELL_CODES), ...MAIL_REFUSALS]),
];
export type RefusalCode = (typeof REFUSAL_CODES)[number];
