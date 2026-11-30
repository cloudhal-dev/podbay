// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The codes of the refusals every route may answer with, whatever its module (#39): the guard's
 * and the ones any request can meet. A refusal is `{ error, code }`: `error` is English for a
 * program that reads it, and `code` is what the app turns into its own words, in the person's
 * language. A module's own codes are its own (mail's are in `modules/mail/shared/refusals.ts`);
 * the shell joins them all in `apps/podbay/shared/refusals.ts`, the one list the app's words are held to.
 */
import { NOT_FRESH_CODE } from "./fresh-proof.ts";

export const COMMON_REFUSALS = {
	/** The request is not one the route takes. */
	invalid: "INVALID",
	/** What the request names is not there, or not there for this person (rule S1). */
	notFound: "NOT_FOUND",
	/** No session, or one that has ended. */
	unauthorized: "UNAUTHORIZED",
	/** Signed in, and the right is not this person's. */
	forbidden: "FORBIDDEN",
	/** A change from another site than the app's own. */
	crossOrigin: "CROSS_ORIGIN",
	/** A route that opens a WebSocket, asked without one. */
	upgrade: "UPGRADE_REQUIRED",
	/** The instance has no secret to sign in with. */
	signInOff: "SIGN_IN_OFF",
	/** Too many requests from one address to a public route. */
	limited: "LIMITED",
	/** The request is over a limit of size. */
	tooLarge: "TOO_LARGE",
	/** A sensitive change, and the person must sign in again first. */
	notFresh: NOT_FRESH_CODE,
	/**
	 * An owner or administrator without the authenticator app: only setting it up is open to them,
	 * and in their grace no sensitive change (ADR-0041).
	 */
	secondStep: "SECOND_STEP_REQUIRED",
} as const;
