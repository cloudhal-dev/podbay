// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { parseMembershipDetail } from "@podbay/auth/people";
import { parseStorageLimit } from "@podbay/contract/storage-limit";
/**
 * Reading the instance's audit log (#11), for whoever manages the instance.
 *
 * A row is answered as a projection, never as it is stored (`apps/podbay/shared/audit.ts`): its kind says
 * what its target is and which fields of its `detail` are read, each checked for its type, and
 * nothing else of it leaves. Every writer was read when this was written, and none puts a
 * secret or a word of mail in a row; the projection keeps it that way for a writer added later.
 *
 * Every filter is an exact match on a bound value: nothing from the request becomes SQL text, a
 * pattern or a name. The page is newest first, by `at` and then `id`, and the next one starts
 * after a cursor made of the last row's two.
 */
import {
	AUDIT_KINDS,
	AUDIT_PAGE,
	type AuditDetail,
	type AuditKind,
	type AuditPage,
	type AuditPerson,
	type AuditRow,
	type AuditTarget,
	isAuditKind,
} from "../../shared/audit";

/** What the `target` column of each kind holds. */
const TARGET_OF: Record<AuditKind, AuditTarget["kind"] | null> = {
	"setup.owner_created": "person",
	"mailbox.created": "mailbox",
	"mailbox.settings_updated": "mailbox",
	"mailbox.deleted": "mailbox",
	"invitation.created": "invitation",
	"invitation.revoked": "invitation",
	"invitation.accepted": "invitation",
	"membership.set": "mailbox",
	"membership.removed": "mailbox",
	"key.created": "key",
	"key.revoked": "key",
	"recovery.issued": "person",
	"recovery.used": "person",
	"recovery_address.set": "person",
	"recovery_address.proven": "person",
	"recovery_address.removed": "person",
	"reset.sent": "person",
	"reset.used": "person",
	"person.renamed": "person",
	"instance.storage_limit_changed": null,
	"mailbox.known_addresses_forgotten": "mailbox",
	"mailbox.rules_changed": "mailbox",
	"mailbox.sender_blocked": "mailbox",
	"mailbox.sender_unblocked": "mailbox",
	"mailbox.auto_reply_changed": "mailbox",
	"mailbox.image_sender_added": "mailbox",
	"mailbox.image_sender_removed": "mailbox",
	"mailbox.phishing_reported": "mailbox",
	"mailbox.phishing_cleared": "mailbox",
	"mailbox.bulk": "mailbox",
	"mailbox.bulk_undone": "mailbox",
	"mailbox.address_added": "mailbox",
	"mailbox.address_removed": "mailbox",
	"mailbox.export_started": "mailbox",
	"mailbox.export_finished": "mailbox",
	"mailbox.export_failed": "mailbox",
	"mailbox.export_downloaded": "mailbox",
	"mailbox.export_deleted": "mailbox",
	"mailbox.export_expired": "mailbox",
};

/** The detail of an address row, as its writer gives it (ADR-0036; mail's `lib/addresses.ts`). */
const ADDRESS_DETAIL =
	/^address: ([a-z0-9][a-z0-9._%-]{0,63}@[a-z0-9.-]{1,253})(, was: another mailbox)?(?:, as: (?:owner|manager))?$/;

/** The kinds whose target is a mailbox's address: what the mailbox filter looks among. */
export const MAILBOX_KINDS: readonly AuditKind[] = AUDIT_KINDS.filter(
	(kind) => TARGET_OF[kind] === "mailbox",
);

export interface AuditQuery {
	/** Who did it: an account's id. */
	readonly actor?: string;
	/** Which mailbox it was about: its address. */
	readonly mailbox?: string;
	readonly action?: AuditKind;
	/** Older than this row: the `next` of an earlier page. */
	readonly before?: { readonly at: string; readonly id: string };
	readonly limit: number;
}

export type AuditQueryRefusal = "invalid";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The cursor of a row: its time and its id. */
export function cursorOf(row: { readonly at: string; readonly id: string }): string {
	return `${row.at}_${row.id}`;
}

function readCursor(text: string): { at: string; id: string } | null {
	const at = text.slice(0, 24);
	const id = text.slice(25);
	return text[24] === "_" && ISO.test(at) && UUID.test(id) ? { at, id } : null;
}

/**
 * The query a request asks for, or `invalid`. A value is taken as it is written, except that an
 * address is compared in lower case as the index keeps it; one that is empty, too long, given
 * twice or not of its form refuses the request.
 */
