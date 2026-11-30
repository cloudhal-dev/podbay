// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How large one mailbox's database may grow, as the instance's own setting (ADR-0027, decision
 * 4). A Worker cannot read its plan, so an owner or administrator of the instance chooses it
 * from the two values of the platform's limit (docs/cloudflare/ledger.json,
 * `limit.durable_objects.storage`), read in gigabytes of 1,000,000,000 bytes
 * (`limit.durable_objects.gigabyte`). Until one is chosen the instance reads as the smaller, and
 * says that it was assumed: a wrong guess this way warns early and is seen.
 *
 * The shell keeps the setting in the index (`instance_settings`, one row under the key below)
 * and changes it; mail reads it where a mailbox's size is weighed. Both read it through
 * `limitOf`, so a stored value that is not one of the two is the assumed one, never a guess.
 */

/** The key of the setting in `instance_settings`. */
export const STORAGE_LIMIT_KEY = "mailbox_storage_limit";

/** The two limits there are: Workers Free and Workers Paid, in bytes. */
export const STORAGE_LIMITS = {
	free: 1_000_000_000,
	paid: 10_000_000_000,
} as const;
export type StoragePlan = keyof typeof STORAGE_LIMITS;
export type StorageLimit = (typeof STORAGE_LIMITS)[StoragePlan];

/** The limit an instance reads as until someone chooses one: the smaller. */
export const ASSUMED_STORAGE_LIMIT: StorageLimit = STORAGE_LIMITS.free;

/** The limit and whether it was chosen or assumed. */
export interface StorageLimitSetting {
	readonly limit: StorageLimit;
	/** No one has chosen it: the instance reads as the Free plan's. */
	readonly assumed: boolean;
}

/** The limit a value names, or `null` for one that names none. A number or its digits. */
export function parseStorageLimit(value: unknown): StorageLimit | null {
	const number =
		typeof value === "number"
			? value
			: typeof value === "string" && /^\d{1,12}$/.test(value)
				? Number(value)
				: Number.NaN;
	return number === STORAGE_LIMITS.free || number === STORAGE_LIMITS.paid ? number : null;
}

/** The setting a stored value gives: no row, or a value that names no limit, is assumed. */
export function limitOf(stored: unknown): StorageLimitSetting {
	const limit = parseStorageLimit(stored);
	return limit === null
		? { limit: ASSUMED_STORAGE_LIMIT, assumed: true }
		: { limit, assumed: false };
}

/** The plan a limit is the limit of. */
export function planOf(limit: StorageLimit): StoragePlan {
	return limit === STORAGE_LIMITS.paid ? "paid" : "free";
}
