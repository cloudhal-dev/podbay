// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox's own figures (ADR-0019, decision 2), counted from its own database and from
 * nothing else. Nothing new is stored for them; they are what the mailbox holds when asked.
 *
 * - **Arrived** by day: the rows `fileArrival` wrote (`./originals`), and only those: a row with
 *   its original (`raw_key`) or marked `unparsed`. Their `date` is the mailbox's own time of
 *   arrival, which no stranger chooses. Drafts, messages written here, mail waiting in
 *   Scheduled and sent mail moved to another place have neither, wherever they are. A row filed
 *   before ADR-0015 (2026-11-17) has neither too and is not counted.
 * - **Sent** by day: `submissions` that are `sent`, by `sent_at`; of them, how many were the
 *   automatic reply (ADR-0008), known by the stored header list that only it writes.
 * - **Waiting** and **not sent**, now: what the rail says beside Scheduled and Drafts.
 *
 * A message deleted for good is no longer counted. The answer is counts only: no address,
 * subject, name or id leaves here.
 */
import { lastDays, windowOf } from "@podbay/contract/days";
import type { MailboxDay, MailboxFigures } from "../../shared/figures";
import { AUTO_REPLY } from "../../shared/rules";
import { placeMarks } from "./submissions";

/**
 * How the automatic reply's mark appears in a stored header list: the list is JSON written by
 * `headerList` (`../lib/outgoing-message.ts`), and this text can only be one of its keys, since
 * a quote inside a value is always escaped there.
 */
const AUTOMATIC_MARK = JSON.stringify({ key: AUTO_REPLY.header.toLowerCase() }).slice(1, -1);

/** The mailbox's figures as of `now`, in milliseconds. */
export function figuresOf(sql: SqlStorage, now: number): MailboxFigures {
	const days = lastDays(now);
	const { from, until } = windowOf(days);
	const byDay = new Map<string, { arrived: number; sent: number; automatic: number }>(
		days.map((day) => [day, { arrived: 0, sent: 0, automatic: 0 }]),
	);

	for (const row of sql.exec(
		`SELECT substr(date, 1, 10) AS day, COUNT(*) AS n FROM emails
		 WHERE date >= ?1 AND date < ?2
		   AND ((raw_key IS NOT NULL AND raw_key != '') OR unparsed IS NOT NULL)
		 GROUP BY day`,
		from,
		until,
	)) {
		const counts = byDay.get(String(row.day));
		if (counts !== undefined) counts.arrived = Number(row.n);
	}

	for (const row of sql.exec(
		`SELECT substr(s.sent_at, 1, 10) AS day, COUNT(*) AS n,
		        SUM(CASE WHEN instr(COALESCE(e.raw_headers, ''), ?3) > 0 THEN 1 ELSE 0 END) AS automatic
		 FROM submissions s LEFT JOIN emails e ON e.id = s.email_id
		 WHERE s.state = 'sent' AND s.sent_at >= ?1 AND s.sent_at < ?2
		 GROUP BY day`,
		from,
		until,
		AUTOMATIC_MARK,
	)) {
		const counts = byDay.get(String(row.day));
		if (counts === undefined) continue;
		counts.sent = Number(row.n);
		counts.automatic = Number(row.automatic ?? 0);
	}

	const { waiting, notSent } = placeMarks(sql);
	return {
		days: days.map((day): MailboxDay => ({ day, ...(byDay.get(day) ?? EMPTY) })),
		waiting,
		notSent,
	};
}

const EMPTY = { arrived: 0, sent: 0, automatic: 0 } as const;
