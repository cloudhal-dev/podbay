/**
 * Tier 0: what a row of the audit log says when it is read (#11).
 *
 * - every kind a writer puts in the log is a kind the reader knows, and no other: a writer
 *   added without its kind is found here, before its rows go unread;
 * - a row's `detail` is read by its kind, from the form its writer gives it, and only the
 *   fields `apps/podbay/shared/audit.ts` names leave: a field added to a detail, an address, a search or a
 *   token in it, and a detail not of its form give nothing;
 * - the request's values are taken as they are written, with a cap on how many rows.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AUDIT_KINDS, AUDIT_PAGE } from "../../apps/podbay/shared/audit.ts";
import {
	cursorOf,
	MAILBOX_KINDS,
	projectDetail,
	readAuditQuery,
} from "../../apps/podbay/workers/lib/audit.ts";
import { membershipDetail } from "../../packages/auth/people.ts";

/** Every source file of the Worker side that is not a test. */
function workerSources(): string[] {
	return [
		"apps/podbay/workers",
		"packages/auth",
		"modules/mail/worker",
		"modules/mail/shared",
	].flatMap((root) =>
		readdirSync(root, { recursive: true, encoding: "utf8" })
			.filter((name) => name.endsWith(".ts"))
			.map((name) => `${root}/${name}`),
	);
}

