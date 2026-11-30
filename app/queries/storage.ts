// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { MailboxStorage } from "@podbay/mail/shared";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { readStorageLimit } from "~/lib/session";
import { STORAGE_READ_EVERY_MS } from "~/lib/storage";
import api from "~/services/api";
import { defined } from "./defined";
import { queryKeys } from "./keys";

/**
 * How full a mailbox is (ADR-0027, decision 10): read when the mailbox opens, and again when the
 * mailbox says mail arrived or went (`refreshStorage`), at most once a minute. A reader is a
 * member too, so every member asks.
 */
export function useMailboxStorage(mailboxId: string | undefined) {
	return useQuery<MailboxStorage>({
		queryKey: mailboxId ? queryKeys.storage.mailbox(mailboxId) : ["storage", "_disabled"],
		queryFn: () => api.getStorage(defined(mailboxId)),
		enabled: !!mailboxId,
		staleTime: STORAGE_READ_EVERY_MS,
		refetchOnWindowFocus: false,
	});
}

/** Reads the size again when the last reading is a minute old or more; sooner, nothing. */
export function refreshStorage(client: QueryClient, mailboxId: string, now = Date.now()): void {
	const queryKey = queryKeys.storage.mailbox(mailboxId);
	const state = client.getQueryState(queryKey);
	if (state !== undefined && now - state.dataUpdatedAt < STORAGE_READ_EVERY_MS) return;
	void client.invalidateQueries({ queryKey });
}

/** The instance's limit, for whoever manages the instance (ADR-0027, decision 4). */
export function useStorageLimit(enabled = true) {
	return useQuery({
		queryKey: queryKeys.storage.limit,
		queryFn: readStorageLimit,
		enabled,
	});
}
