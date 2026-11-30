// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

/**
 * Searching a mailbox: the conditions a search is made of, the list and its count. Moved out
 * of `./index.ts`, which calls these with the mailbox's own database.
 *
 * Words are found through the mailbox's full-text index (ADR-0031, `./search-index`): the free
 * text, `from:`, `to:` and `subject:` become one `MATCH` of quoted strings, given as a bound
 * value, and each excluded term a condition of its own. No `LIKE` is left in a search, so the
 * platform's limit on a pattern no longer decides what can be found. Where a search looks (the
 * place, Spam and Trash left out when none is named, a label, the dates, the marks) is decided
 * by conditions on the row, as before, so the list, the count, a deed and the tools still agree.
 *
 * A message that has no number in the index yet is searched the old way, by `instr` on its
 * lower-cased columns, which no pattern limit applies to (decision 11), until the alarm has
 * indexed every message; the caller says whether any is left (`unindexedCount`).
 */

import { type ListOrder, messageOrderSql, type SearchFilterOptions } from "../lib/list-options";
import {
	matchOf,
	operatorMatch,
	operatorText,
	type SearchOperator,
	termsOf,
} from "../lib/search-terms";
import { HIDDEN } from "./labels";
import { unindexedCount } from "./search-index";

/** The columns the old way reads for the free text, and for each operator. */
const OLD_COLUMNS: Readonly<Record<"free" | SearchOperator, readonly string[]>> = {
	free: ["subject", "body", "sender", "recipient", "cc", "bcc"],
	from: ["sender"],
	to: ["recipient", "cc", "bcc"],
	subject: ["subject"],
};

/**
 * Build WHERE conditions and params for search queries.
 * Shared between searchEmails and countSearchResults, and by the deed on everything a search
 * finds (ADR-0014, decision 7: `./deeds`), so the three cannot differ. `unindexed` says whether
 * some message has no number in the index yet; when in doubt it is true, which finds the same.
 */
