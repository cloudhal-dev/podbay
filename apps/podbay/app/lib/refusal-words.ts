// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { sayRefusals } from "@podbay/client/refusals";
import type { COMMON_REFUSALS } from "@podbay/contract/refusals";
import { TEMPLATE_LIMITS } from "@podbay/mail/shared";
import type { SHELL_CODES } from "shared/refusals";
import { m, t } from "~/i18n";

/**
 * The app's own words for every refusal the Worker answers with (#39). The Worker says why in
 * English for programs (`error`) and by a code for the app (`code`, the list in
 * `apps/podbay/shared/refusals.ts`); a screen shows only these words, in the person's language, so no
 * English sentence from the Worker reaches a screen in another one. An answer without a code
 * known here is said in the words of the place it happened, or in `SOMETHING_FAILED`.
 * `test/unit/refusal-words.test.ts` holds that every code has words, in each language.
 */
type ShellRefusal =
	| (typeof COMMON_REFUSALS)[keyof typeof COMMON_REFUSALS]
	| (typeof SHELL_CODES)[keyof typeof SHELL_CODES];

export const REFUSAL_WORDS: Readonly<Record<ShellRefusal, string>> = {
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
	templates: TEMPLATE_LIMITS.count,
};

/** What the app says when nothing more is known. */
export const SOMETHING_FAILED = m("That did not work. Try again.");

/** The app's words for the code of a refusal, or `null` for a code it has none for. */
export function wordsForCode(code: unknown): string | null {
	if (typeof code !== "string") return null;
	const words = Object.hasOwn(REFUSAL_WORDS, code)
		? REFUSAL_WORDS[code as ShellRefusal]
		: Object.hasOwn(SIGN_IN_WORDS, code)
			? SIGN_IN_WORDS[code]
			: undefined;
	return words === undefined ? null : t(words, VALUES);
}

// The shell's words, handed to the app's requests once, when the shell loads.
sayRefusals({ forCode: wordsForCode, fallback: () => t(SOMETHING_FAILED) });
