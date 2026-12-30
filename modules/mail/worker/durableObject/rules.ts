// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The rules of a mailbox in its own database (ADR-0008): blocked senders and filters, in the
 * table `rules`, and the step that runs them when a message arrives.
 *
 * **Rules run once, when a message arrives** (decision 5): after it was parsed and before its
 * row is written. `file` reads the rules, asks the one pure function of `shared/rules.ts` for
 * the outcome, and hands it to the write that files the message, so the message is stored in
 * its place with its marks and labels in one transaction. Nothing here runs on mail that is
 * already stored.
 *
 * **A rule cannot fail a delivery** (decision 6). The pure function never throws, and what
 * surrounds it here is guarded: when the rules cannot be read, the message is filed in the
 * Inbox as if there were none, and the failure is logged as a number.
 *
 * Every query is a constant with bound values: nothing a person or a message wrote is ever
 * part of a statement, and nothing is compared as a pattern.
 */
import { errorFields, log } from "@podbay/platform/log";
import { ALIAS_LIMITS } from "../../shared/addresses";
import { mailboxAddressFor } from "../../shared/inbound";
import {
	type BlockedSender,
	evaluate,
	factsOf,
	type MessageFacts,
	type Outcome,
	RULE_LIMITS,
	type Rule,
	type RulesAnswer,
	shownRule,
} from "../../shared/rules";
import { placeOfArrival } from "../../shared/snooze";
import { trustedFor } from "../../shared/trusted-senders";
import { provenDomainOf } from "../lib/original";
import * as alarm from "./alarm";
import * as autoReply from "./auto-reply";
import * as identity from "./identity";
import * as mute from "./mute";
import * as originals from "./originals";
import * as snooze from "./snooze";
import * as trustedSenders from "./trusted-senders";

interface Storage {
	sql: SqlStorage;
	transactionSync: <T>(closure: () => T) => T;
}

const iso = (time: number) => new Date(time).toISOString();
const rows = <T>(cursor: Iterable<unknown>): T[] => [...cursor] as T[];

// ── Reading and changing ───────────────────────────────────────────

function blockedOf(sql: SqlStorage): BlockedSender[] {
	return rows<{ sender: string; set_at: string }>(
		sql.exec(
			`SELECT sender, set_at FROM rules WHERE kind = 'block' AND sender IS NOT NULL
			 ORDER BY sender LIMIT ?1`,
			RULE_LIMITS.blocked,
		),
	).map((row) => ({ sender: row.sender, created_at: row.set_at }));
}

/** The stored filters, in their order. A body that is not JSON is given as it is not: `null`. */
function storedFilters(sql: SqlStorage): { id: string; body: unknown }[] {
	return rows<{ id: string; body: string }>(
		sql.exec(
			`SELECT id, body FROM rules WHERE kind = 'filter' ORDER BY position, id LIMIT ?1`,
			RULE_LIMITS.rules,
		),
	).map((row) => {
		try {
			return { id: row.id, body: JSON.parse(row.body) as unknown };
		} catch {
			return { id: row.id, body: null };
		}
	});
}

/** The rules of the mailbox: its filters in order, and its blocked senders. */
export function list(sql: SqlStorage): RulesAnswer {
	const rules: Rule[] = [];
	for (const { id, body } of storedFilters(sql)) {
		const rule = shownRule(id, body);
		if (rule !== null) rules.push(rule);
	}
	return { rules, blocked: blockedOf(sql) };
}

/**
 * Replaces the filters with this list, in this order (`PUT …/rules`). The caller has parsed
 * the list with the strict schema. Says how many there were and are.
 */
export function replace(
	storage: Storage,
	rules: readonly Rule[],
	by: string,
	now: number,
): { before: number; after: number } | "limit" {
	if (rules.length > RULE_LIMITS.rules) return "limit";
	const { sql } = storage;
	return storage.transactionSync(() => {
		const before = Number(
			[...sql.exec(`SELECT COUNT(*) AS n FROM rules WHERE kind = 'filter'`)][0]?.n ?? 0,
		);
		sql.exec(`DELETE FROM rules WHERE kind = 'filter'`);
		rules.forEach((rule, position) => {
			sql.exec(
				`INSERT INTO rules (id, kind, position, sender, body, set_at, set_by)
				 VALUES (?1, 'filter', ?2, NULL, ?3, ?4, ?5)`,
				rule.id,
				position,
				JSON.stringify({ conditions: rule.conditions, actions: rule.actions }),
				iso(now),
				by,
			);
		});
		return { before, after: rules.length };
	});
}

export type Blocked = { blocked: BlockedSender; made: boolean } | "limit" | "trusted";