describe("the kinds of row", () => {
	it("are exactly the kinds the writers write", () => {
		const written = new Set<string>();
		let writers = 0;
		for (const file of workerSources()) {
			const source = readFileSync(file, "utf8");
			const writes = /insert into "audit"|writeAudit\(|auditStatement\(|recordDeed\(/.test(source);
			if (!writes) continue;
			writers += 1;
			for (const insert of source.matchAll(/insert into "audit"[^`]*`/g)) {
				for (const kind of insert[0].matchAll(/'([a-z_]+\.[a-z_]+)'/g)) written.add(kind[1] ?? "");
			}
			for (const kind of source.matchAll(/action: "([a-z_]+\.[a-z_]+)"/g)) {
				written.add(kind[1] ?? "");
			}
			for (const kind of source.matchAll(/recordDeed\(c, "([a-z_]+\.[a-z_]+)"/g)) {
				written.add(kind[1] ?? "");
			}
		}
		// The shell's store, people, keys and recovery; mail's rules, known addresses and bulk.
		expect(writers).toBeGreaterThanOrEqual(7);
		// The member history reads two kinds back; they are written by people.ts as well.
		expect([...written].sort()).toEqual([...AUDIT_KINDS].sort());
	});

	it("whose target is a mailbox are what the mailbox filter looks among", () => {
		expect(MAILBOX_KINDS).toEqual(
			AUDIT_KINDS.filter((kind) => kind.startsWith("mailbox.") || kind.startsWith("membership.")),
		);
	});
});

describe("what a detail gives", () => {
	const person = { id: "user-2", name: "Bo", email: "bo@example.com" };
	const people = new Map([[person.id, person]]);

	it("reads each writer's form", () => {
		expect(projectDetail("mailbox.created", "owner: creator")).toEqual({ forAnother: false });
		expect(projectDetail("mailbox.created", "owner: another user")).toEqual({ forAnother: true });
		expect(projectDetail("invitation.created", "role: admin")).toEqual({ role: "admin" });
		expect(projectDetail("key.created", "access: read, mailboxes: 2")).toEqual({ access: "read" });
		expect(projectDetail("recovery.issued", "by: operator")).toEqual({ byOperator: true });
		expect(projectDetail("recovery.issued", "by: person")).toEqual({ byOperator: false });
		expect(
			projectDetail(
				"membership.set",
				membershipDetail({
					userId: "user-2",
					actorUserId: "user-1",
					role: "sender",
					as: "manager",
				}),
				people,
			),
		).toEqual({ person, self: false, asManager: true, role: "sender" });
		expect(
			projectDetail(
				"membership.removed",
				membershipDetail({ userId: "user-1", actorUserId: "user-1", as: "owner" }),
			),
		).toEqual({ person: { id: "user-1", name: null, email: null }, self: true, asManager: false });
		expect(projectDetail("mailbox.sender_blocked", JSON.stringify({ kind: "domain" }))).toEqual({
			sender: "domain",
		});
		expect(
			projectDetail(
				"mailbox.auto_reply_changed",
				JSON.stringify({ was: false, enabled: true, from: "2026-01-01", until: null }),
			),
		).toEqual({ enabled: true });
		expect(
			projectDetail(
				"mailbox.bulk",
				JSON.stringify({
					deed: "deed_1",
					change: { move: "trash", labels: { add: ["lbl_1"] } },
					conversations: 4,
					messages: 9,
				}),
			),
		).toEqual({ conversations: 4 });
		for (const kind of [
			"setup.owner_created",
			"mailbox.settings_updated",
			"mailbox.deleted",
			"invitation.revoked",
			"invitation.accepted",
			"key.revoked",
			"recovery.used",
		] as const) {
			expect(projectDetail(kind, null), kind).toEqual({});
		}
		expect(projectDetail("mailbox.rules_changed", JSON.stringify({ before: 1, after: 2 }))).toEqual(
			{},
		);
		expect(
			projectDetail("mailbox.known_addresses_forgotten", JSON.stringify({ forgotten: 3 })),
		).toEqual({});
		// An address given or taken (ADR-0036): an address of the instance, and whether it was
		// another mailbox's; nothing of a detail that is not of that form.
		expect(projectDetail("mailbox.address_added", "address: help@example.com")).toEqual({
			address: "help@example.com",
			wasAnothers: false,
		});
		expect(
			projectDetail("mailbox.address_added", "address: help@example.com, was: another mailbox"),
		).toEqual({ address: "help@example.com", wasAnothers: true });
		expect(projectDetail("mailbox.address_removed", "address: help@example.com")).toEqual({
			address: "help@example.com",
		});
		// The capacity it was changed in is read by the owners' notice, not given by the log.
		expect(
			projectDetail(
				"mailbox.address_added",
				"address: help@example.com, was: another mailbox, as: manager",
			),
		).toEqual({ address: "help@example.com", wasAnothers: true });
		expect(
			projectDetail("mailbox.address_removed", "address: help@example.com, as: owner"),
		).toEqual({ address: "help@example.com" });
		for (const planted of [
			"address: help@example.com, token: pbk_secret",
			"address: <script>@example.com",
			"address: help@example.com\nsecret",
			"help@example.com",
		]) {
			expect(projectDetail("mailbox.address_added", planted), planted).toEqual({});
		}
	});

	it("gives nothing a writer might add, and nothing from a detail that is not of its form", () => {
		const planted = "PLANTED ada@sender.test pbk_secret";
		const tried: [Parameters<typeof projectDetail>[0], string][] = [
			["mailbox.bulk", JSON.stringify({ conversations: 1, filter: planted })],
			["mailbox.bulk", JSON.stringify({ conversations: planted })],
			["mailbox.auto_reply_changed", JSON.stringify({ enabled: planted, textBody: planted })],
			["mailbox.sender_blocked", JSON.stringify({ kind: planted, sender: planted })],
			["mailbox.rules_changed", JSON.stringify({ condition: planted })],
			["mailbox.known_addresses_forgotten", JSON.stringify({ address: planted })],
			["key.created", `access: write, mailboxes: 1, token: ${planted}`],
			["invitation.created", `role: ${planted}`],
			["recovery.issued", `by: ${planted}`],
			["mailbox.created", planted],
			["membership.set", `user: user-2, role: owner, as: owner, note: ${planted}`],
			["setup.owner_created", planted],
			["recovery.used", planted],
		];
		for (const [kind, detail] of tried) {
			expect(JSON.stringify(projectDetail(kind, detail, people)), kind).not.toContain("PLANTED");
		}
		expect(projectDetail("mailbox.bulk", "not json")).toEqual({});
		expect(projectDetail("mailbox.bulk", JSON.stringify([1]))).toEqual({});
	});
});

describe("a request", () => {
	const read = readAuditQuery;

	it("takes its values as they are written, an address in lower case", () => {
		expect(read({})).toEqual({ limit: AUDIT_PAGE });
		const asked = {
			actor: "' or 1=1",
			mailbox: "Desk@Example.com",
			action: "key.created",
			limit: 5,
		};
		expect(read(asked)).toEqual({ ...asked, mailbox: "desk@example.com" });
	});

	it("pages after the cursor of a row, and refuses any other", () => {
		const row = { at: "2026-11-29T10:00:00.000Z", id: "0f8fad5b-d9cb-469f-a165-70867728950e" };
		expect(read({ before: cursorOf(row) })).toEqual({ before: row, limit: AUDIT_PAGE });
		for (const before of [
			"",
			row.at,
			`${row.at}_`,
			`${row.at}-${row.id}`,
			`${row.at}_${row.id.toUpperCase()}`,
			`2026-11-29 10:00:00_${row.id}`,
		]) {
			expect(read({ before }), before).toBe("invalid");
		}
	});

	it("answers at most a page, and refuses a value out of its form", () => {
		expect(read({ limit: AUDIT_PAGE })).toEqual({ limit: AUDIT_PAGE });
		for (const asked of [
			{ limit: AUDIT_PAGE + 1 },
			{ limit: 0 },
			{ limit: 1.5 },
			{ limit: "5" },
			{ action: "key" },
			{ action: "" },
			{ mailbox: "" },
			{ mailbox: ["desk@example.com"] },
			{ actor: "" },
			{ page: 2 },
			[],
			null,
			"actor",
		]) {
			expect(read(asked), JSON.stringify(asked)).toBe("invalid");
		}
	});
});
