// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { useQuery } from "@tanstack/react-query";
import api from "../services/api";
import type { Folder } from "../types/index";
import { defined } from "./defined";
import { queryKeys } from "./keys";

/**
 * How many messages arrived and are not filed yet, and since when (ADR-0030, decision 10). Asked
 * with the Inbox and as often as its list; under the folders' key, so whatever reads the places
 * again reads this too.
 */
export function useWaitingArrivals(
	mailboxId: string | undefined,
	options: { enabled: boolean; refetchInterval?: number },
) {
	return useQuery({
		queryKey: mailboxId ? queryKeys.folders.arrivals(mailboxId) : ["folders", "_disabled"],
		queryFn: () => api.waitingArrivals(defined(mailboxId)),
		enabled: !!mailboxId && options.enabled,
		refetchInterval: options.refetchInterval,
	});
}

export function useFolders(mailboxId: string | undefined) {
	return useQuery<Folder[]>({
		queryKey: mailboxId ? queryKeys.folders.list(mailboxId) : ["folders", "_disabled"],
		queryFn: () => api.listFolders(defined(mailboxId)) as Promise<Folder[]>,
		enabled: !!mailboxId,
	});
}
