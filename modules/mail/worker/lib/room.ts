// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How full a mailbox is, as the Worker weighs it (ADR-0027, decisions 4, 6 and 10; ADR-0040).
 *
 * The limit is the instance's setting in the index (`@podbay/contract/storage-limit`), which the
 * shell's administration route changes; the size is what the mailbox object reads of itself
 * (`durableObject/room.ts`). This module reads the one, asks for the other, and says the state
 * by the steps of `../../shared/storage`.
 */
import {
	limitOf,
	STORAGE_LIMIT_KEY,
	type StorageLimitSetting,
} from "@podbay/contract/storage-limit";
import { errorFields, log } from "@podbay/platform/log";
import {
	type MailboxStorage,
	type Room,
	STORAGE_CODES,
	stateOf,
	takesAddedData,
} from "../../shared/storage";

/**
 * The instance's limit, or a thrown error when it cannot be read. The arrival of mail reads it
 * so: a refusal of mail is permanent, so a failed read makes the handler throw, and the sending
 * server tries again later, rather than a mailbox on the Paid plan being weighed against 1 GB
 * (a review of ADR-0027 on 2026-11-30).
 */
export async function readStorageLimit(db: D1Database): Promise<StorageLimitSetting> {
	const row = await db
		.prepare(`select "value" from "instance_settings" where "key" = ?1`)
		.bind(STORAGE_LIMIT_KEY)
		.first<{ value: string }>();
	return limitOf(row?.value);
}

/**
 * The instance's limit for a route. When it cannot be read it is the assumed one, the smaller:
 * a mailbox is then warned and refused early, never let past its real limit by a failed read,
 * and a person's refused write can be tried again.
 */
export async function storageLimit(db: D1Database): Promise<StorageLimitSetting> {
	try {
		return await readStorageLimit(db);
	} catch (error) {
		log.error("storage.limit_unread", errorFields(error));
		return limitOf(undefined);
	}
}

/** What the mailbox object answers about its room. */
export interface Weighed {
	room(): Promise<Room>;
}

/** What it answers about the bucket as well (ADR-0047). */
export interface Kept extends Weighed {
	bucketBytes(): Promise<number | null>;
	indexSizes(): Promise<number | null>;
}

/**
 * What the mailbox keeps in the bucket. The first time it is asked for, the mailbox makes the
 * index it is read from, and only below the first step: a mailbox that fills up is left alone.
 * It is a figure and decides nothing, so a failure leaves it not known and fails no answer.
 */
async function filesOf(stub: Kept, room: Room, limit: number): Promise<number | null> {
	try {
		const files = await stub.bucketBytes();
		return files === null && stateOf(room, limit) === "ok" ? await stub.indexSizes() : files;
	} catch (error) {
		log.error("storage.files_unread", errorFields(error));
		return null;
	}
}

/** How full one mailbox is: what `GET …/storage` answers and its figures carry. */
export async function storageOf(db: D1Database, stub: Kept): Promise<MailboxStorage> {
	const [setting, room] = await Promise.all([storageLimit(db), stub.room()]);
	return {
		used: room.used,
		limit: setting.limit,
		assumed: setting.assumed,
		state: stateOf(room, setting.limit),
		files: await filesOf(stub, room, setting.limit),
	};
}

/** Whether a person's write that adds data is taken (ADR-0027, decision 7: below 98 percent). */
export async function roomForAddedData(db: D1Database, stub: Weighed): Promise<boolean> {
	const [setting, room] = await Promise.all([storageLimit(db), stub.room()]);
	return takesAddedData(room, setting.limit);
}

/** The answer to a write the mailbox has no room for: 409, `MAILBOX_FULL`. */
export const MAILBOX_FULL = {
	error: "This mailbox is full",
	code: STORAGE_CODES.full,
} as const;
