// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { isMailboxRole } from "@podbay/auth/authorize";
import { AuthNotConfigured, authFor } from "@podbay/auth/instance";
import { managerChanges, markManagerChangesSeen, seenMark } from "@podbay/auth/manager-changes";
import type { ApiContext } from "@podbay/auth/middleware";
import { MIN_PASSWORD_LENGTH } from "@podbay/auth/options";
import {
	acceptInvitation,
	createInvitation,
	emailHasAccount,
	listInvitations,
	listMailboxesOf,
	listMembers,
	listPeople,
	type MemberActorKind,
	memberHistory,
	pendingInvitation,
	removeMember,
	revokeInvitation,
	setMember,
} from "@podbay/auth/people";
import { PersonNameSchema } from "@podbay/auth/person";
import { personByEmail } from "@podbay/auth/recovery";
import { listAllMailboxes } from "@podbay/auth/store";
import { closeLiveOf } from "@podbay/mail/worker";
import { errorFields, log } from "@podbay/platform/log";
/**
 * Invitations, the people on the instance, and the members of a mailbox.
 *
 * An invitation is the only way a second account comes to exist. The person who creates it gets
 * a link to pass on; Podbay does not need to be able to send mail for that. Accepting creates
 * the account on the server with the invited address.
 */
import { Hono } from "hono";
import { z } from "zod";
import type { Env } from "../types";

const InviteBody = z.object({
	email: z.string().trim().toLowerCase().email().max(254),
	role: z.enum(["admin", "member"]),
});
const AcceptBody = z.object({
	name: PersonNameSchema,
	password: z.string().min(MIN_PASSWORD_LENGTH).max(256),
});
const MemberBody = z.object({ role: z.string() });
/** How far an owner has seen the changes made as a manager: a time, which `seenMark` reads. */
const SeenBody = z.object({ upTo: z.string().max(40) });
const AddMemberBody = z.object({
	email: z.string().trim().toLowerCase().email().max(254),
	role: z.string(),
});

/** The same answer for a token that is unknown, used, revoked or expired. */
const NO_INVITATION = {
	error: "This invitation is not valid any more",
	code: "INVITATION_GONE",
} as const;

export const people = new Hono<ApiContext<Env>>();

people.get("/api/v1/users", async (c) => c.json(await listPeople(c.env.DB)));

/** The mailboxes a person is a member of: who has access, never what is in them. */
people.get("/api/v1/users/:userId/mailboxes", async (c) => {
	const mailboxes = await listMailboxesOf(c.env.DB, c.req.param("userId"));
	return mailboxes ? c.json(mailboxes) : c.json({ error: "Not found", code: "NOT_FOUND" }, 404);
});

people.get("/api/v1/invitations", async (c) => c.json(await listInvitations(c.env.DB)));

people.post("/api/v1/invitations", async (c) => {
	const parsed = InviteBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	// Only an owner may invite another administrator.
	if (parsed.data.role === "admin" && c.var.instanceRole !== "owner") {
		return c.json(
			{ error: "Only an owner can invite an administrator", code: "OWNER_INVITES_ADMIN" },
			403,
		);
	}
	if (await emailHasAccount(c.env.DB, parsed.data.email)) {
		return c.json({ error: "That address already has an account", code: "ACCOUNT_EXISTS" }, 409);
	}
	const created = await createInvitation(c.env.DB, {
		email: parsed.data.email,
		role: parsed.data.role,
		createdBy: c.var.user.id,
	});
	// The token leaves the Worker once, here, and is not stored.
	return c.json(
		{
			id: created.id,
			email: parsed.data.email,
			role: parsed.data.role,
			expiresAt: created.expiresAt,
			link: `${new URL(c.req.url).origin}/accept/${created.token}`,
		},
		201,
	);
});

people.delete("/api/v1/invitations/:invitationId", async (c) => {
	const revoked = await revokeInvitation(c.env.DB, c.req.param("invitationId"), c.var.user.id);
	return revoked ? c.body(null, 204) : c.json({ error: "Not found", code: "NOT_FOUND" }, 404);
});

/** What the accept screen shows: the invited address, or that the link is no good. */
people.get("/api/invitations/:token", async (c) => {
	const invitation = await pendingInvitation(c.env.DB, c.req.param("token"));
	return invitation ? c.json({ email: invitation.email }) : c.json(NO_INVITATION, 404);
});

people.post("/api/invitations/:token/accept", async (c) => {
	const parsed = AcceptBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return c.json(
			{
				error: "Invalid request",
				code: "INVALID",
				fields: parsed.error.issues.map((i) => i.path[0]),
			},
			400,
		);
	}
	const invitation = await pendingInvitation(c.env.DB, c.req.param("token"));
	if (invitation === null) return c.json(NO_INVITATION, 404);

	let userId: string;
	try {
		const created = await authFor(c.env, c.req.raw).api.signUpEmail({
			body: { name: parsed.data.name, email: invitation.email, password: parsed.data.password },
		});
		userId = created.user.id;
	} catch (error) {
		if (error instanceof AuthNotConfigured) {
			return c.json(
				{ error: "Sign-in is not configured on this instance", code: "SIGN_IN_OFF" },
				503,
			);
		}
		log.error("invitation.accept_failed", errorFields(error));
		return c.json({ error: "The account could not be created", code: "ACCOUNT_NOT_MADE" }, 400);
	}
	if (!(await acceptInvitation(c.env.DB, invitation.id, userId, invitation.role))) {
		// The invitation was used or revoked in the meantime. The account has no role and is useless.
		return c.json(NO_INVITATION, 404);
	}
	return c.json({ ok: true, email: invitation.email }, 201);
});

