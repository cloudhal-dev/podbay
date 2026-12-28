// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How full a mailbox is, as the app shows it (ADR-0027, decisions 1, 2 and 10; ADR-0040,
 * decision 5). The Worker decides what is taken; these only say what the app offers and shows,
 * from what `GET …/storage` answered. `test/unit/storage-app.test.ts` holds them.
 */
import { STORAGE_LIMITS } from "@podbay/contract/storage-limit";
import { type MailboxStorage, takesAddedData } from "../../shared/index";

/** The size is read when a mailbox opens and when new mail arrives, at most once a minute. */
export const STORAGE_READ_EVERY_MS = 60_000;

/** How much of the limit is used, in percent with one decimal, never above 100. */
export function percentOf(storage: Pick<MailboxStorage, "used" | "limit">): number {
	if (!(storage.limit > 0)) return 100;
	return Math.min(100, Math.floor((storage.used * 1000) / storage.limit) / 10);
}

/**
 * A size in bytes as people read it, in the platform's units: a kilobyte is 1,000 bytes and a
 * gigabyte 1,000,000,000 (docs/cloudflare/ledger.json, `limit.durable_objects.gigabyte`), so a
 * mailbox of the Free plan's limit reads as "1 GB".
 */
export function sizeText(bytes: number, locale: string | undefined): string {
	const units: [number, string][] = [
		[1e9, "GB"],
		[1e6, "MB"],
		[1e3, "kB"],
	];
	for (const [size, unit] of units) {
		if (bytes >= size) {
			const value = bytes / size;
			const digits = value < 10 ? 1 : 0;
			const text = new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(
				Math.floor(value * 10 ** digits) / 10 ** digits,
			);
			return `${text} ${unit}`;
		}
	}
	return `${new Intl.NumberFormat(locale).format(Math.max(0, Math.floor(bytes)))} B`;
}

/** All a mailbox keeps, text and files, or `null` while the bucket's part is not known (ADR-0047). */
export function keptIn(storage: Pick<MailboxStorage, "used" | "files">): number | null {
	return storage.files === null ? null : storage.used + storage.files;
}

/** Whether a person's writes that add data are refused now: from 98 percent, or full. */
export function writesRefused(storage: MailboxStorage): boolean {
	return !takesAddedData({ used: storage.used, full: storage.state === "full" }, storage.limit);
}

/**
 * Whether a message's menu offers "Delete forever" in every place (ADR-0040, decision 5): while
 * the mailbox refuses new mail or is full, deleting for good is what gives room.
 */
export function offersDeleteForever(storage: MailboxStorage | undefined): boolean {
	return storage?.state === "refusing" || storage?.state === "full";
}

/** Whether moving to Trash is offered: not while the mailbox is full, which refuses it. */
export function offersTrash(storage: MailboxStorage | undefined): boolean {
	return storage?.state !== "full";
}

/** Whether the app sends a read mark: not while the mailbox is full (ADR-0040, decision 5). */
export function sendsReadMarks(storage: MailboxStorage | undefined): boolean {
	return storage?.state !== "full";
}

/** Whether the instance's limit is the Free plan's, with its daily allowance of writes. */
export function onFreePlan(storage: Pick<MailboxStorage, "limit"> | undefined): boolean {
	return storage?.limit === STORAGE_LIMITS.free;
}