/**
 * Blocks a sender (decision 4): a rule of its own kind. `sender` is an address or `@domain`
 * as `blockedSenderOf` gives it. Blocking one that is blocked changes nothing. An address that
 * is a trusted sender is refused (ADR-0035, decision 4): it is taken off that list first.
 */
export function block(storage: Storage, sender: string, by: string, now: number): Blocked {
	const { sql } = storage;
	return storage.transactionSync((): Blocked => {
		const held = rows<{ sender: string; set_at: string }>(
			sql.exec(`SELECT sender, set_at FROM rules WHERE kind = 'block' AND sender = ?1`, sender),
		)[0];
		if (held !== undefined) {
			return { blocked: { sender: held.sender, created_at: held.set_at }, made: false };
		}
		if (trustedSenders.holds(sql, sender)) return "trusted";
		const count = Number(
			[...sql.exec(`SELECT COUNT(*) AS n FROM rules WHERE kind = 'block'`)][0]?.n ?? 0,
		);
		if (count >= RULE_LIMITS.blocked) return "limit";
		const bytes = crypto.getRandomValues(new Uint8Array(12));
		const id = `blk_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
		sql.exec(
			`INSERT INTO rules (id, kind, position, sender, body, set_at, set_by)
			 VALUES (?1, 'block', 0, ?2, '{}', ?3, ?4)`,
			id,
			sender,
			iso(now),
			by,
		);
		return { blocked: { sender, created_at: iso(now) }, made: true };
	});
}

/** Unblocks a sender. False when it was not blocked. */
export function unblock(sql: SqlStorage, sender: string): boolean {
	return sql.exec(`DELETE FROM rules WHERE kind = 'block' AND sender = ?1`, sender).rowsWritten > 0;
}

// ── When a message arrives ─────────────────────────────────────────

const INBOX: Outcome = {
	place: "inbox",
	read: false,
	starred: false,
	labels: [],
	blocked: false,
	trusted: false,
	matched: 0,
	skipped: 0,
};

/**
 * What the rules decide for a message with these facts. Never throws: when the rules cannot
 * be read the message goes to the Inbox, and the failure is logged without a word of it.
 * `proven` is the domain the platform proved for the message, or `null` (ADR-0035).
 */
export function outcomeFor(
	sql: SqlStorage,
	facts: MessageFacts,
	mailbox: string,
	proven: string | null,
): Outcome {
	try {
		const trusted = trustedSenders.list(sql).map((one) => one.sender);
		const outcome = evaluate(
			blockedOf(sql).map((one) => one.sender),
			storedFilters(sql).map((one) => one.body),
			facts,
			trustedFor(trusted, facts.from, proven),
		);
		if (outcome.skipped > 0) log.warn("rules.skipped", { mailbox, skipped: outcome.skipped });
		return outcome;
	} catch (error) {
		log.error("rules.not_read", { mailbox, ...errorFields(error) });
		return { ...INBOX };
	}
}

/** The envelope sender of an arrival that is not filed yet. */
function envelopeOf(sql: SqlStorage, id: string): string {
	const row = [...sql.exec(`SELECT envelope_from FROM arrivals WHERE id = ?1`, id)][0];
	return typeof row?.envelope_from === "string" ? row.envelope_from : "";
}

/** The address an arrival that is not filed yet came to (ADR-0036, decision 5), or `null`. */
function deliveredOf(sql: SqlStorage, id: string): string | null {
	const row = [...sql.exec(`SELECT delivered_to FROM arrivals WHERE id = ?1`, id)][0];
	return typeof row?.delivered_to === "string" ? row.delivered_to : null;
}

/**
 * How an arrival was filed: as `originals.fileArrival` says, and `filed_away` for a message
 * that was stored but not in the Inbox, because the rules filed it elsewhere or its sender is
 * blocked. Only mail in the Inbox wakes the assistant: before the rules, nothing arrived
 * anywhere else, and mail a person filed away is not given to a model.
 */
export type Filing = originals.FiledAs | "filed_away";

/**
 * What mute says about an arriving message (ADR-0010, decision 6). The conversation was matched
 * before the message came here (`arrival.ts`). Never throws: when it cannot be read, the
 * message is filed as if its conversation were not muted, and the failure is logged.
 */
function quietOf(
	sql: SqlStorage,
	filed: originals.Filed,
	id: string,
	mailbox: string,
	addresses: readonly string[],
): { conversation: string | null; muted: boolean; direct: boolean } {
	// One that could not be read joins no conversation: it is its own.
	if (filed.kind !== "parsed") return { conversation: null, muted: false, direct: false };
	const conversation = filed.email.thread_id ?? id;
	try {
		return {
			conversation,
			...mute.atArrival(sql, conversation, filed.email.recipient, addresses),
		};
	} catch (error) {
		log.error("mute.not_read", { mailbox, ...errorFields(error) });
		return { conversation, muted: false, direct: false };
	}
}

/**
 * Every address of the mailbox for a message that arrives: its own first, from its identity,
 * then the aliases the consumer read from the index (ADR-0036, decision 10), each a plain
 * address in lower case, at most one more than a mailbox's aliases may be. Nothing of the
 * message is read for it. Without an identity there is no own address, and the aliases alone
 * are not taken as the mailbox: nothing is answered and mute keeps the message as for any.
 */
export function addressesOfArrival(own: string | null, filed: originals.Filed): string[] {
	if (own === null) return [];
	const given = filed.kind === "parsed" ? (filed.addresses ?? []) : [];
	const all = [own.toLowerCase()];
	for (const one of given.slice(0, ALIAS_LIMITS.perMailbox + 1)) {
		const address = typeof one === "string" ? mailboxAddressFor(one) : null;
		if (address !== null && address === one.trim().toLowerCase() && !all.includes(address)) {
			all.push(address);
		}
	}
	return all;
}

/**
 * Files an arrival with the rules applied (ADR-0015, step f; ADR-0008, decision 5), and then
 * asks whether the automatic reply is owed. The message is stored whatever the rules and the
 * reply do: neither can fail the delivery, and a reply that cannot be made is not made.
 *
 * **The order** (ADR-0010, decision 8): the conversation is matched first, then mute, then the
 * rules. A message that comes into a muted conversation carries the mark, and is filed in
 * Archive instead of the Inbox unless one of the mailbox's addresses is in its To; a rule that sends it
 * to Spam or Trash still does (`placeOfArrival`). A message filed in the Inbox of a snoozed
 * conversation wakes it at once (decision 4).
 */
export async function file(
	ctx: DurableObjectState,
	id: string,
	filed: originals.Filed,
	now: number,
): Promise<Filing> {
	const { storage } = ctx;
	const mailbox = ctx.id.toString();
	const envelopeFrom = envelopeOf(storage.sql, id);
	// Read before the arrival's row goes with the filing.
	const deliveredTo = deliveredOf(storage.sql, id);
	// A message that could not be read has its envelope sender and nothing else.
	const facts =
		filed.kind === "parsed" && filed.facts !== undefined
			? factsOf(filed.facts)
			: factsOf({ from: envelopeFrom });
	// The mailbox's own address is its identity's (ADR-0029, decision 5), never its name. Its
	// aliases come with the arrival, from the index (ADR-0036, decision 10).
	const own = identity.ownAddress(ctx);
	const addresses = addressesOfArrival(own, filed);
	const quiet = quietOf(storage.sql, filed, id, mailbox, addresses);
	// Only a message that was read has a `From`: the envelope sender of any other proves nothing.
	const proven =
		filed.kind === "parsed" && filed.facts !== undefined
			? provenDomainOf(filed.auth_results, filed.email.raw_headers)
			: null;
	const ruled = outcomeFor(storage.sql, facts, mailbox, proven);
	const outcome = { ...ruled, place: placeOfArrival(ruled.place, quiet.muted, quiet.direct) };
	const stored = originals.fileArrival(storage, id, filed, now, { ...outcome, muted: quiet.muted });
	if (stored === "filed" && quiet.conversation !== null && outcome.place === "inbox") {
		try {
			if (snooze.wakeConversation(storage, quiet.conversation, now) > 0) {
				await alarm.set(storage, now);
			}
		} catch (error) {
			// The alarm still wakes it at its time.
			log.error("snooze.not_woken", { mailbox, ...errorFields(error) });
		}
	}
	const away = outcome.place !== "inbox" || (outcome.blocked && !outcome.trusted);
	const result: Filing = stored === "filed" && away ? "filed_away" : stored;
	// Only a message that was read can be answered: of any other nothing is known.
	if (stored !== "filed" || filed.kind !== "parsed" || filed.facts === undefined) return result;
	try {
		const address = own;
		if (address === null) return result;
		const blocked = blockedOf(storage.sql).map((one) => one.sender);
		// The reply leaves from the address the message came to while it is still one of the
		// mailbox's, and from the own address otherwise (ADR-0036, decision 10).
		const from = deliveredTo !== null && addresses.includes(deliveredTo) ? deliveredTo : address;
		const answer = autoReply.consider(
			storage,
			{ address, addresses, from, envelopeFrom, facts, outcome, blocked },
			now,
		);
		if (answer === "queued") {
			log.info("auto_reply.queued", { mailbox });
			await alarm.set(storage, now);
		}
	} catch (error) {
		log.error("auto_reply.not_made", { mailbox, ...errorFields(error) });
	}
	return result;
}
