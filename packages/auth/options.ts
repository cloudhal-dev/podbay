// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Better Auth configuration. Better Auth answers one question only: who is this? What that
 * person may do is decided by Podbay's own code (packages/auth/authorize.ts).
 *
 * This module has no Cloudflare import, so `scripts/auth-ddl.ts` can load it in Node to generate
 * the tables. Changing anything here that affects the schema needs a new migration: run
 * `node scripts/auth-ddl.ts --check`.
 */
import { passkey } from "@better-auth/passkey";
import { errorFields, log } from "@podbay/platform/log";
import type { BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import {
	FRESH_AUTH_PATHS,
	FRESH_SECONDS,
	isFresh,
	NOT_FRESH,
	NOT_FRESH_CODE,
	REFUSED_AUTH_PATHS,
	SECOND_STEP_VERIFY_PATHS,
} from "./fresh.ts";
import {
	authEndpointServed,
	HELD_AUTH_PATHS,
	SECOND_STEP_EVENT,
	SECOND_STEP_REQUIRED,
	type SecondStepState,
} from "./second-step.ts";
import { CODE_PATH, claimCode } from "./used-codes.ts";

export interface AuthConfig {
	/** A D1 database in the Worker; an in-memory SQLite database when generating the tables. */
	readonly database: unknown;
	/** The origin the app is served from, for example `https://mail.example.org`. */
	readonly baseURL: string;
	/** Signs session cookies. At least 32 characters; a Worker secret, never a variable. */
	readonly secret: string;
	/**
	 * The second step a person must have (ADR-0041), read from Podbay's own tables. Given by the
	 * Worker; not given when the tables are generated, where nothing is served.
	 */
	readonly secondStep?: SecondStepRule;
}

export interface SecondStepRule {
	/** The person's state now, or null when they are not admitted to the instance. */
	stateOf(userId: string): Promise<SecondStepState | null>;
	/** Called after a code from the app was sent: ends the person's grace if the app is on. */
	codeTaken(userId: string): Promise<void>;
}

export const AUTH_BASE_PATH = "/api/auth";
export const MIN_PASSWORD_LENGTH = 12;
export const MIN_SECRET_LENGTH = 32;
export const PRODUCT_NAME = "Podbay";

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * A signed-in person who must have the authenticator app and does not reaches only the way to set
 * it up; in their grace, nothing that changes how they sign in; and nobody who must have it turns
 * it off (ADR-0041, decisions 6, 7 and 9). An endpoint every state reaches costs no lookup.
 */
async function holdSecondStep(ctx: HookContext, rule: SecondStepRule | undefined): Promise<void> {
	if (rule === undefined || HELD_AUTH_PATHS.has(ctx.path)) return;
	let session: Awaited<ReturnType<typeof getSessionFromCtx>>;
	try {
		session = await getSessionFromCtx(ctx, { disableCookieCache: true });
	} catch (error) {
		// A session that cannot be read is not let past the rule: the request is refused.
		log.error("auth.session_failed", errorFields(error));
		throw new APIError("UNAUTHORIZED", { message: "Unauthorized" });
	}
	// Without a session the endpoint refuses by itself, or needs none.
	if (session === null) return;
	// A state that cannot be read throws, and the request is refused with it.
	const state = await rule.stateOf(session.user.id);
	if (state === null || authEndpointServed(state, ctx.path)) return;
	log.info(SECOND_STEP_EVENT, { user: session.user.id, route: `/api/auth${ctx.path}` });
	throw new APIError("FORBIDDEN", {
		message: SECOND_STEP_REQUIRED.error,
		code: SECOND_STEP_REQUIRED.code,
	});
}

/** The rules Podbay adds in front of Better Auth's own endpoints. */
async function beforeAuthEndpoint(ctx: HookContext, rule?: SecondStepRule): Promise<void> {
	// Accounts are created by invitation and by the guarded first-owner call, both of which
	// create the account on the server. A sign-up request over HTTP is refused.
	if (ctx.path.startsWith("/sign-up") && ctx.request) {
		throw new APIError("FORBIDDEN", { message: "Accounts are created by invitation." });
	}
	if (!ctx.request) return;

	// The pattern of an endpoint with a parameter, or the path as asked: refused either way.
	if (REFUSED_AUTH_PATHS.has(ctx.path) || ctx.path.startsWith("/reset-password/")) {
		// Codes by mail or text message, Better Auth's own reset of a password (ADR-0042), and its
		// change of a person's name and picture.
		throw new APIError("NOT_FOUND", { message: "Not found" });
	}
	await holdSecondStep(ctx, rule);
	const body = (ctx.body ?? {}) as Record<string, unknown>;
	if (ctx.path === "/two-factor/enable" && body.method !== undefined && body.method !== "totp") {
		throw new APIError("BAD_REQUEST", { message: "Only an authenticator app can be enabled." });
	}
	// No trusted devices: every sign-in of a person with a second step passes that step. This is
	// what lets a fresh session count as fresh proof.
	if (
		SECOND_STEP_VERIFY_PATHS.has(ctx.path) &&
		body.trustDevice !== undefined &&
		body.trustDevice !== false
	) {
		throw new APIError("BAD_REQUEST", { message: "Trusted devices are not supported." });
	}
	if (FRESH_AUTH_PATHS.has(ctx.path)) {
		// Read from the database, not from the cookie: a session revoked a moment ago proves nothing.
		const session = await getSessionFromCtx(ctx, { disableCookieCache: true });
		if (session === null) throw new APIError("UNAUTHORIZED", { message: "Unauthorized" });
		if (!isFresh(session.session.createdAt)) {
			throw new APIError("FORBIDDEN", { message: NOT_FRESH.error, code: NOT_FRESH_CODE });
		}
	}
	// Last, so that a request refused above uses up no code: an authenticator code is used once.
	if (ctx.path === CODE_PATH) await claimCode(ctx);
}

/**
 * Signing in again replaces the session. The session the browser held before is deleted, so
 * confirming who you are never leaves a second, older session behind.
 */
async function afterAuthEndpoint(ctx: HookContext, rule?: SecondStepRule): Promise<void> {
	// A code from the app was sent: if it turned the app on, the person's grace ends (ADR-0041,
	// decision 10). Asked of the database, so a wrong code changes nothing.
	if (rule !== undefined && ctx.path === CODE_PATH && ctx.request) {
		const session = await getSessionFromCtx(ctx, { disableCookieCache: true }).catch(() => null);
		const userId = session?.user.id ?? ctx.context.newSession?.user.id;
		if (userId !== undefined) await rule.codeTaken(userId);
	}
	const created = ctx.context.newSession;
	if (!created || !ctx.request) return;
	const previous = await ctx.getSignedCookie(
		ctx.context.authCookies.sessionToken.name,
		ctx.context.secret,
	);
	if (previous && previous !== created.session.token) {
		await ctx.context.internalAdapter.deleteSession(previous);
	}
}

export function authOptions(config: AuthConfig): BetterAuthOptions {
	const site = new URL(config.baseURL);
	return {
		database: config.database as BetterAuthOptions["database"],
		baseURL: config.baseURL,
		basePath: AUTH_BASE_PATH,
		secret: config.secret,
		telemetry: { enabled: false },
		emailAndPassword: {
			enabled: true,
			minPasswordLength: MIN_PASSWORD_LENGTH,
			maxPasswordLength: 256,
			// Signing in is its own step, so creating an account never hands out a session.
			autoSignIn: false,
		},
		session: {
			expiresIn: 60 * 60 * 24 * 7,
			updateAge: 60 * 60 * 24,
			// Better Auth's own "fresh session" endpoints (registering a passkey among them) use the
			// same window as Podbay's sensitive routes.
			freshAge: FRESH_SECONDS,
			// The session is read on every API request. Signed into a cookie for a minute, it costs
			// no database round trip; a revoked session stops working within that minute.
			cookieCache: { enabled: true, maxAge: 60 },
		},
		advanced: {
			cookiePrefix: "podbay",
			// Cloudflare sets this header itself on every request, so a client cannot choose the
			// bucket its sign-in attempts are counted in.
			ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
		},
		plugins: [
			// The second step: an authenticator app, with recovery codes. Secrets and codes are
			// stored encrypted with the instance secret.
			twoFactor({ issuer: PRODUCT_NAME }),
			// A passkey is bound to this hostname and must verify the person (a PIN or biometrics),
			// so it is a complete sign-in by itself.
			passkey({
				rpID: site.hostname,
				rpName: PRODUCT_NAME,
				origin: site.origin,
				authenticatorSelection: { residentKey: "required", userVerification: "required" },
			}),
		],
		// Counted in the database, so the limit holds across isolates.
		rateLimit: {
			enabled: true,
			storage: "database",
			window: 60,
			max: 120,
			customRules: {
				"/sign-in/email": { window: 60, max: 10 },
				"/sign-up/email": { window: 60, max: 5 },
				"/passkey/verify-authentication": { window: 60, max: 10 },
			},
		},
		hooks: {
			before: createAuthMiddleware((ctx) => beforeAuthEndpoint(ctx, config.secondStep)),
			after: createAuthMiddleware((ctx) => afterAuthEndpoint(ctx, config.secondStep)),
		},
	};
}
