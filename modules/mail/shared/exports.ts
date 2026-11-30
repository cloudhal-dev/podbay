// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A mailbox's export and the report of a deleted mailbox (ADR-0032), as the Worker answers them
 * and the app shows them. Nothing here is mail: counts, sizes, times and Podbay's own ids.
 */

/** How long a finished export is kept, from when it was finished (decision 11, question 2). */
export const EXPORT_KEEP_HOURS = 72;

/** The codes an export's routes refuse with. */
export const EXPORT_CODES = {
	/** One export of the mailbox is being made already (decision 7). */
	running: "EXPORT_RUNNING",
	/** The mailbox is larger than an archive can be: 10,000 parts of 16 MiB (decision 7). */
	tooLarge: "EXPORT_TOO_LARGE",
	/** The export expired, failed or was deleted: there is nothing to download any more. */
	gone: "EXPORT_GONE",
} as const;

/** A deletion of a mailbox that did not finish: something is left, and deleting again goes on. */
export const DELETE_UNFINISHED_CODE = "DELETE_UNFINISHED";

/** The state of an export, as its person is shown it. */
export type ExportState = "running" | "ready" | "failed";

/** One export, as `GET …/exports` lists it to the person who asked for it. */
export interface ExportAnswer {
	id: string;
	state: ExportState;
	/** How many messages are in the archive so far, of how many. */
	done: number;
	total: number;
	/** The archive's size in bytes, once it is ready. */
	size: number | null;
	startedAt: string;
	/** When a ready or failed export is deleted. */
	expiresAt: string | null;
	/**
	 * Why a failed export failed, when the mailbox knows: `full`, the mailbox had no room for the
	 * rows an export writes while it is made (ADR-0027, ADR-0040). `null` otherwise.
	 */
	reason: "full" | null;
}

/**
 * The name the archive is saved under: `mailbox-export-`, the day the export started as eight
 * digits, `.zip`. Nothing of the mailbox, a message or a person.
 */
export function exportFileName(startedAt: string): string {
	const time = /^\d{4}-\d{2}-\d{2}T/.test(startedAt) ? Date.parse(startedAt) : Number.NaN;
	const day = Number.isNaN(time)
		? "00000000"
		: new Date(time).toISOString().slice(0, 10).replaceAll("-", "");
	return `mailbox-export-${day}.zip`;
}

/** What deleting a mailbox removed (decision 15). Counts only. */
export interface DeletionReport {
	/** Rows of the mailbox's own database, by table, counted before it was emptied. */
	rows: Record<string, number>;
	/** Objects of the bucket, by kind. `unnamed` were found by the listing under the mailbox's id. */
	objects: { originals: number; files: number; arrivals: number; exports: number; unnamed: number };
	/** Rows of the index: the mailbox, its memberships, keys' grants for it, its owners' marks. */
	index: { mailbox: number; memberships: number; keyGrants: number; ownerMarks: number };
	/** What is kept on purpose: the audit log's records of the mailbox. */
	kept: { audit: true };
	/** What was asked after the purge: the mailbox's object and the listing under its id. */
	checked: { rowsLeft: number; objectsListed: number };
}
