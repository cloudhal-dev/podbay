// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The guard in front of every API route (rules S1, S2 and S11).
 *
 * 1. The route must be in the route table, or it is refused.
 * 2. A request that changes state must come from the app's own origin. A route marked `form`
 *    also takes a top-level form post the browser says is this origin's (`formFromThisOrigin`).
 * 3. Unless the route is public, there must be a session.
 * 4. A mailbox route names the mailbox by its id and nothing else (ADR-0049): the guard looks its
 *    row up in the index, with the caller's membership. A caller who is not a member gets 404,
 *    whatever their instance role, and so does an address, also a member's own.
 * 5. A route marked `fresh` needs a session that signed in a few minutes ago, read from the
 *    database and not from the cookie. It is checked last, so it never tells a caller anything
 *    about a route they may not use.
 * 6. A route marked `upgrade` opens a WebSocket (ADR-0013). Before a session is looked for,
 *    the request must be an upgrade (426) and name the app's own origin (403); then its
 *    session is read from the database, as for a route marked `fresh`.
 * 7. A route marked `sensitive` decides for itself whether a request needs fresh proof, so its
 *    session is read from the database too: the flag `fresh` it is given is never the cookie's.
 * 8. A route with a `limit` (the public ones but Better Auth's) is counted per client address
 *    before it does any work, and refused with one answer once its group's limit is reached
 *    (`public-limits.ts`).
 * 9. A route that reaches a mailbox's storage or makes a mailbox is refused, with one answer,
 *    while the configured place disagrees with the one the instance was set up in (ADR-0029,
 *    decision 2). The mailbox's object is then reached from its row in the index by mail's one
 *    function (`mailboxStub`), never from the request.
 *
 * This package imports no module (ADR-0018, decision 2), so what the guard needs of mail is
 * handed to it by the shell that composes them (`guardWith`, in `apps/podbay/workers/index.ts`): what
 * a member's request is given to reach the mailbox's storage (mail's `enterMailbox`).
 */
import { isMailboxId } from "@podbay/contract/mailbox-id";
import { errorFields, log } from "@podbay/platform/log";
import type { Context, Next } from "hono";
import { createMiddleware } from "hono/factory";
import { matchedRoutes } from "hono/route";
import {
	type Action,
	type Actor,
	authorize,
	type Decision,
	type InstanceRole,
	type MailboxRole,
} from "./authorize";
import { isFresh, NOT_FRESH } from "./fresh";
import { AuthNotConfigured, authFor } from "./instance";
import { MIN_SECRET_LENGTH } from "./options";
import { pathParam } from "./path-param";
import { PLACE_MISMATCH, placeState } from "./place";
import { count, LIMITED } from "./public-limits";
import { entryFor, reachesMail, rightFor } from "./route-table";
import {
	routeServed,
	SECOND_STEP_EVENT,
	SECOND_STEP_REQUIRED,
	type SecondStepState,
	secondStepFacts,
	secondStepState,
} from "./second-step";
import { secret } from "./secrets";
import { type MailboxAccess, type MailboxRow, mailboxFor } from "./store";

export interface SessionUser {
	readonly id: string;
	readonly name: string;
	readonly email: string;
}

/** What the guard reads of the Worker it runs in: the index, and the place it was set up in. */
export interface GuardEnv {
	readonly DB: D1Database;
	readonly DATA_PLACE?: string;
}

/**
 * A request's context behind the guard. `Bindings` is the environment of whoever mounts the
 * route (the shell's generated one, or a module's own view of it); `Extra` is what a module
 * sets on a request of its own (mail: the mailbox's storage), so this package names nothing of
 * it.
 */
export type ApiContext<Bindings extends object = GuardEnv, Extra extends object = object> = {
	Bindings: Bindings;
	Variables: ApiVariables & Extra;
};

/** What the guard sets on every request it lets through. */
export type ApiVariables = {
	user: SessionUser;
	instanceRole: InstanceRole;
	/**
	 * Whether the session signed in recently enough for a sensitive change. For a route that is
	 * sensitive only for some requests, marked `sensitive` in the table so that this is read from
	 * the database; routes marked `fresh` never run without it.
	 */
	fresh: boolean;
	/**
	 * Set on mailbox routes: the mailbox from the index. On the member routes the caller may be
	 * someone who manages the instance and has no membership, so this carries no role.
	 */
	mailboxRow: MailboxRow;
	/** The caller's membership, or null (member routes only; every other route has one). */
	mailboxRole: MailboxRole | null;
	/** Set on mailbox routes when the caller is a member: the mailbox with their role. */
	mailbox: MailboxAccess;
};

/**
 * What the guard takes from the modules behind it, handed in by the shell that composes them
 * (ADR-0018, decision 1): a package imports no module.
 */
export interface GuardParts<Bindings extends GuardEnv, Extra extends object> {
	/**
	 * A member's mailbox was found in the index: give the request what reaches its storage, from
	 * the row and never from the request (rule S2; mail's `enterMailbox`). Called only when the
	 * caller is a member, before the decision on the route's right.
	 */
	readonly enterMailbox: (c: Context<ApiContext<Bindings, Extra>>, row: MailboxRow) => void;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** True when a state-changing request comes from the app's own origin. */
export function sameOrigin(request: Request): boolean {
	const origin = request.headers.get("origin");
	return origin !== null && origin === new URL(request.url).origin;
}

/**
 * True when a request is a form the app's own page posted as a top-level navigation, said by the
 * browser itself (ADR-0032, decision 12). Under the page's `Referrer-Policy: no-referrer` a
 * browser sends such a post with `Origin: null`, so `sameOrigin` cannot see where it came from;
 * the `Sec-Fetch-*` headers are written by the browser and no page can set them. Only an Origin
 * of exactly `null` is read this way: a named origin must be the app's own, and none is refused. A
 * frame with an opaque origin (a sandboxed one, as the mail frame is) is `cross-site` to the
 * browser, and another site's page is `cross-site` or `same-site`: both are refused.
 */
export function formFromThisOrigin(request: Request): boolean {
	const headers = request.headers;
	// Exactly `null`, as Chrome sends a form under `no-referrer`: a request with no Origin at all
	// (a program, an older browser) is not taken this way.
	if (headers.get("origin") !== "null") return false;
	return (
		headers.get("sec-fetch-site") === "same-origin" &&
		headers.get("sec-fetch-mode") === "navigate" &&
		headers.get("sec-fetch-dest") === "document"
	);
}

/**
 * Why a request may not open a WebSocket, or `null` when it may go on to the session check.
 *
 * A handshake is a GET, so nothing else asks where it comes from, and a browser sends the
 * session cookie with it from any page of the same site. The page must therefore be the app's
 * own: an `Origin` that is missing or is another's is refused, which also leaves a program,
 * which has none, no way in. A request that is not an upgrade has nothing to open.
 */
export function upgradeRefusal(request: Request): 426 | 403 | null {
	if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return 426;
	return sameOrigin(request) ? null : 403;
}

/** The route pattern that will handle this request, as registered (for example `/api/v1/me`). */
function matchedPattern(
	method: string,
	routes: readonly { method: string; path: string }[],
): string | undefined {
	// The handler is the last match; the entries before it are middleware.
	for (let i = routes.length - 1; i >= 0; i--) {
		const route = routes[i];
		if (route && (route.method === method || route.method === "ALL")) {
			if (rightFor(method, route.path) !== undefined) return route.path;
		}
	}
	return undefined;
}

interface SessionActor {
	readonly user: SessionUser;
	readonly instanceRole: InstanceRole;
	readonly secondStep: SecondStepState;
}

/**
 * The signed-in person, their instance role and the state of their second step, or null. Never
 * throws for a missing session.
 */
export async function sessionActor(env: GuardEnv, request: Request): Promise<SessionActor | null> {
	const session = await authFor(env, request).api.getSession({ headers: request.headers });
	if (session === null) return null;
	const facts = await secondStepFacts(env.DB, session.user.id);
	if (facts === null) return null;
	return {
		user: { id: session.user.id, name: session.user.name, email: session.user.email },
		instanceRole: facts.role,
		secondStep: secondStepState(facts),
	};
}

/**
 * The mailbox a path names by its id, with the person's membership or null, or null when there is
 * none (ADR-0049). Whatever has not the exact shape of an id, an address too, is not looked up.
 */
function mailboxNamedBy(db: D1Database, userId: string, named: string | undefined) {
	return isMailboxId(named) ? mailboxFor(db, userId, named) : null;
}

/**
 * The decision for a request about one mailbox that does not go through the API guard (the agent
 * connection). `unauthorized` means there is no session; `held`, that the person must set up the
 * authenticator app first (ADR-0041, decision 8), asked before the mailbox is looked up. When it
 * is `allow`, `mailbox` is the caller's mailbox from the index, which its objects are reached
 * from (ADR-0029). `named` is what the path names it by, which must be its id (ADR-0049).
 */
export async function mailboxDecision(
	env: GuardEnv,
	request: Request,
	named: string | undefined,
	right: Action,
): Promise<
	| { readonly decision: "allow"; readonly mailbox: MailboxAccess }
	| { readonly decision: Exclude<Decision, "allow"> | "unauthorized" | "held" }
> {
	let actor: SessionActor | null;
	try {
		actor = await sessionActor(env, request);
	} catch (error) {
		log.error("auth.session_failed", errorFields(error));
		return { decision: "unauthorized" };
	}
	if (actor === null) return { decision: "unauthorized" };
	if (actor.secondStep === "held") {
		log.info(SECOND_STEP_EVENT, { user: actor.user.id, route: "/agents/*" });
		return { decision: "held" };
	}
	const found = await mailboxNamedBy(env.DB, actor.user.id, named);
	const mailboxRole = found?.role ?? null;
	const decision = authorize(
		{ userId: actor.user.id, instanceRole: actor.instanceRole, mailboxRole },
		right,
	);
	return decision === "allow" && found !== null && mailboxRole !== null
		? { decision, mailbox: { ...found.row, role: mailboxRole } }
		: { decision: decision === "allow" ? "not_found" : decision };
}

/**
 * The guard, made with what it takes from the modules behind it. The shell makes it once and
 * mounts it in front of every API route (`apps/podbay/workers/index.ts`).
 */
export function guardWith<Bindings extends GuardEnv, Extra extends object>(
	parts: GuardParts<Bindings, Extra>,
) {
	return createMiddleware<ApiContext<Bindings, Extra>>((c, next) => guard(parts, c, next));
}

/** The guard's steps, in the order this file's first comment gives them. */
async function guard<Bindings extends GuardEnv, Extra extends object>(
	parts: GuardParts<Bindings, Extra>,
	c: Context<ApiContext<Bindings, Extra>>,
	next: Next,
) {
	// What the guard sets is its own, and named here; what a module adds (`Extra`) is set by the
	// module's own part.
	const own = c as unknown as Context<ApiContext<Bindings>>;
	const method = c.req.method;
	const pattern = matchedPattern(method, matchedRoutes(c));
	const entry = pattern === undefined ? undefined : entryFor(method, pattern);
	const right = entry?.right;
	if (right === undefined) return c.json({ error: "Not found", code: "NOT_FOUND" }, 404);

	if (
		!SAFE_METHODS.has(method) &&
		!pattern?.startsWith("/api/auth/") &&
		!sameOrigin(c.req.raw) &&
		// A route a page's form posts to: the browser's own word that the post is this origin's.
		!(entry?.form === true && formFromThisOrigin(c.req.raw))
	) {
		// Better Auth checks the origin of its own endpoints.
		return c.json({ error: "Cross-origin request refused", code: "CROSS_ORIGIN" }, 403);
	}
	if (entry?.upgrade === true) {
		// Asked before a session is looked for: a foreign page learns nothing about one.
		const refused = upgradeRefusal(c.req.raw);
		if (refused === 426) {
			return c.json({ error: "This route opens a WebSocket", code: "UPGRADE_REQUIRED" }, 426, {
				Upgrade: "websocket",
			});
		}
		if (refused === 403) {
			return c.json({ error: "Cross-origin request refused", code: "CROSS_ORIGIN" }, 403);
		}
	}
	if (entry?.limit !== undefined) {
		// The key of a count is made with the instance secret; without one nothing is served.
		const instanceSecret = secret(c.env, "AUTH_SECRET") ?? "";
		if (instanceSecret.length < MIN_SECRET_LENGTH) {
			return c.json(
				{ error: "Sign-in is not configured on this instance", code: "SIGN_IN_OFF" },
				503,
			);
		}
		const address = c.req.raw.headers.get("cf-connecting-ip");
		const counted = await count(c.env.DB, instanceSecret, entry.limit, address);
		if (!counted.served) {
			return c.json(LIMITED, 429, { "Retry-After": String(counted.retryAfter) });
		}
	}
	if (right === "public") return next();

	let session: { user: SessionUser; session: { createdAt: Date | string } } | null;
	try {
		session = await authFor(c.env, c.req.raw).api.getSession({
			headers: c.req.raw.headers,
			// A sensitive change is decided on the session in the database, never on the copy cached
			// in the cookie: a session revoked a moment ago must not pass. A connection that stays
			// open is opened on the same footing, and so is a route that decides by `fresh` itself.
			query: {
				disableCookieCache:
					entry?.fresh === true || entry?.upgrade === true || entry?.sensitive === true,
			},
		});
	} catch (error) {
		if (error instanceof AuthNotConfigured) {
			return c.json(
				{ error: "Sign-in is not configured on this instance", code: "SIGN_IN_OFF" },
				503,
			);
		}
		log.error("auth.session_failed", errorFields(error));
		return c.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, 401);
	}
	if (session === null) return c.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, 401);

	const user = { id: session.user.id, name: session.user.name, email: session.user.email };
	// An account without an instance role was never admitted to this instance. The same query
	// reads what its second step is (ADR-0041).
	const facts = await secondStepFacts(c.env.DB, user.id);
	if (facts === null) return c.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, 401);
	const instanceRole = facts.role;
	own.set("user", user);
	own.set("instanceRole", instanceRole);
	const fresh = isFresh(session.session.createdAt);
	own.set("fresh", fresh);

	// An owner or administrator without the authenticator app reaches only the way to set it up,
	// and in their grace no sensitive change (ADR-0041, decisions 6 and 7). Asked before a mailbox
	// is looked up, so the answer is one whatever the route names.
	if (!routeServed(secondStepState(facts), method, pattern ?? "", entry ?? {})) {
		log.info(SECOND_STEP_EVENT, { user: user.id, route: pattern });
		return c.json(SECOND_STEP_REQUIRED, 403);
	}

	let actor: Actor = { userId: user.id, instanceRole, mailboxRole: null };
	if (pattern !== undefined && reachesMail(method, pattern)) {
		// Another place than the one the instance was set up in would reach other, empty objects.
		if ((await placeState(c.env, { record: true })).kind === "mismatch") {
			return c.json(PLACE_MISMATCH, 503);
		}
	}
	if (pattern?.includes(":mailboxId")) {
		// The id from the URL is only ever a lookup key in the index. The Durable Object is named
		// from the row stored there (ADR-0029), never from the request.
		const named = pathParam(pattern, new URL(c.req.url).pathname, "mailboxId");
		const found = await mailboxNamedBy(c.env.DB, user.id, named);
		if (found === null) return c.json({ error: "Not found", code: "NOT_FOUND" }, 404);
		actor = { ...actor, mailboxRole: found.role };
		own.set("mailboxRow", found.row);
		own.set("mailboxRole", found.role);
		// Without a membership there is no storage to reach, whatever the route.
		if (found.role !== null) {
			own.set("mailbox", { ...found.row, role: found.role });
			parts.enterMailbox(c, found.row);
		}
	}

	const decision = authorize(actor, right);
	if (decision === "not_found") return c.json({ error: "Not found", code: "NOT_FOUND" }, 404);
	if (decision === "forbidden") return c.json({ error: "Forbidden", code: "FORBIDDEN" }, 403);
	if (entry?.fresh === true && !fresh) return c.json(NOT_FRESH, 403);
	return next();
}
