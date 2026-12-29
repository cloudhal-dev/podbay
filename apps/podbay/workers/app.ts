// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { callerForToken, touchKey } from "@podbay/auth/keys";
import { mailboxDecision, sameOrigin } from "@podbay/auth/middleware";
import { PLACE_MISMATCH, placeState } from "@podbay/auth/place";
import { SECOND_STEP_REQUIRED } from "@podbay/auth/second-step";
import { secret } from "@podbay/auth/secrets";
import {
	AGENT_PATH_PART,
	consumeInbound,
	features,
	handleMcp,
	MCP_ROUTE,
	receiveEmail,
	retryDelay,
	routeToAgent,
} from "@podbay/mail/worker";
import { errorFields, log } from "@podbay/platform/log";
import { API_CACHE_CONTROL, API_HEADERS } from "@podbay/platform/security-headers";
import { Hono } from "hono";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { app as apiApp } from "./index";
import { arrivalLines } from "./lib/arrival-lines";
import type { Env } from "./types";

export { EmailAgent, MailboxDO } from "@podbay/mail/worker";
// Writes the lines of the `email` handler in an event that names nobody (rule S7).
export { ArrivalLines } from "./lib/arrival-lines";

function getAccessUrls(teamDomain: string) {
	const certsPath = "/cdn-cgi/access/certs";
	const teamUrl = new URL(teamDomain);
	const issuer = teamUrl.origin;
	const certsUrl = teamUrl.pathname.endsWith(certsPath) ? teamUrl : new URL(certsPath, issuer);

	return { issuer, certsUrl };
}

// Main app: the API, the MCP server and the agent WebSocket. The single-page app is served as
// static assets; only the paths in wrangler.jsonc `assets.run_worker_first` reach this Worker.
const app = new Hono<{ Bindings: Env }>();

// Every answer of the Worker carries the security headers; API answers are never cached. None
// of them is a page, so their content policy allows nothing. The app's pages and assets get
// their own headers, with the page's content policy, from apps/podbay/public/_headers.
app.use("*", async (c, next) => {
	await next();
	// A WebSocket upgrade has no headers to set.
	if (c.res.status === 101) return;
	// A response made elsewhere (the MCP handler, the agent runtime) can have fixed headers; it is
	// rebuilt around the same body so the headers can be set.
	const headers = new Headers(c.res.headers);
	for (const [name, value] of Object.entries(API_HEADERS)) headers.set(name, value);
	const path = new URL(c.req.url).pathname;
	if (path.startsWith("/api/") || path === MCP_ROUTE)
		headers.set("Cache-Control", API_CACHE_CONTROL);
	const rebuilt = new Response(c.res.body, {
		status: c.res.status,
		statusText: c.res.statusText,
		headers,
	});
	// Cleared first: assigning over an existing response keeps that response's headers, and a
	// `Cache-Control` from behind this middleware would win over the one set here.
	c.res = undefined;
	c.res = rebuilt;
});

// Cloudflare Access is an optional outer layer. Podbay's own sign-in protects every route; when
// the deployer also puts Access in front, its token is checked here as well. Setting only one of
// the two values is a mistake, and the Worker refuses to run half-configured.
app.use("*", async (c, next) => {
	const POLICY_AUD = secret(c.env, "POLICY_AUD");
	const TEAM_DOMAIN = secret(c.env, "TEAM_DOMAIN");
	if (!POLICY_AUD && !TEAM_DOMAIN) return next();
	if (!POLICY_AUD || !TEAM_DOMAIN) {
		return c.text(
			"Cloudflare Access is half configured: set both POLICY_AUD and TEAM_DOMAIN.",
			500,
		);
	}

	const token = c.req.header("cf-access-jwt-assertion");
	if (!token) {
		return c.text("Missing required CF Access JWT", 403);
	}

	try {
		const { issuer, certsUrl } = getAccessUrls(TEAM_DOMAIN);
		const JWKS = createRemoteJWKSet(certsUrl);
		await jwtVerify(token, JWKS, {
			issuer,
			audience: POLICY_AUD,
		});
	} catch {
		return c.text("Invalid or expired Access token", 403);
	}
	return next();
});

// The MCP endpoint. Off unless MCP_ENABLED is "true". A request is authenticated by its own key
// (`Authorization: Bearer pbk_…`), never by a browser session, and every tool call checks the
// mailbox against that key and its owner's membership (modules/mail/worker/mcp/server.ts).
app.all(MCP_ROUTE, async (c) => {
	if (!features(c.env).mcp) return c.json({ error: "Not found", code: "NOT_FOUND" }, 404);
	const header = c.req.header("authorization") ?? "";
	const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
	const caller = token === "" ? null : await callerForToken(c.env.DB, token);
	if (caller === null) {
		return c.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, 401, {
			"WWW-Authenticate": 'Bearer realm="podbay"',
		});
	}
	// Every tool reaches a mailbox: with another place than the instance's, none is reached.
	if ((await placeState(c.env, { record: true })).kind === "mismatch") {
		return c.json(PLACE_MISMATCH, 503);
	}
	c.executionCtx.waitUntil(touchKey(c.env.DB, caller.keyId));
	return handleMcp(c.req.raw, c.env, c.executionCtx as ExecutionContext, caller);
});