export function buildSearchConditions(
	options: SearchFilterOptions,
	tableAlias = "",
	unindexed = true,
): { conditions: string[]; params: (string | number)[] } {
	const {
		query,
		folder,
		from,
		to,
		subject,
		date_start,
		date_end,
		is_read,
		is_starred,
		has_attachment,
		is_muted,
	} = options;
	const prefix = tableAlias ? `${tableAlias}.` : "";
	const conditions: string[] = [];
	const params: (string | number)[] = [];
	let paramIdx = 0;

	const addParam = (value: string | number) => {
		paramIdx++;
		params.push(value);
		return `?${paramIdx}`;
	};

	// ── Words (ADR-0031, decisions 6 to 8) ──
	/** The messages whose index row matches, by their number. */
	const matching = (match: string) =>
		`${prefix}id IN (SELECT r.email_id FROM search_rows r WHERE r.n IN (SELECT rowid FROM search WHERE search MATCH ${match}))`;
	/** A message that has no number in the index yet. */
	const notIndexed = `NOT EXISTS (SELECT 1 FROM search_rows r WHERE r.email_id = ${prefix}id)`;
	/** The old way: the folded text, or the text as typed, in one of these columns. */
	const holds = (columns: readonly string[], value: { text: string; plain: string }) => {
		const values = value.plain === value.text ? [value.text] : [value.text, value.plain];
		const marks = values.map((one) => addParam(one));
		return `(${marks
			.flatMap((mark) => columns.map((column) => `instr(lower(${prefix}${column}), ${mark}) > 0`))
			.join(" OR ")})`;
	};
	// What the words ask is read first, and parameters are bound only for conditions that are
	// written: a search that finds nothing binds none, so the count and the list never carry a
	// value they do not name.
	type Typed = { text: string; plain: string };
	const wanted: { match: string; old: Typed; columns: readonly string[] }[] = [];
	const left: { match: string; old: Typed }[] = [];
	let nothing = false;
	if (query?.trim()) {
		const terms = termsOf(query);
		// A search whose free text keeps no term finds nothing (decision 6).
		if (terms.length === 0) nothing = true;
		for (const term of terms) {
			if (term.excluded) left.push({ match: matchOf(term), old: term });
			else wanted.push({ match: matchOf(term), old: term, columns: OLD_COLUMNS.free });
		}
	}
	for (const [operator, value] of [
		["from", from],
		["to", to],
		["subject", subject],
	] as const) {
		if (!value) continue;
		const match = operatorMatch(operator, value);
		const old = operatorText(value);
		if (match === null || old === null) nothing = true;
		else wanted.push({ match, old, columns: OLD_COLUMNS[operator] });
	}
	if (nothing) conditions.push("0");
	else {
		if (wanted.length > 0) {
			const indexed = matching(addParam(wanted.map((one) => one.match).join(" AND ")));
			const old = unindexed ? wanted.map((one) => holds(one.columns, one.old)).join(" AND ") : "";
			conditions.push(unindexed ? `(${indexed} OR (${notIndexed} AND ${old}))` : indexed);
		}
		for (const term of left) {
			const indexed = matching(addParam(term.match));
			conditions.push(
				unindexed
					? `NOT (${indexed}) AND NOT (${notIndexed} AND ${holds(OLD_COLUMNS.free, term.old)})`
					: `NOT (${indexed})`,
			);
		}
	}

	if (folder) {
		const p = addParam(folder);
		conditions.push(
			`${prefix}folder_id = (SELECT id FROM folders WHERE name = ${p} OR id = ${p} LIMIT 1)`,
		);
	} else conditions.push(`${prefix}folder_id NOT IN ${HIDDEN}`);
	if (date_start) {
		const p = addParam(date_start);
		conditions.push(`${prefix}date >= ${p}`);
	}
	if (date_end) {
		const p = addParam(date_end);
		conditions.push(`${prefix}date <= ${p}`);
	}
	if (is_read !== undefined) {
		const p = addParam(is_read ? 1 : 0);
		conditions.push(`${prefix}read = ${p}`);
	}
	if (is_starred !== undefined) {
		const p = addParam(is_starred ? 1 : 0);
		conditions.push(`${prefix}starred = ${p}`);
	}
	if (has_attachment) {
		conditions.push(
			`${prefix}id IN (SELECT DISTINCT email_id FROM attachments WHERE uploading_since IS NULL)`,
		);
	}
	if (is_muted !== undefined) {
		// A conversation is muted when one of its messages carries the mark (ADR-0010).
		const p = addParam(is_muted ? 1 : 0);
		conditions.push(
			`(EXISTS (SELECT 1 FROM emails m WHERE m.muted = 1 AND COALESCE(m.thread_id, m.id) = COALESCE(${prefix}thread_id, ${prefix}id))) = ${p}`,
		);
	}
	if (options.label) {
		// A label's list never shows what is in Spam or Trash (ADR-0007, decision 8).
		const p = addParam(options.label);
		conditions.push(
			`${prefix}id IN (SELECT email_id FROM email_labels WHERE label_id = ${p}) AND ${prefix}folder_id NOT IN ('spam', 'trash')`,
		);
	}

	return { conditions, params };
}

export function searchEmails(
	sql: SqlStorage,
	options: SearchFilterOptions & { page?: number; limit?: number; order?: ListOrder },
) {
	const { page = 1, limit: rawLimit = 25 } = options;
	const limit = Math.min(Math.max(rawLimit, 1), 100);
	const { conditions, params } = buildSearchConditions(options, "e", unindexedCount(sql) > 0);

	const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
	const offset = (page - 1) * limit;

	const query = `
		SELECT e.id, e.subject, e.sender, e.recipient, e.cc, e.bcc, e.date,
			e.read, e.starred, e.in_reply_to, e.email_references,
			e.thread_id, e.folder_id,
			SUBSTR(e.body, 1, 300) as snippet,
			f.name as folder_name
		FROM emails e
		LEFT JOIN folders f ON e.folder_id = f.id
		${where}
		ORDER BY ${messageOrderSql(options.order, "e.")} LIMIT ?${params.length + 1} OFFSET ?${params.length + 2}`;
	params.push(limit, offset);

	const result = sql.exec(query, ...params);
	const list = [...result].map((row) => ({
		...row,
		read: !!row.read,
		starred: !!row.starred,
	}));
	return list;
}

/**
 * Count total search results matching the given filters (for pagination).
 */
export function countSearchResults(sql: SqlStorage, options: SearchFilterOptions): number {
	// The same alias as the list: without one, a condition that looks at the message's
	// conversation from a subquery (is:muted) would read the subquery's own row.
	const { conditions, params } = buildSearchConditions(options, "e", unindexedCount(sql) > 0);

	const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
	const query = `SELECT COUNT(*) as total FROM emails e ${where}`;

	const row = [...sql.exec(query, ...params)][0] as { total: number } | undefined;
	return row?.total ?? 0;
}