// -- Members of one mailbox ------------------------------------------
//
// These routes are reached by a mailbox's owners and by whoever manages the instance, who may
// have no membership and so no way to read the mail. Every change says in which capacity it was
// made, and the history is what the mailbox's owners read afterwards.

/** In which capacity the caller changes members: as an owner of the mailbox, or not. */
function capacity(c: { var: { mailboxRole: string | null } }): MemberActorKind {
	return c.var.mailboxRole === "owner" ? "owner" : "manager";
}

people.get("/api/v1/registry/mailboxes", async (c) =>
	c.json(await listAllMailboxes(c.env.DB, c.var.user.id)),
);

people.get("/api/v1/mailboxes/:mailboxId/members", async (c) =>
	c.json(await listMembers(c.env.DB, c.var.mailboxRow.id)),
);

people.get("/api/v1/mailboxes/:mailboxId/members/history", async (c) =>
	c.json(await memberHistory(c.env.DB, c.var.mailboxRow.id)),
);

// What the mailbox's owners are told of changes made by someone who was not an owner (#13). Both
// routes are an owner's (`mailbox.manage`): whoever manages the instance without a membership is
// told the mailbox does not exist, and the mark is the session's person's own and nobody else's.

people.get("/api/v1/mailboxes/:mailboxId/manager-changes", async (c) =>
	c.json(await managerChanges(c.env.DB, c.var.mailboxRow.id, c.var.user.id)),
);

people.post("/api/v1/mailboxes/:mailboxId/manager-changes/seen", async (c) => {
	const parsed = SeenBody.safeParse(await c.req.json().catch(() => null));
	const upTo = parsed.success ? seenMark(parsed.data.upTo, new Date()) : null;
	if (upTo === null) return c.json({ error: "Invalid request" }, 400);
	await markManagerChangesSeen(c.env.DB, c.var.mailboxRow.id, c.var.user.id, upTo);
	return c.json(await managerChanges(c.env.DB, c.var.mailboxRow.id, c.var.user.id));
});

/** Add a person by their address. They must already have an account on this instance. */
people.post("/api/v1/mailboxes/:mailboxId/members", async (c) => {
	const parsed = AddMemberBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success || !isMailboxRole(parsed.data.role)) {
		return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	}
	const person = await personByEmail(c.env.DB, parsed.data.email);
	if (person === null)
		return c.json(
			{ error: "No person with that address on this instance", code: "NO_SUCH_PERSON" },
			400,
		);
	const current = await listMembers(c.env.DB, c.var.mailboxRow.id);
	if (current.some((member) => member.userId === person.id)) {
		return c.json({ error: "That person is already a member", code: "ALREADY_MEMBER" }, 409);
	}
	await setMember(c.env.DB, {
		mailboxId: c.var.mailboxRow.id,
		address: c.var.mailboxRow.address,
		userId: person.id,
		role: parsed.data.role,
		actorUserId: c.var.user.id,
		as: capacity(c),
	});
	return c.json(await listMembers(c.env.DB, c.var.mailboxRow.id), 201);
});

people.put("/api/v1/mailboxes/:mailboxId/members/:userId", async (c) => {
	const parsed = MemberBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success || !isMailboxRole(parsed.data.role)) {
		return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	}
	const result = await setMember(c.env.DB, {
		mailboxId: c.var.mailboxRow.id,
		address: c.var.mailboxRow.address,
		userId: c.req.param("userId"),
		role: parsed.data.role,
		actorUserId: c.var.user.id,
		as: capacity(c),
	});
	if (result === "no_such_user") {
		return c.json({ error: "No such person on this instance", code: "NO_SUCH_PERSON" }, 400);
	}
	if (result === "last_owner") {
		return c.json({ error: "A mailbox must keep an owner", code: "LAST_OWNER" }, 409);
	}
	// A changed role is a changed right: the person's open app comes back through the guard.
	await closeLiveOf(c.env, c.var.mailboxRow, c.req.param("userId"));
	return c.json(await listMembers(c.env.DB, c.var.mailboxRow.id));
});

people.delete("/api/v1/mailboxes/:mailboxId/members/:userId", async (c) => {
	const result = await removeMember(c.env.DB, {
		mailboxId: c.var.mailboxRow.id,
		address: c.var.mailboxRow.address,
		userId: c.req.param("userId"),
		actorUserId: c.var.user.id,
		as: capacity(c),
	});
	if (result === "not_a_member") return c.json({ error: "Not found", code: "NOT_FOUND" }, 404);
	if (result === "last_owner") {
		return c.json({ error: "A mailbox must keep an owner", code: "LAST_OWNER" }, 409);
	}
	// The index is written; whatever the person had open on this mailbox is told nothing more.
	await closeLiveOf(c.env, c.var.mailboxRow, c.req.param("userId"));
	return c.body(null, 204);
});