export function readAuditQuery(params: URLSearchParams): AuditQuery | AuditQueryRefusal {
	const known = new Set(["actor", "mailbox", "action", "before", "limit"]);
	for (const name of params.keys()) {
		if (!known.has(name) || params.getAll(name).length > 1) return "invalid";
	}
	const actor = params.get("actor");
	const mailbox = params.get("mailbox");
	const action = params.get("action");
	const before = params.get("before");
	const limit = params.get("limit");
	if (actor !== null && (actor.length === 0 || actor.length > 100)) return "invalid";
	if (mailbox !== null && (mailbox.length === 0 || mailbox.length > 320)) return "invalid";
	if (action !== null && !isAuditKind(action)) return "invalid";
	const cursor = before === null ? null : readCursor(before);
	if (before !== null && cursor === null) return "invalid";
	let count = AUDIT_PAGE;
	if (limit !== null) {
		if (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > AUDIT_PAGE) return "invalid";
		count = Number(limit);
	}
	return {
		...(actor === null ? {} : { actor }),
		...(mailbox === null ? {} : { mailbox: mailbox.toLowerCase() }),
		...(action === null ? {} : { action }),
		...(cursor === null ? {} : { before: cursor }),
		limit: count,
	};
}

/** A value of an object read from a `detail`, or undefined. */
function field(value: unknown, name: string): unknown {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)[name]
		: undefined;
}