// Mount the API routes
app.route("/", apiApp);

// Agent WebSocket routing
// The path is /agents/<agent>/<mailbox id>. The assistant reads the mailbox and writes
// drafts, so the caller needs the right to change mail there; a reader does not get it.
app.all("/agents/*", async (c) => {
	if (!features(c.env).agent) return c.json({ error: "Not found", code: "NOT_FOUND" }, 404);
	// A browser sends the session cookie with a WebSocket handshake from any page of the same
	// site, and a handshake is a GET, which nothing else here asks the origin of. So it is
	// asked here: the connection is opened by the app's own page or not at all, and so is
	// every request that changes something or says where it comes from.
	const upgrade = c.req.header("upgrade")?.toLowerCase() === "websocket";
	const named = c.req.header("origin") !== undefined;
	const safe = c.req.method === "GET" || c.req.method === "HEAD";
	if ((upgrade || named || !safe) && !sameOrigin(c.req.raw)) {
		return c.json({ error: "Cross-origin request refused", code: "CROSS_ORIGIN" }, 403);
	}
	// The path names the assistant's binding and nothing else: no other object is reached here.
	const parts = new URL(c.req.url).pathname.split("/");
	if (parts[2] !== AGENT_PATH_PART) return c.json({ error: "Not found", code: "NOT_FOUND" }, 404);
	const asked = await mailboxDecision(c.env, c.req.raw, parts[3], "mailbox.write");
	if (asked.decision === "unauthorized") {
		return c.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, 401);
	}
	// An owner or administrator without the authenticator app (ADR-0041, decision 8).
	if (asked.decision === "held") return c.json(SECOND_STEP_REQUIRED, 403);
	if (asked.decision !== "allow") {
		const forbidden = asked.decision === "forbidden";
		return c.json(
			{ error: forbidden ? "Forbidden" : "Not found", code: forbidden ? "FORBIDDEN" : "NOT_FOUND" },
			forbidden ? 403 : 404,
		);
	}
	if ((await placeState(c.env, { record: true })).kind === "mismatch") {
		return c.json(PLACE_MISMATCH, 503);
	}
	// The path names the mailbox by its id (ADR-0049); the assistant's object is named as the mailbox's
	// is, from its row, in the instance's place (ADR-0029, decision 4), by mail's one function.
	const response = await routeToAgent(c.env, asked.mailbox, c.req.raw);
	if (response) return response;
	return c.text("Agent not found", 404);
});

app.notFound((c) => c.json({ error: "Not found", code: "NOT_FOUND" }, 404));

// Export the Hono app as the default export with an email handler
export default {
	fetch: app.fetch,
	async email(event: ForwardableEmailMessage, env: Env, ctx: ExecutionContext) {
		// No line is written in this handler: its event names the sender and the recipient, and the
		// platform adds the event's fields to every line (./lib/arrival-lines.ts).
		const lines = arrivalLines(ctx);
		try {
			// With another place than the instance's, the message would be filed in an object that
			// is not the mailbox's: it is not taken, before anything of it is written (ADR-0029).
			if ((await placeState(env, { record: true })).kind === "mismatch") {
				throw new Error("The configured data place is not the instance's");
			}
			await receiveEmail(event, env, lines);
		} catch (e) {
			await lines.error("inbound.failed", errorFields(e));
			// Thrown only before the original is stored (modules/mail/worker/arrival.ts): Podbay has not
			// taken the message, and the sending server is told to try again. The platform may write
			// down what is thrown, unmasked, so it is a fixed text and never the failure itself, which
			// can quote an address.
			throw new Error("The message was not taken");
		}
	},
	/**
	 * The Worker's one consumer (ADR-0030). Its messages are told apart by their shape, each by its
	 * own strict schema, never by the queue's name, which is the deployer's: today the inbound
	 * queue's pointers alone (`consumeInbound`), which acknowledges what matches no schema. Nothing
	 * is thrown, so no message fails another; one that could not be filed is retried by itself.
	 */
	async queue(batch: MessageBatch<unknown>, env: Env, ctx: ExecutionContext) {
		try {
			// With another place than the instance's, the mailbox's object would be another: nothing
			// is filed until the configuration is the instance's again (ADR-0029). The arrivals wait.
			if ((await placeState(env, { record: true })).kind === "mismatch") {
				throw new Error("The configured data place is not the instance's");
			}
		} catch (e) {
			log.error("inbound.queue_held", errorFields(e));
			for (const message of batch.messages) {
				message.retry({ delaySeconds: retryDelay(message.attempts) });
			}
			return;
		}
		await consumeInbound(batch.messages, env, ctx);
	},
};
