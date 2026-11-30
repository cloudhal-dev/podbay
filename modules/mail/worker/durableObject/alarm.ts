// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The mailbox object's one alarm (ADR-0016, decisions 17 and 18).
 *
 * An object has a single alarm, so everything the mailbox waits for is kept in rows and the
 * alarm is set to the earliest of those times (docs/cloudflare/ledger.json). `set` is the one
 * function that sets it. Every write that changes one of the times calls it, and so does the
 * end of every run.
 *
 * **Each kind of waiting is one entry of `TIMED`**: the times it waits for, and what it does
 * when the alarm runs, in this order. Snoozed mail comes back first (ADR-0010, decision 3;
 * `./snooze`): it is local and safe to repeat, so nothing outgoing mail does can hold it up.
 * Outgoing mail leaves after it (ADR-0016), so mail leaves at its time whatever else waits. A deed
 * on many conversations whose page was left (ADR-0014; issue #35) is third: its time is when the
 * page last stepped it and a little more, and a run takes one step of it (`./deed-steps`).
 * Arrivals that were not filed ring the inbound queue again after that (ADR-0030; `./ringing`). Old
 * files are moved under the mailbox's id after them (ADR-0029; `./moving`), and mail that was here
 * before the search index is indexed after that (ADR-0031; `./search-index`). An export of the
 * whole mailbox takes one step last of all (ADR-0032; `./exports`, `./export-steps`), so a long
 * export never holds back outgoing mail. `set` and `wake` know none of them.
 *
 * **A kind that was held back holds back only itself.** A run of a kind may answer a time
 * before which it need not be woken again (the cap for the whole instance, an error); the alarm
 * is then set to the earliest of every other kind's times and that one, so a send held for an
 * hour does not hold a deed that was left, and the other way round.
 *
 * **Asleep, late, twice, lost.** Asleep: nothing is in memory, a run reads rows. Late: a run
 * acts on the state it finds, never on the clock alone. Twice: a run that finds nothing due
 * does nothing. Lost: the platform tries a handler that throws only six times, so `wake`
 * catches every error of every kind and always sets the next alarm; and whenever the object
 * wakes for any reason, `repair` sets the alarm again when something waits and none is set.
 */
import { errorFields, log } from "@podbay/platform/log";
import { leftTimes, stepLeft } from "./deed-steps";
import { step as exportStep } from "./export-steps";
import { exportTimes, runExports } from "./exports";
import { type Leaver, leave } from "./leaving";
import { unseenRun } from "./live";
import { moveFiles, movingTimes } from "./moving";
import { ring, ringingTimes } from "./ringing";
import { indexingTimes, indexSome } from "./search-index";
import { wake as wakeSnoozed, wakingTimes } from "./snooze";
import { leavingTimes } from "./submissions";

/** One kind of thing the mailbox waits for. */
interface Timed {
	name: string;
	/** Every time this kind waits for, in milliseconds. */
	times(sql: SqlStorage, now: number): number[];
	/**
	 * What it does when the alarm runs. It may answer a time before which the mailbox need not
	 * be woken for it again, when something stood in its way.
	 */
	run(object: Leaver, clock: () => number): Promise<number | undefined>;
}

/**
 * Everything the mailbox waits for, in the order a run takes it: snoozed mail, outgoing, deeds,
 * arrivals not filed yet, old files still to move, mail still to index, and an export.
 */
const TIMED: readonly Timed[] = [
	{ name: "waking", times: wakingTimes, run: wakeSnoozed },
	{ name: "leaving", times: leavingTimes, run: leave },
	{ name: "deeds", times: leftTimes, run: stepLeft },
	// Arrivals not filed yet: their pointer is sent to the inbound queue again, ten a run
	// (ADR-0030, decision 9). Mail that arrived is something a person waits for.
	{ name: "ringing", times: ringingTimes, run: ring },
	// Old files moved under the mailbox's id, fifty at a time (ADR-0029, decision 12): after what
	// a person waits for, so nothing of it is held up.
	{ name: "moving", times: movingTimes, run: moveFiles },
	// Mail that was here before the search index, two hundred messages a run, newest first
	// (ADR-0031, decision 10): last. Until it is done, such mail is found the old way.
	{ name: "indexing", times: indexingTimes, run: indexSome },
	// An export of the whole mailbox (ADR-0032, decision 6): one step of one part, or of 200 calls
	// to the bucket, after everything else, and what expired goes. A step that throws is held a
	// minute like any kind, and the export fails after six steps in a row that did not finish.
	{
		name: "exporting",
		times: exportTimes,
		run: (object, clock) => runExports(object, clock, exportStep),
	},
];

/** The kinds, in the order a run takes them. */
export const TIMED_KINDS: readonly string[] = TIMED.map((kind) => kind.name);

/** For each kind that was held back, the time before which it need not be woken again. */
export type Holds = ReadonlyMap<string, number>;

/** How soon a kind that threw is looked at again. */
const AFTER_AN_ERROR_MS = 60_000;

/**
 * The earliest of all the times the mailbox waits for, or `null` when it waits for nothing. A
 * kind in `holds` counts from no earlier than its hold.
 */
export function nextTime(sql: SqlStorage, now: number, holds?: Holds): number | null {
	const times = TIMED.flatMap((kind) => {
		const own = kind.times(sql, now);
		if (own.length === 0) return [];
		return [Math.max(Math.min(...own), holds?.get(kind.name) ?? 0)];
	});
	return times.length === 0 ? null : Math.min(...times);
}

/**
 * Sets the alarm to the earliest time the mailbox waits for, or takes it off when it waits
 * for nothing. `holds` holds a kind back after a run that could not do its work. Returns the
 * time it is set to.
 */
export async function set(
	storage: DurableObjectStorage,
	now: number,
	holds?: Holds,
): Promise<number | null> {
	const at = nextTime(storage.sql, now, holds);
	if (at === null) {
		await storage.deleteAlarm();
		return null;
	}
	await storage.setAlarm(at);
	return at;
}

/**
 * The kinds whose writes no read of mail shows: the times arrivals ring (ADR-0030), the search
 * index (ADR-0031), and an export (ADR-0032).
 */
const UNSEEN_KINDS: ReadonlySet<string> = new Set(["ringing", "indexing", "exporting"]);

/** How many rows the database has changed since it was opened, as SQLite counts them. */
const changes = (sql: SqlStorage): number =>
	Number([...sql.exec(`SELECT total_changes() AS n`)][0]?.n ?? 0);

/**
 * A run of the alarm. Each kind is guarded, so one cannot stop another, and nothing thrown
 * leaves this function: whatever happened, the next alarm is set. When rows changed and none
 * is one a read of mail shows (ringing, indexing), the run is marked, and the open app is not
 * told (`./live`).
 */
export async function wake(object: Leaver, clock: () => number = Date.now): Promise<void> {
	const mailbox = object.ctx.id.toString();
	const { sql } = object.ctx.storage;
	const holds = new Map<string, number>();
	const hold = (kind: string, until: number | undefined) => {
		if (until !== undefined) holds.set(kind, Math.max(holds.get(kind) ?? 0, until));
	};
	const started = changes(sql);
	let unseen = 0;
	for (const kind of TIMED) {
		const before = changes(sql);
		try {
			hold(kind.name, await kind.run(object, clock));
		} catch (error) {
			log.error("alarm.run_failed", { mailbox, kind: kind.name, ...errorFields(error) });
			hold(kind.name, clock() + AFTER_AN_ERROR_MS);
		}
		if (UNSEEN_KINDS.has(kind.name)) unseen += changes(sql) - before;
	}
	const changed = changes(sql) - started;
	if (changed > 0 && changed === unseen) unseenRun(object.ctx);
	try {
		await set(object.ctx.storage, clock(), holds);
	} catch (error) {
		log.error("alarm.not_set", { mailbox, ...errorFields(error) });
		// The times could not be read. The mailbox is woken again all the same, so that what
		// waits is not left without an alarm.
		try {
			await object.ctx.storage.setAlarm(clock() + AFTER_AN_ERROR_MS);
		} catch (again) {
			log.error("alarm.not_set", { mailbox, ...errorFields(again) });
		}
	}
}

/**
 * Called whenever the object wakes: when something waits and no alarm is set, sets it. An
 * alarm can be lost (a handler that threw six times, an alarm held too long while an
 * account's spending limit blocked its objects); the rows are still there.
 */
export function repair(ctx: DurableObjectState): void {
	void ctx.blockConcurrencyWhile(async () => {
		try {
			const now = Date.now();
			if (nextTime(ctx.storage.sql, now) === null) return;
			if ((await ctx.storage.getAlarm()) === null) await set(ctx.storage, now);
		} catch (error) {
			log.error("alarm.not_repaired", { mailbox: ctx.id.toString(), ...errorFields(error) });
		}
	});
}
