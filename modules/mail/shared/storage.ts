// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How full a mailbox is (ADR-0027, as ADR-0040 amends it), for the Worker and the app alike.
 *
 * A mailbox's database has a hard size, the instance's limit (`@podbay/contract/storage-limit`).
 * Its size is what the mailbox object reads (`databaseSize`), and these steps say what it still
 * takes (ADR-0040, decision 6):
 *
 * | Used        | New mail | Writes that add data | Moving to Trash | Deleting for good |
 * |-------------|----------|----------------------|-----------------|-------------------|
 * | below 80 %  | taken    | taken                | taken           | taken             |
 * | 80 %        | taken    | taken                | taken           | taken             |
 * | 95 %        | refused  | taken                | taken           | taken             |
 * | 98 %        | refused  | refused              | taken           | taken             |
 * | 100 %       | refused  | refused, all writes  | refused         | taken             |
 *
 * The state is `full` at or above the limit, and also when the mailbox remembers that the
 * database refused a write as full (ADR-0040, decision 4). Every comparison is in whole bytes and
 * percent, so the edge is the same on both sides.
 */

export const STORAGE_STATES = ["ok", "warn", "refusing", "full"] as const;
export type StorageState = (typeof STORAGE_STATES)[number];

/** The steps, in percent of the limit. */
export const STORAGE_STEPS = {
	/** A note to every member when the mailbox opens. */
	warn: 80,
	/** New mail is refused before the arrival's row. */
	refusing: 95,
	/** A person's writes that add data are refused. */
	writes: 98,
} as const;

/** What `GET …/storage` answers, and what a mailbox's figures carry. */
export interface MailboxStorage {
	/** The size of the mailbox's database, as its object read it, in bytes: text and search. */
	readonly used: number;
	/** The instance's limit, in bytes. */
	readonly limit: number;
	/** Nobody chose the limit: it is the smaller of the two. */
	readonly assumed: boolean;
	readonly state: StorageState;
	/**
	 * What the mailbox keeps in the bucket, in bytes: originals and files (ADR-0047). It has no
	 * limit and no part in `state`. `null` while it is not known, which is never shown as zero.
	 */
	readonly files: number | null;
}

/** What the mailbox object says of itself: its size and whether it remembers a full error. */
export interface Room {
	readonly used: number;
	readonly full: boolean;
}

/** Whether `used` is at or above `percent` of `limit`. A limit that is not positive is reached. */
function reaches(used: number, limit: number, percent: number): boolean {
	if (!(limit > 0)) return true;
	return used * 100 >= limit * percent;
}

/** The state of a mailbox of this size, under this limit. */
export function stateOf(room: Room, limit: number): StorageState {
	if (room.full || reaches(room.used, limit, 100)) return "full";
	if (reaches(room.used, limit, STORAGE_STEPS.refusing)) return "refusing";
	if (reaches(room.used, limit, STORAGE_STEPS.warn)) return "warn";
	return "ok";
}

/** Whether new mail is taken: below 95 percent, and not remembered full. */
export function takesNewMail(room: Room, limit: number): boolean {
	const state = stateOf(room, limit);
	return state === "ok" || state === "warn";
}

/** Whether a person's write that adds data is taken: below 98 percent, and not full. */
export function takesAddedData(room: Room, limit: number): boolean {
	return !room.full && !reaches(room.used, limit, STORAGE_STEPS.writes);
}

/** The code of the refusal of a write at a full mailbox. */
export const STORAGE_CODES = { full: "MAILBOX_FULL" } as const;

/**
 * The reason a sending server is given when new mail is refused (ADR-0027, decision 8): one
 * fixed English sentence, with nothing of the message in it.
 */
export const FULL_REASON = "Mailbox full";

/**
 * The text of the platform's full error that tells it apart, as the platform's own sample does
 * (docs/cloudflare/ledger.json, `runtime.durable_objects.sqlite_full.match`).
 */
export const FULL_ERROR_MARK = "SQLITE_FULL";

/**
 * Whether an error is the full error (ADR-0040, decision 7): an `Error` whose message includes
 * `SQLITE_FULL`. Nothing else is a full mailbox: an error with any other text, the Free plan's
 * daily allowance among them, is not answered as one (decision 8).
 */
export function isFullError(error: unknown): boolean {
	return error instanceof Error && error.message.includes(FULL_ERROR_MARK);
}

/**
 * The message of the error the mailbox object answers with when it remembers being full and
 * does not try a write (ADR-0040, decision 4). It carries the mark, so the one test above tells
 * it apart as well.
 */
export const REMEMBERED_FULL = `${STORAGE_CODES.full}: the mailbox remembers ${FULL_ERROR_MARK}`;

/**
 * The message of the error the mailbox object answers a write that adds data with, from 98
 * percent (ADR-0027, decision 7). It is not the full error: the database did not refuse anything,
 * so nothing is remembered for it. It begins with the code, as the remembered refusal does.
 */
export const NO_ROOM = `${STORAGE_CODES.full}: no room for a write that adds data`;

/**
 * Whether an error is answered as `MAILBOX_FULL`: the full error (the platform's or the one the
 * mailbox remembers), or the mailbox's refusal of a write that adds data.
 */
export function answersFull(error: unknown): boolean {
	return (
		isFullError(error) ||
		(error instanceof Error && error.message.startsWith(`${STORAGE_CODES.full}:`))
	);
}
