// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { Action } from "./authorize";
import type { LimitGroup } from "./public-limits";

/**
 * Every API route and the right it needs (rule S1: deny by default).
 *
 * A route that is not in this table is refused, and a test fails when a registered route is
 * missing here or an entry here matches no route. `public` routes need no session; they are the
 * sign-in endpoints, the health and setup status, the guarded first-owner call (which checks its
 * own token), the two invitation calls and the two recovery calls (where the token in the path
 * is the proof), the operator's recovery call (which checks the setup token), and the three
 * calls of a link mailed to a recovery address (where the token in the body is the proof, and
 * asking answers the same whatever is asked).
 *
 * `fresh` marks a sensitive change: the caller must have signed in within the last few minutes
 * (packages/auth/fresh.ts). Better Auth's own sensitive endpoints are held to the same rule in
 * packages/auth/options.ts.
 *
 * `upgrade` marks a route that opens a WebSocket (ADR-0013). A handshake is a GET that carries
 * the session cookie from any page of the same site, and what it opens stays open, so the
 * guard is stricter for it than for a read: the request must be an upgrade, it must name the
 * app's own origin, and its session is read from the database (packages/auth/middleware.ts).
 *
 * `sensitive` marks a route where only some requests are a sensitive change, so the route itself
 * decides whether fresh proof is needed, by the flag the guard sets. Its session is read from the database,
 * as for a route marked `fresh`: the copy cached in the cookie can be a minute old and says the
 * session is as fresh as when the copy was made.
 *
 * `limit` names the group a public route is counted in, per client address, before it does any
 * work (packages/auth/public-limits.ts). Every public route has one but Better Auth's, which
 * limits its own endpoints.
 *
 * `form` marks a route the app's own page posts a form to, so that the browser writes the answer
 * to disk as it arrives (ADR-0032, decision 12). Under the page's `Referrer-Policy: no-referrer`
 * a browser sends such a post with `Origin: null`, so for these routes alone the guard
 * also takes the browser's own word that the post is a top-level navigation from this origin:
 * `Sec-Fetch-Site: same-origin`, `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest: document`,
 * which no page can set, with `Origin: null` exactly (packages/auth/middleware.ts,
 * `formFromThisOrigin`). Any other origin, and
 * a frame with an opaque origin, is refused as before.
 */
export type RouteRight = Action | "public";

export interface RouteEntry {
	readonly method: "GET" | "POST" | "PUT" | "DELETE" | "ALL";
	readonly path: string;
	readonly right: RouteRight;
	readonly fresh?: true;
	readonly upgrade?: true;
	readonly sensitive?: true;
	readonly form?: true;
	readonly limit?: LimitGroup;
}

/** `:mailboxId` is a mailbox's id and never its address (ADR-0049). */
const M = "/api/v1/mailboxes/:mailboxId";

