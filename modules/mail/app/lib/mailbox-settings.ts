// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A save of a mailbox's settings, made as one change on top of what is stored (#32). The Worker
 * replaces the whole object and takes a save only when it names the `rev` it was made on; one
 * made on an older copy is refused with `SETTINGS_STALE`, so the settings are read again and the
 * one change is made on top of them. Another owner's save in the meantime is kept.
 */
import { SETTINGS_STALE } from "../../shared/index";
import type { MailboxSettings } from "../types/index";

/** The part of a mailbox a save starts from. */
export interface SettingsCopy {
	readonly settings?: MailboxSettings;
	readonly rev?: number;
}

/** How many times a save is made before the refusal is the answer. */
export const SAVE_TRIES = 3;

/** Whether an error is the Worker's answer to a save made on an older copy. */
export function isStaleSave(error: unknown): boolean {
	const answer = error as { status?: unknown; body?: { code?: unknown } } | null;
	return answer?.status === 409 && answer.body?.code === SETTINGS_STALE;
}

/**
 * Makes `change` on `first` (the app's copy) and saves it; when the save is refused as stale,
 * reads the settings again and makes the same change on what was read. A copy without a `rev`
 * is read again before the first save. Any other refusal, and the last stale one, is thrown.
 */
export async function saveOnTop<T>(options: {
	first: SettingsCopy | undefined;
	change: (settings: MailboxSettings) => MailboxSettings;
	read: () => Promise<SettingsCopy>;
	write: (settings: MailboxSettings, rev: number) => Promise<T>;
	tries?: number;
}): Promise<T> {
	const tries = options.tries ?? SAVE_TRIES;
	let copy =
		options.first && typeof options.first.rev === "number" ? options.first : await options.read();
	for (let tried = 1; ; tried++) {
		if (typeof copy.rev !== "number") throw new Error("The mailbox was read without its rev");
		try {
			return await options.write(options.change({ ...(copy.settings ?? {}) }), copy.rev);
		} catch (error) {
			if (!isStaleSave(error) || tried >= tries) throw error;
		}
		copy = await options.read();
	}
}