function json(text: string | null): unknown {
	if (text === null) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

function count(value: unknown): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/**
 * What a row's `detail` says, for its kind: only the fields `AuditDetail` names, each read from
 * the form its writer gives it and checked. Anything else in the text is not read. `people`
 * names the accounts a membership row is about.
 */
export function projectDetail(
	action: AuditKind,
	detail: string | null,
	people: ReadonlyMap<string, AuditPerson> = new Map(),
): AuditDetail {
	switch (action) {
		case "mailbox.created":
			return detail === "owner: another user"
				? { forAnother: true }
				: detail === "owner: creator"
					? { forAnother: false }
					: {};
		case "invitation.created":
			return detail === "role: admin"
				? { role: "admin" }
				: detail === "role: member"
					? { role: "member" }
					: {};
		case "membership.set":
		case "membership.removed": {
			const parsed = parseMembershipDetail(detail);
			if (parsed === null) return {};
			return {
				person: people.get(parsed.userId) ?? { id: parsed.userId, name: null, email: null },
				self: parsed.self,
				asManager: parsed.as === "manager",
				...(action === "membership.set" && parsed.role !== null ? { role: parsed.role } : {}),
			};
		}
		case "key.created": {
			const access = /^access: (read|write), mailboxes: \d+$/.exec(detail ?? "")?.[1];
			return access === "read" || access === "write" ? { access } : {};
		}
		case "recovery.issued":
			return detail === "by: operator"
				? { byOperator: true }
				: detail === "by: person"
					? { byOperator: false }
					: {};
		case "mailbox.sender_blocked":
		case "mailbox.sender_unblocked": {
			const kind = field(json(detail), "kind");
			return kind === "address" || kind === "domain" ? { sender: kind } : {};
		}
		case "mailbox.auto_reply_changed": {
			const parsed = json(detail);
			const enabled = field(parsed, "enabled");
			const knownOnly = field(parsed, "knownOnly");
			return {
				...(typeof enabled === "boolean" ? { enabled } : {}),
				...(typeof knownOnly === "boolean" ? { knownOnly } : {}),
			};
		}
		case "instance.storage_limit_changed": {
			const limit = parseStorageLimit(field(json(detail), "limit"));
			return limit === null ? {} : { storageLimit: limit };
		}
		case "mailbox.bulk":
		case "mailbox.bulk_undone": {
			const conversations = count(field(json(detail), "conversations"));
			return conversations === undefined ? {} : { conversations };
		}
		case "mailbox.address_added":
		case "mailbox.address_removed": {
			const found = ADDRESS_DETAIL.exec(detail ?? "");
			if (found === null || found[1] === undefined) return {};
			return {
				address: found[1],
				...(action === "mailbox.address_added" ? { wasAnothers: found[2] !== undefined } : {}),
			};
		}
		case "mailbox.export_started":
		case "mailbox.export_finished":
		case "mailbox.export_failed":
		case "mailbox.export_downloaded":
		case "mailbox.export_deleted":
		case "mailbox.export_expired": {
			const parsed = json(detail);
			const messages = count(field(parsed, "messages"));
			const size = count(field(parsed, "size"));
			return {
				...(messages === undefined ? {} : { messages }),
				...(size === undefined ? {} : { size }),
			};
		}
		case "mailbox.deleted": {
			// What went (ADR-0032, decision 15), in totals: each count is checked, nothing else read.
			const parsed = json(detail);
			const sum = (value: unknown): number | undefined => {
				if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
				let total = 0;
				for (const one of Object.values(value)) {
					const n = count(one);
					if (n === undefined) return undefined;
					total += n;
				}
				return total;
			};
			const rows = sum(field(parsed, "rows"));
			const objects = sum(field(parsed, "objects"));
			const memberships = count(field(field(parsed, "index"), "memberships"));
			return rows === undefined || objects === undefined || memberships === undefined
				? {}
				: { removed: { rows, objects, memberships } };
		}
		default:
			// The other kinds say nothing beyond their kind and their target.
			return {};
	}
}

interface RawRow {
	id: string;
	at: string;
	actor_user_id: string | null;
	actor_name: string | null;
	actor_email: string | null;
	action: string;
	target: string | null;
	detail: string | null;
}

/** The ids a page names whose account or invitation is looked up. */
function namedIds(rows: readonly RawRow[]): { people: string[]; invitations: string[] } {
	const people = new Set<string>();
	const invitations = new Set<string>();
	for (const row of rows) {
		if (!isAuditKind(row.action) || row.target === null) continue;
		const kind = TARGET_OF[row.action];
		if (kind === "person") people.add(row.target);
		if (kind === "invitation") invitations.add(row.target);
		if (row.action === "membership.set" || row.action === "membership.removed") {
			const parsed = parseMembershipDetail(row.detail);
			if (parsed !== null) people.add(parsed.userId);
		}
	}
	return { people: [...people], invitations: [...invitations] };
}

function targetOf(
	action: AuditKind,
	target: string | null,
	people: ReadonlyMap<string, AuditPerson>,
	invitations: ReadonlyMap<string, string>,
): AuditTarget | null {
	const kind = TARGET_OF[action];
	if (kind === null || target === null) return null;
	switch (kind) {
		case "mailbox":
			return { kind, address: target };
		case "person":
			return { kind, person: people.get(target) ?? { id: target, name: null, email: null } };
		case "invitation":
			return { kind, email: invitations.get(target) ?? null };
		case "key":
			// The key's id and name stay with its owner's list of keys.
			return { kind };
	}
}

/** One page of the log, newest first. */
export async function readAudit(db: D1Database, query: AuditQuery): Promise<AuditPage> {
	const result = await db
		.prepare(
			`select a."id", a."at", a."actor_user_id", u."name" as "actor_name", u."email" as "actor_email",
			        a."action", a."target", a."detail"
			 from "audit" a left join "user" u on u."id" = a."actor_user_id"
			 where a."action" in (select "value" from json_each(?1))
			   and (?2 is null or a."actor_user_id" = ?2)
			   and (?3 is null or (a."target" = ?3 and a."action" in (select "value" from json_each(?4))))
			   and (?5 is null or a."action" = ?5)
			   and (?6 is null or a."at" < ?6 or (a."at" = ?6 and a."id" < ?7))
			 order by a."at" desc, a."id" desc
			 limit ?8`,
		)
		.bind(
			JSON.stringify(AUDIT_KINDS),
			query.actor ?? null,
			query.mailbox ?? null,
			JSON.stringify(MAILBOX_KINDS),
			query.action ?? null,
			query.before?.at ?? null,
			query.before?.id ?? null,
			query.limit + 1,
		)
		.all<RawRow>();
	const more = result.results.length > query.limit;
	const raw = result.results.slice(0, query.limit);

	const named = namedIds(raw);
	const people = new Map<string, AuditPerson>();
	if (named.people.length > 0) {
		const found = await db
			.prepare(
				`select "id", "name", "email" from "user" where "id" in (select "value" from json_each(?1))`,
			)
			.bind(JSON.stringify(named.people))
			.all<{ id: string; name: string; email: string }>();
		for (const one of found.results) people.set(one.id, one);
	}
	const invitations = new Map<string, string>();
	if (named.invitations.length > 0) {
		const found = await db
			.prepare(
				`select "id", "email" from "invitations" where "id" in (select "value" from json_each(?1))`,
			)
			.bind(JSON.stringify(named.invitations))
			.all<{ id: string; email: string }>();
		for (const one of found.results) invitations.set(one.id, one.email);
	}

	const rows: AuditRow[] = [];
	for (const row of raw) {
		if (!isAuditKind(row.action)) continue;
		rows.push({
			id: row.id,
			at: row.at,
			action: row.action,
			actor:
				row.actor_user_id === null
					? null
					: { id: row.actor_user_id, name: row.actor_name, email: row.actor_email },
			target: targetOf(row.action, row.target, people, invitations),
			detail: projectDetail(row.action, row.detail, people),
		});
	}
	const last = raw.at(-1);
	return { rows, next: more && last !== undefined ? cursorOf(last) : null };
}
