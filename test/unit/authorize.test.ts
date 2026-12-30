import { describe, expect, it } from "vitest";
import {
	ACTIONS,
	type Action,
	type Actor,
	authorize,
	INSTANCE_ROLES,
	MAILBOX_ROLES,
} from "../../packages/auth/authorize.ts";
import { pathParam } from "../../packages/auth/path-param.ts";
import { ROUTE_TABLE, type RouteRight, rightFor } from "../../packages/auth/route-table.ts";

const actor = (instanceRole: Actor["instanceRole"], mailboxRole: Actor["mailboxRole"]): Actor => ({
	userId: "u1",
	instanceRole,
	mailboxRole,
});
const MAILBOX_ACTIONS: Action[] = [
	"mailbox.read",
	"mailbox.write",
	"mailbox.send",
	"mailbox.manage",
];

describe("authorize", () => {
	it("managing is not reading: no instance role opens a mailbox without a membership", () => {
		for (const role of INSTANCE_ROLES) {
			for (const action of MAILBOX_ACTIONS) {
				expect(authorize(actor(role, null), action), `${role} ${action}`).toBe("not_found");
			}
		}
	});

	it("gives each membership exactly its rights", () => {
		const expected: Record<string, Action[]> = {
			owner: ["mailbox.read", "mailbox.write", "mailbox.send", "mailbox.manage"],
			sender: ["mailbox.read", "mailbox.write", "mailbox.send"],
			reader: ["mailbox.read"],
		};
		for (const role of MAILBOX_ROLES) {
			for (const action of MAILBOX_ACTIONS) {
				const want = expected[role]?.includes(action) ? "allow" : "forbidden";
				expect(authorize(actor("member", role), action), `${role} ${action}`).toBe(want);
			}
		}
	});

	it("lets whoever manages the instance see and change members without a membership, and nothing else", () => {
		for (const role of ["owner", "admin"] as const) {
			expect(authorize(actor(role, null), "mailbox.members.read")).toBe("allow");
			expect(authorize(actor(role, null), "mailbox.members.manage")).toBe("allow");
			for (const action of MAILBOX_ACTIONS) {
				expect(authorize(actor(role, null), action), `${role} ${action}`).toBe("not_found");
			}
		}
		expect(authorize(actor("member", null), "mailbox.members.read")).toBe("not_found");
		expect(authorize(actor("member", null), "mailbox.members.manage")).toBe("not_found");
	});

	it("lets every member see the members, and only an owner of the mailbox change them", () => {
		for (const role of MAILBOX_ROLES) {
			expect(authorize(actor("member", role), "mailbox.members.read")).toBe("allow");
			expect(authorize(actor("member", role), "mailbox.members.manage")).toBe(
				role === "owner" ? "allow" : "forbidden",
			);
		}
	});

	it("a membership is not changed by the instance role", () => {
		expect(authorize(actor("owner", "reader"), "mailbox.send")).toBe("forbidden");
		expect(authorize(actor("admin", "reader"), "mailbox.manage")).toBe("forbidden");
	});

	it("lets owners and administrators manage the instance, and nobody else", () => {
		expect(authorize(actor("owner", null), "instance.manage")).toBe("allow");
		expect(authorize(actor("admin", null), "instance.manage")).toBe("allow");
		expect(authorize(actor("member", "owner"), "instance.manage")).toBe("forbidden");
	});

	it("allows the session right to anyone signed in", () => {
		for (const role of INSTANCE_ROLES)
			expect(authorize(actor(role, null), "session")).toBe("allow");
	});

	it("knows every action", () => {
		for (const action of ACTIONS) {
			expect(["allow", "forbidden", "not_found"]).toContain(
				authorize(actor("member", "reader"), action),
			);
		}
	});
});