export const ROUTE_TABLE: readonly RouteEntry[] = [
	// Sign-in (Better Auth), setup and health
	{ method: "ALL", path: "/api/auth/*", right: "public" },
	{ method: "GET", path: "/api/health", right: "public", limit: "status" },
	{ method: "GET", path: "/api/setup/status", right: "public", limit: "status" },
	{ method: "POST", path: "/api/setup/owner", right: "public", limit: "setup" },
	// Accepting an invitation: the token in the path is the proof.
	{ method: "GET", path: "/api/invitations/:token", right: "public", limit: "invitation" },
	{ method: "POST", path: "/api/invitations/:token/accept", right: "public", limit: "invitation" },
	// Recovery: the token in the path is the proof; the operator call checks the setup token.
	{ method: "GET", path: "/api/recovery/:token", right: "public", limit: "recovery" },
	{ method: "POST", path: "/api/recovery/:token", right: "public", limit: "recovery" },
	{ method: "POST", path: "/api/setup/recovery", right: "public", limit: "setup" },
	// A link mailed to a recovery address (ADR-0042): asking answers alike for every address,
	// and the token is in the body, never in the path.
	{ method: "POST", path: "/api/reset/request", right: "public", limit: "reset" },
	{ method: "POST", path: "/api/reset/check", right: "public", limit: "reset" },
	{ method: "POST", path: "/api/reset/use", right: "public", limit: "reset" },

	// The signed-in person
	{ method: "GET", path: "/api/v1/me", right: "session" },
	// The person's own name (`person.ts`), and nobody else's: no id in the path. It gives and takes
	// no access, so no fresh proof; the audit log says that it was changed.
	{ method: "PUT", path: "/api/v1/me/name", right: "session" },
	// The person's own choices (ADR-0012). No id in the path: the session says whose they are,
	// and no other route reads or sets them.
	{ method: "GET", path: "/api/v1/me/choices", right: "session" },
	{ method: "PUT", path: "/api/v1/me/choices", right: "session" },
	// The person's own templates (ADR-0025). No person in the path: the session says whose they
	// are, and a template id that is not the person's is not there.
	{ method: "GET", path: "/api/v1/me/templates", right: "session" },
	{ method: "GET", path: "/api/v1/me/templates/:templateId", right: "session" },
	{ method: "POST", path: "/api/v1/me/templates", right: "session" },
	{ method: "PUT", path: "/api/v1/me/templates/:templateId", right: "session" },
	{ method: "DELETE", path: "/api/v1/me/templates/:templateId", right: "session" },
	// The person's own recovery address (ADR-0042, decision 6). No id in the path; setting and
	// removing it change how the account is recovered, so they need fresh proof.
	{ method: "PUT", path: "/api/v1/me/recovery-address", right: "session", fresh: true },
	{ method: "DELETE", path: "/api/v1/me/recovery-address", right: "session", fresh: true },
	{ method: "POST", path: "/api/v1/me/recovery-address/proof", right: "session" },
	{ method: "GET", path: "/api/v1/config", right: "session" },
	{ method: "GET", path: "/api/v1/mailboxes", right: "session" },
	{ method: "POST", path: "/api/v1/mailboxes", right: "instance.manage" },
	// Every mailbox on the instance, for owners and administrators: who owns it, never its mail.
	{ method: "GET", path: "/api/v1/registry/mailboxes", right: "instance.manage" },
	// The addresses of a mailbox (ADR-0036, decision 7): its own and its aliases. An address is
	// the instance's to give, as a mailbox is; giving or taking one needs fresh proof and is a
	// line of the record its owners read. They reach no mail and give no membership. The
	// parameter is not `:mailboxId`, so the guard picks no mailbox and tells nobody which exist.
	{
		method: "GET",
		path: "/api/v1/registry/mailboxes/:mailbox/addresses",
		right: "instance.manage",
	},
	{
		method: "POST",
		path: "/api/v1/registry/mailboxes/:mailbox/addresses",
		right: "instance.manage",
		fresh: true,
	},
	{
		method: "DELETE",
		path: "/api/v1/registry/mailboxes/:mailbox/addresses",
		right: "instance.manage",
		fresh: true,
	},

	// The signed-in person's own keys for programs
	{ method: "GET", path: "/api/v1/keys", right: "session" },
	{ method: "POST", path: "/api/v1/keys", right: "session", fresh: true },
	{ method: "DELETE", path: "/api/v1/keys/:keyId", right: "session" },

	// People: owners and administrators
	{ method: "GET", path: "/api/v1/users", right: "instance.manage" },
	// The mailboxes a person is a member of, and as what: the members lists this right already
	// reads one mailbox at a time, asked by the person. No mail, and it gives no membership.
	{ method: "GET", path: "/api/v1/users/:userId/mailboxes", right: "instance.manage" },
	{ method: "POST", path: "/api/v1/users/:userId/recovery", right: "instance.manage", fresh: true },
	{ method: "GET", path: "/api/v1/invitations", right: "instance.manage" },
	{ method: "POST", path: "/api/v1/invitations", right: "instance.manage", fresh: true },
	{ method: "DELETE", path: "/api/v1/invitations/:invitationId", right: "instance.manage" },
	// The instance's audit log (#11): read only, a projection of each row with no secret and no
	// word of mail (apps/podbay/workers/lib/audit.ts). A `POST`, since its filter names a mailbox
	// by its address, which no URL carries (ADR-0049).
	{ method: "POST", path: "/api/v1/audit", right: "instance.manage" },
	// The instance's figures (ADR-0019, decision 1): counts from the accounts database, and the
	// audit log's entries about the instance by kind and day. No mail, and nothing by mailbox.
	{ method: "GET", path: "/api/v1/instance/figures", right: "instance.manage" },
	// The limit of a mailbox's size (ADR-0027, decision 4): the instance's setting, read by whoever
	// manages the instance and changed by them with fresh proof, and written to the audit log.
	{ method: "GET", path: "/api/v1/instance/storage-limit", right: "instance.manage" },
	{ method: "PUT", path: "/api/v1/instance/storage-limit", right: "instance.manage", fresh: true },

	// One mailbox
	{ method: "GET", path: M, right: "mailbox.read" },
	// Changing where the mailbox forwards its mail needs fresh proof; its other settings do not.
	{ method: "PUT", path: M, right: "mailbox.manage", sensitive: true },
	{ method: "DELETE", path: M, right: "mailbox.manage", fresh: true },
	// An export of the whole mailbox (ADR-0032): an owner's, with fresh proof to ask for one and to
	// download it, and only ever the export of the person who asked (the mailbox decides that).
	// The download is a POST, so only the app's own page can ask; managing the instance gives
	// nothing here.
	{ method: "POST", path: `${M}/exports`, right: "mailbox.manage", fresh: true },
	{ method: "GET", path: `${M}/exports`, right: "mailbox.manage" },
	{ method: "DELETE", path: `${M}/exports/:exportId`, right: "mailbox.manage" },
	{
		method: "POST",
		path: `${M}/exports/:exportId/download`,
		right: "mailbox.manage",
		fresh: true,
		form: true,
	},
	// The mailbox tells the open app that something changed (ADR-0013). Being told is a way of
	// reading, so whoever may read may listen; what is told is four counters and no mail.
	{ method: "GET", path: `${M}/live`, right: "mailbox.read", upgrade: true },
	// The mailbox's own figures (ADR-0019, decision 2): counts by day of what it holds, and no
	// word of any message. A member can count what they read, so every member may see them.
	{ method: "GET", path: `${M}/figures`, right: "mailbox.read" },
	// How full the mailbox is (ADR-0027, decision 10): its size and the instance's limit. Every
	// member, as its figures; someone who manages the instance and is not a member is told nothing.
	{ method: "GET", path: `${M}/storage`, right: "mailbox.read" },
	// Members: a mailbox owner, and whoever manages the instance (packages/auth/authorize.ts).
	{ method: "GET", path: `${M}/members`, right: "mailbox.members.read" },
	{ method: "GET", path: `${M}/members/history`, right: "mailbox.members.manage" },
	{ method: "POST", path: `${M}/members`, right: "mailbox.members.manage", fresh: true },
	{ method: "PUT", path: `${M}/members/:userId`, right: "mailbox.members.manage", fresh: true },
	{ method: "DELETE", path: `${M}/members/:userId`, right: "mailbox.members.manage", fresh: true },
	// What the owners are told of member changes made by someone who was not an owner (#13): an
	// owner's, so whoever made such a change without a membership neither reads nor clears it.
	{ method: "GET", path: `${M}/manager-changes`, right: "mailbox.manage" },
	{ method: "POST", path: `${M}/manager-changes/seen`, right: "mailbox.manage" },

	{ method: "GET", path: `${M}/emails`, right: "mailbox.read" },
	{ method: "POST", path: `${M}/emails`, right: "mailbox.send" },
	{ method: "POST", path: `${M}/drafts`, right: "mailbox.write" },
	// A draft keeps its id and its files (ADR-0011). Sending them is a send, not this.
	{ method: "PUT", path: `${M}/drafts/:draftId`, right: "mailbox.write" },
	{ method: "POST", path: `${M}/drafts/:draftId/attachments`, right: "mailbox.write" },
	{ method: "POST", path: `${M}/drafts/:draftId/attachments/copy`, right: "mailbox.write" },
	{ method: "PUT", path: `${M}/drafts/:draftId/attachments/:attachmentId`, right: "mailbox.write" },
	{
		method: "DELETE",
		path: `${M}/drafts/:draftId/attachments/:attachmentId`,
		right: "mailbox.write",
	},
	{ method: "GET", path: `${M}/emails/:id`, right: "mailbox.read" },
	{ method: "PUT", path: `${M}/emails/:id`, right: "mailbox.write" },
	{ method: "DELETE", path: `${M}/emails/:id`, right: "mailbox.write" },
	{ method: "POST", path: `${M}/emails/:id/move`, right: "mailbox.write" },
	// Snooze and mute (ADR-0010, decision 9) are the mailbox's, and need the right to change it,
	// as moving does: a reader sees a conversation snoozed or muted and changes neither.
	{ method: "POST", path: `${M}/emails/:emailId/snooze`, right: "mailbox.write" },
	{ method: "POST", path: `${M}/emails/:emailId/unsnooze`, right: "mailbox.write" },
	{ method: "POST", path: `${M}/emails/:emailId/mute`, right: "mailbox.write" },
	{ method: "POST", path: `${M}/emails/:emailId/unmute`, right: "mailbox.write" },
	// Reporting phishing (ADR-0034, decisions 7 and 11) moves the message to Spam, as reporting
	// spam does, so it needs the right to change mail. The mark protects every member, so taking
	// it off is an owner's: a sender who was fooled does not clear it for the others.
	{ method: "POST", path: `${M}/emails/:emailId/phishing`, right: "mailbox.write" },
	{ method: "DELETE", path: `${M}/emails/:emailId/phishing`, right: "mailbox.manage" },
	{ method: "POST", path: `${M}/emails/:id/reply`, right: "mailbox.send" },
	{ method: "POST", path: `${M}/emails/:id/forward`, right: "mailbox.send" },
	// A message between the press and the handover (ADR-0016): taking it back and giving it a
	// new time are sending, so they need the right to send. Seeing Scheduled is reading.
	{ method: "POST", path: `${M}/emails/:id/unsend`, right: "mailbox.send" },
	{ method: "POST", path: `${M}/emails/:id/reschedule`, right: "mailbox.send" },
	{ method: "GET", path: `${M}/emails/:emailId/attachments/:attachmentId`, right: "mailbox.read" },
	// Downloading an attachment that can do harm: a POST, so only the app's own page can ask.
	{
		method: "POST",
		path: `${M}/emails/:emailId/attachments/:attachmentId/download`,
		right: "mailbox.read",
	},
	// The original of a received message (ADR-0015): whoever may read the message may see and
	// save the bytes it arrived as. The bytes leave by a POST, so only the app's own page can ask.
	{ method: "GET", path: `${M}/emails/:id/original`, right: "mailbox.read" },
	{ method: "POST", path: `${M}/emails/:id/original/download`, right: "mailbox.read" },

	{ method: "GET", path: `${M}/emails/:id/thread`, right: "mailbox.read" },
	{ method: "POST", path: `${M}/emails/:id/thread/read`, right: "mailbox.write" },

	// The places of a mailbox are fixed: nobody makes, renames or removes one (ADR-0007).
	{ method: "GET", path: `${M}/folders`, right: "mailbox.read" },
	// Mail that has arrived and is not filed yet (ADR-0030): a count and a time, for the Inbox.
	{ method: "GET", path: `${M}/arrivals`, right: "mailbox.read" },
	// Emptying Trash or Spam deletes for good; the route takes no other place (ADR-0009).
	{ method: "POST", path: `${M}/folders/:folderId/empty`, right: "mailbox.write" },

	// One request acts on many conversations (ADR-0014): the ticked lines at once, or everything
	// a filter finds after it was counted, in steps. Nothing here deletes for good or sends.
	{ method: "POST", path: `${M}/bulk`, right: "mailbox.write" },
	{ method: "POST", path: `${M}/bulk/:deedId/run`, right: "mailbox.write" },
	{ method: "POST", path: `${M}/bulk/:deedId/undo`, right: "mailbox.write" },

	// Labels: anyone who reads the mailbox sees them; changing one, or what carries it, is a change.
	{ method: "GET", path: `${M}/labels`, right: "mailbox.read" },
	{ method: "POST", path: `${M}/labels`, right: "mailbox.write" },
	{ method: "PUT", path: `${M}/labels/:labelId`, right: "mailbox.write" },
	{ method: "DELETE", path: `${M}/labels/:labelId`, right: "mailbox.write" },
	{ method: "PUT", path: `${M}/emails/:emailId/labels`, right: "mailbox.write" },

	// What is searched for is in the body and never in the URL (ADR-0049, decision 4).
	{ method: "POST", path: `${M}/search`, right: "mailbox.read" },

	// The addresses a mailbox has written to (ADR-0012). Completing one is part of writing, so
	// a reader gets none; forgetting them all is the owner's. (The automatic reply's answer tells
	// a reader one yes or no, whether any is known: ADR-0023, decision 6.)
	{ method: "POST", path: `${M}/known-addresses`, right: "mailbox.write" },
	{ method: "DELETE", path: `${M}/known-addresses/:knownId`, right: "mailbox.write" },
	{ method: "DELETE", path: `${M}/known-addresses`, right: "mailbox.manage" },

	// The rules for incoming mail (ADR-0008). Whoever reads the mailbox sees them; changing
	// them is the owner's, because in a shared mailbox a rule decides where everyone's mail
	// goes. The automatic reply makes the mailbox send, so changing it also needs fresh proof.
	{ method: "GET", path: `${M}/rules`, right: "mailbox.read" },
	{ method: "PUT", path: `${M}/rules`, right: "mailbox.manage" },
	{ method: "POST", path: `${M}/blocked-senders`, right: "mailbox.manage" },
	{ method: "DELETE", path: `${M}/blocked-senders`, right: "mailbox.manage" },
	{ method: "GET", path: `${M}/auto-reply`, right: "mailbox.read" },
	{ method: "PUT", path: `${M}/auto-reply`, right: "mailbox.manage", fresh: true },
	// Remote images shown always for a sender (ADR-0021, decisions 8 and 11): seen like blocked
	// senders, changed by whoever manages the mailbox, since it is every member's browser.
	{ method: "GET", path: `${M}/image-senders`, right: "mailbox.read" },
	{ method: "POST", path: `${M}/image-senders`, right: "mailbox.manage" },
	{ method: "DELETE", path: `${M}/image-senders`, right: "mailbox.manage" },
	// Trusted senders (ADR-0035, decision 7): as blocked senders, since in a shared mailbox the
	// list decides where everyone's mail goes.
	{ method: "GET", path: `${M}/trusted-senders`, right: "mailbox.read" },
	{ method: "POST", path: `${M}/trusted-senders`, right: "mailbox.manage" },
	{ method: "DELETE", path: `${M}/trusted-senders`, right: "mailbox.manage" },
];

/** The table entry of a matched route, or undefined when the route is not in the table. */
export function entryFor(method: string, routePath: string): RouteEntry | undefined {
	return (
		ROUTE_TABLE.find((r) => r.method === method && r.path === routePath) ??
		ROUTE_TABLE.find((r) => r.method === "ALL" && r.path === routePath)
	);
}

/** The right a matched route needs, or undefined when the route is not in the table. */
export function rightFor(method: string, routePath: string): RouteRight | undefined {
	return entryFor(method, routePath)?.right;
}

/**
 * Whether a route reaches a mailbox's storage or makes a mailbox: every route about one mailbox,
 * and the creation of one. While the configured place disagrees with the recorded one, the
 * guard refuses all of them (ADR-0029, decision 2); the list of mailboxes and the registry
 * read the index only and are served.
 */
export function reachesMail(method: string, routePath: string): boolean {
	return routePath.startsWith(M) || (method === "POST" && routePath === "/api/v1/mailboxes");
}
