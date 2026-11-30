// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { ApiContext } from "@podbay/auth/middleware";
/**
 * The instance's figures (ADR-0019, decision 1): `GET /api/v1/instance/figures`, for whoever
 * manages the instance (`instance.manage` in the route table). It only reads, and only the
 * accounts database, which holds no mail, in four queries whatever the number of mailboxes:
 *
 * - how many people have each instance role;
 * - how many mailboxes there are;
 * - how many invitations wait (not accepted, not revoked, not expired);
 * - the audit log's entries of the last thirty UTC days, of the kinds about the instance only
 *   (`COUNTED_KINDS` in `apps/podbay/shared/figures.ts`), counted by day and kind.
 *
 * Nothing answered names a person, an address or a mailbox, and nothing is counted by who did
 * it or by which mailbox it was about. A mailbox's own figures are a route of that mailbox.
 */
import { lastDays, windowOf } from "@podbay/contract/days";
import { Hono } from "hono";
import {
	type ActivityDay,
	COUNTED_KINDS,
	type CountedKind,
	type InstanceFigures,
	isCountedKind,
} from "../../apps/podbay/shared/figures";
import type { Env } from "../types";

/** The instance's figures as of `now`, in milliseconds. */
export async function instanceFigures(db: D1Database, now: number): Promise<InstanceFigures> {
	const days = lastDays(now);
	const { from, until } = windowOf(days);
	const [roles, mailboxes, invitations, activity] = await db.batch([
		db.prepare(
			`select r."role", count(*) as "n" from "instance_roles" r
			 join "user" u on u."id" = r."user_id" group by r."role"`,
		),
		db.prepare(`select count(*) as "n" from "mailboxes"`),
		db
			.prepare(
				`select count(*) as "n" from "invitations"
				 where "accepted_at" is null and "revoked_at" is null and "expires_at" > ?1`,
			)
			.bind(new Date(now).toISOString()),
		db
			.prepare(
				`select substr("at", 1, 10) as "day", "action", count(*) as "n" from "audit"
				 where "at" >= ?1 and "at" < ?2 and "action" in (select "value" from json_each(?3))
				 group by "day", "action"`,
			)
			.bind(from, until, JSON.stringify(COUNTED_KINDS)),
	]);

	const people = { owner: 0, admin: 0, member: 0 };
	for (const row of (roles?.results ?? []) as { role: unknown; n: unknown }[]) {
		if (row.role === "owner" || row.role === "admin" || row.role === "member") {
			people[row.role] = Number(row.n);
		}
	}
	const byDay = new Map<string, Partial<Record<CountedKind, number>>>(days.map((day) => [day, {}]));
	for (const row of (activity?.results ?? []) as { day: unknown; action: unknown; n: unknown }[]) {
		const counts = byDay.get(String(row.day));
		// Only a day of the window and a kind of the list is answered, whatever the rows hold.
		if (counts === undefined || !isCountedKind(row.action)) continue;
		counts[row.action] = Number(row.n);
	}
	const count = (result: D1Result | undefined) =>
		Number((result?.results[0] as { n?: unknown } | undefined)?.n ?? 0);
	return {
		people,
		mailboxes: count(mailboxes),
		invitationsWaiting: count(invitations),
		activity: days.map((day): ActivityDay => ({ day, counts: byDay.get(day) ?? {} })),
	};
}

export const figures = new Hono<ApiContext<Env>>();

figures.get("/api/v1/instance/figures", async (c) =>
	c.json(await instanceFigures(c.env.DB, Date.now())),
);