describe("route table", () => {
	/**
	 * Every route with its right and its flags, written out. A change to who may call a route is
	 * a change to this list, made on purpose; moving the code that holds the table or the rights
	 * leaves it as it is.
	 */
	it("keeps every route with its right and its flags", () => {
		const written = ROUTE_TABLE.map((r) =>
			[
				r.method,
				r.path,
				r.right,
				...(["fresh", "upgrade", "sensitive", "form"] as const).filter((f) => r[f]),
				...(r.limit === undefined ? [] : [`limit:${r.limit}`]),
			].join(" "),
		);
		expect(written).toEqual([
			"ALL /api/auth/* public",
			"GET /api/health public limit:status",
			"GET /api/setup/status public limit:status",
			"POST /api/setup/owner public limit:setup",
			"GET /api/invitations/:token public limit:invitation",
			"POST /api/invitations/:token/accept public limit:invitation",
			"GET /api/recovery/:token public limit:recovery",
			"POST /api/recovery/:token public limit:recovery",
			"POST /api/setup/recovery public limit:setup",
			// ADR-0042, decisions 9 and 10.
			"POST /api/reset/request public limit:reset",
			"POST /api/reset/check public limit:reset",
			"POST /api/reset/use public limit:reset",
			"GET /api/v1/me session",
			"PUT /api/v1/me/name session",
			"GET /api/v1/me/choices session",
			"PUT /api/v1/me/choices session",
			"GET /api/v1/me/templates session",
			"GET /api/v1/me/templates/:templateId session",
			"POST /api/v1/me/templates session",
			"PUT /api/v1/me/templates/:templateId session",
			"DELETE /api/v1/me/templates/:templateId session",
			// ADR-0042, decision 6.
			"PUT /api/v1/me/recovery-address session fresh",
			"DELETE /api/v1/me/recovery-address session fresh",
			"POST /api/v1/me/recovery-address/proof session",
			"GET /api/v1/config session",
			"GET /api/v1/mailboxes session",
			"POST /api/v1/mailboxes instance.manage",
			"GET /api/v1/registry/mailboxes instance.manage",
			// A mailbox's addresses (ADR-0036, decision 7): the instance's to give, with fresh proof.
			"GET /api/v1/registry/mailboxes/:mailbox/addresses instance.manage",
			"POST /api/v1/registry/mailboxes/:mailbox/addresses instance.manage fresh",
			"DELETE /api/v1/registry/mailboxes/:mailbox/addresses instance.manage fresh",
			"GET /api/v1/keys session",
			"POST /api/v1/keys session fresh",
			"DELETE /api/v1/keys/:keyId session",
			"GET /api/v1/users instance.manage",
			"GET /api/v1/users/:userId/mailboxes instance.manage",
			"POST /api/v1/users/:userId/recovery instance.manage fresh",
			"GET /api/v1/invitations instance.manage",
			"POST /api/v1/invitations instance.manage fresh",
			"DELETE /api/v1/invitations/:invitationId instance.manage",
			"POST /api/v1/audit instance.manage",
			// ADR-0019: the instance's figures, for whoever manages it.
			"GET /api/v1/instance/figures instance.manage",
			// The limit of a mailbox's size, the instance's setting (ADR-0027, decision 4).
			"GET /api/v1/instance/storage-limit instance.manage",
			"PUT /api/v1/instance/storage-limit instance.manage fresh",
			"GET /api/v1/mailboxes/:mailboxId mailbox.read",
			"PUT /api/v1/mailboxes/:mailboxId mailbox.manage sensitive",
			"DELETE /api/v1/mailboxes/:mailboxId mailbox.manage fresh",
			// The export of a mailbox (ADR-0032): an owner's, asked for and taken with fresh proof.
			"POST /api/v1/mailboxes/:mailboxId/exports mailbox.manage fresh",
			"GET /api/v1/mailboxes/:mailboxId/exports mailbox.manage",
			"DELETE /api/v1/mailboxes/:mailboxId/exports/:exportId mailbox.manage",
			"POST /api/v1/mailboxes/:mailboxId/exports/:exportId/download mailbox.manage fresh form",
			"GET /api/v1/mailboxes/:mailboxId/live mailbox.read upgrade",
			// ADR-0019: a mailbox's own figures, for its members.
			"GET /api/v1/mailboxes/:mailboxId/figures mailbox.read",
			// How full the mailbox is, to its members (ADR-0027, decision 10).
			"GET /api/v1/mailboxes/:mailboxId/storage mailbox.read",
			"GET /api/v1/mailboxes/:mailboxId/members mailbox.members.read",
			"GET /api/v1/mailboxes/:mailboxId/members/history mailbox.members.manage",
			"POST /api/v1/mailboxes/:mailboxId/members mailbox.members.manage fresh",
			"PUT /api/v1/mailboxes/:mailboxId/members/:userId mailbox.members.manage fresh",
			"DELETE /api/v1/mailboxes/:mailboxId/members/:userId mailbox.members.manage fresh",
			"GET /api/v1/mailboxes/:mailboxId/manager-changes mailbox.manage",
			"POST /api/v1/mailboxes/:mailboxId/manager-changes/seen mailbox.manage",
			"GET /api/v1/mailboxes/:mailboxId/emails mailbox.read",
			"POST /api/v1/mailboxes/:mailboxId/emails mailbox.send",
			"POST /api/v1/mailboxes/:mailboxId/drafts mailbox.write",
			"PUT /api/v1/mailboxes/:mailboxId/drafts/:draftId mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/drafts/:draftId/attachments mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/drafts/:draftId/attachments/copy mailbox.write",
			"PUT /api/v1/mailboxes/:mailboxId/drafts/:draftId/attachments/:attachmentId mailbox.write",
			"DELETE /api/v1/mailboxes/:mailboxId/drafts/:draftId/attachments/:attachmentId mailbox.write",
			"GET /api/v1/mailboxes/:mailboxId/emails/:id mailbox.read",
			"PUT /api/v1/mailboxes/:mailboxId/emails/:id mailbox.write",
			"DELETE /api/v1/mailboxes/:mailboxId/emails/:id mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/emails/:id/move mailbox.write",
			// Snooze and mute (ADR-0010, decision 9): the mailbox's, as moving is.
			"POST /api/v1/mailboxes/:mailboxId/emails/:emailId/snooze mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/emails/:emailId/unsnooze mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/emails/:emailId/mute mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/emails/:emailId/unmute mailbox.write",
			// Reporting phishing (ADR-0034, decision 7): reporting moves to Spam, as moving does;
			// taking the mark off is an owner's.
			"POST /api/v1/mailboxes/:mailboxId/emails/:emailId/phishing mailbox.write",
			"DELETE /api/v1/mailboxes/:mailboxId/emails/:emailId/phishing mailbox.manage",
			"POST /api/v1/mailboxes/:mailboxId/emails/:id/reply mailbox.send",
			"POST /api/v1/mailboxes/:mailboxId/emails/:id/forward mailbox.send",
			"POST /api/v1/mailboxes/:mailboxId/emails/:id/unsend mailbox.send",
			"POST /api/v1/mailboxes/:mailboxId/emails/:id/reschedule mailbox.send",
			"GET /api/v1/mailboxes/:mailboxId/emails/:emailId/attachments/:attachmentId mailbox.read",
			"POST /api/v1/mailboxes/:mailboxId/emails/:emailId/attachments/:attachmentId/download mailbox.read",
			"GET /api/v1/mailboxes/:mailboxId/emails/:id/original mailbox.read",
			"POST /api/v1/mailboxes/:mailboxId/emails/:id/original/download mailbox.read",
			"GET /api/v1/mailboxes/:mailboxId/emails/:id/thread mailbox.read",
			"POST /api/v1/mailboxes/:mailboxId/emails/:id/thread/read mailbox.write",
			"GET /api/v1/mailboxes/:mailboxId/folders mailbox.read",
			// Mail that has arrived and waits to be filed (ADR-0030): a count, for whoever reads.
			"GET /api/v1/mailboxes/:mailboxId/arrivals mailbox.read",
			"POST /api/v1/mailboxes/:mailboxId/folders/:folderId/empty mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/bulk mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/bulk/:deedId/run mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/bulk/:deedId/undo mailbox.write",
			"GET /api/v1/mailboxes/:mailboxId/labels mailbox.read",
			"POST /api/v1/mailboxes/:mailboxId/labels mailbox.write",
			"PUT /api/v1/mailboxes/:mailboxId/labels/:labelId mailbox.write",
			"DELETE /api/v1/mailboxes/:mailboxId/labels/:labelId mailbox.write",
			"PUT /api/v1/mailboxes/:mailboxId/emails/:emailId/labels mailbox.write",
			"POST /api/v1/mailboxes/:mailboxId/search mailbox.read",
			"POST /api/v1/mailboxes/:mailboxId/known-addresses mailbox.write",
			"DELETE /api/v1/mailboxes/:mailboxId/known-addresses/:knownId mailbox.write",
			"DELETE /api/v1/mailboxes/:mailboxId/known-addresses mailbox.manage",
			"GET /api/v1/mailboxes/:mailboxId/rules mailbox.read",
			"PUT /api/v1/mailboxes/:mailboxId/rules mailbox.manage",
			"POST /api/v1/mailboxes/:mailboxId/blocked-senders mailbox.manage",
			"DELETE /api/v1/mailboxes/:mailboxId/blocked-senders mailbox.manage",
			"GET /api/v1/mailboxes/:mailboxId/auto-reply mailbox.read",
			"PUT /api/v1/mailboxes/:mailboxId/auto-reply mailbox.manage fresh",
			"GET /api/v1/mailboxes/:mailboxId/image-senders mailbox.read",
			"POST /api/v1/mailboxes/:mailboxId/image-senders mailbox.manage",
			"DELETE /api/v1/mailboxes/:mailboxId/image-senders mailbox.manage",
			"GET /api/v1/mailboxes/:mailboxId/trusted-senders mailbox.read",
			"POST /api/v1/mailboxes/:mailboxId/trusted-senders mailbox.manage",
			"DELETE /api/v1/mailboxes/:mailboxId/trusted-senders mailbox.manage",
		]);
	});

	it("knows no action that is not written down", () => {
		// @ts-expect-error: an action that is not in the list is not an action.
		const unknown: Action = "mailbox.everything";
		expect(ACTIONS).not.toContain(unknown);
		// @ts-expect-error: nor is a right a route can name.
		const right: RouteRight = "instance.everything";
		expect(["public", ...ACTIONS]).not.toContain(right);
	});

	it("has no duplicate entry", () => {
		const keys = ROUTE_TABLE.map((r) => `${r.method} ${r.path}`);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it("names a known right for every entry", () => {
		for (const route of ROUTE_TABLE) expect(["public", ...ACTIONS]).toContain(route.right);
	});

	it("keeps the public set small and explicit", () => {
		expect(
			ROUTE_TABLE.filter((r) => r.right === "public").map((r) => `${r.method} ${r.path}`),
		).toEqual([
			"ALL /api/auth/*",
			"GET /api/health",
			"GET /api/setup/status",
			"POST /api/setup/owner",
			"GET /api/invitations/:token",
			"POST /api/invitations/:token/accept",
			"GET /api/recovery/:token",
			"POST /api/recovery/:token",
			"POST /api/setup/recovery",
			"POST /api/reset/request",
			"POST /api/reset/check",
			"POST /api/reset/use",
		]);
	});

	it("limits every public route but Better Auth's, which limits its own, and no other route", () => {
		const limited = ROUTE_TABLE.filter((r) => r.limit !== undefined);
		expect(limited.every((r) => r.right === "public")).toBe(true);
		expect(
			ROUTE_TABLE.filter((r) => r.right === "public" && r.limit === undefined).map(
				(r) => `${r.method} ${r.path}`,
			),
		).toEqual(["ALL /api/auth/*"]);
	});

	it("gives every mailbox route a mailbox right", () => {
		for (const route of ROUTE_TABLE.filter((r) => r.path.includes(":mailboxId"))) {
			expect(route.right.startsWith("mailbox."), `${route.method} ${route.path}`).toBe(true);
		}
	});

	it("needs a right stronger than reading for every route that changes a mailbox", () => {
		// Three POSTs change nothing: a search, whose words are in its body so that no URL carries
		// them (ADR-0049); one downloads an attachment the reader acknowledged, the
		// other the original of a message (ADR-0015, decisions 15 and 20). Each is a POST so that
		// only the app's own origin can make it, and a reader may read what the message holds.
		const READS_BY_POST = [
			`POST ${"/api/v1/mailboxes/:mailboxId"}/emails/:emailId/attachments/:attachmentId/download`,
			`POST ${"/api/v1/mailboxes/:mailboxId"}/emails/:id/original/download`,
			`POST ${"/api/v1/mailboxes/:mailboxId"}/search`,
		];
		const changing = ROUTE_TABLE.filter((r) => r.path.includes(":mailboxId") && r.method !== "GET");
		for (const route of changing) {
			const name = `${route.method} ${route.path}`;
			if (READS_BY_POST.includes(name)) expect(route.right, name).toBe("mailbox.read");
			else expect(route.right, name).not.toBe("mailbox.read");
		}
		expect(changing.filter((r) => r.right === "mailbox.read")).toHaveLength(READS_BY_POST.length);
	});

	it("does not know an unlisted route", () => {
		expect(rightFor("GET", "/api/v1/everything")).toBeUndefined();
		expect(rightFor("DELETE", "/api/v1/me")).toBeUndefined();
	});
});

describe("pathParam", () => {
	const pattern = "/api/v1/mailboxes/:mailboxId/emails/:id";

	it("reads a parameter by its position in the pattern", () => {
		expect(pathParam(pattern, "/api/v1/mailboxes/hello%40example.com/emails/42", "mailboxId")).toBe(
			"hello@example.com",
		);
		expect(pathParam(pattern, "/api/v1/mailboxes/a/emails/42", "id")).toBe("42");
	});

	it("returns nothing for a missing parameter or a malformed escape", () => {
		expect(pathParam(pattern, "/api/v1/mailboxes/a/emails/42", "threadId")).toBeUndefined();
		expect(pathParam(pattern, "/api/v1/mailboxes/%E0%A4%A/emails/42", "mailboxId")).toBeUndefined();
		expect(pathParam(pattern, "/api/v1", "mailboxId")).toBeUndefined();
	});
});
