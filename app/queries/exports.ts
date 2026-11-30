// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { ExportAnswer } from "@podbay/mail/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "~/services/api";
import { queryKeys } from "./keys";

/** How often the list is asked again while an export is being made. */
const WHILE_RUNNING_MS = 5_000;

/**
 * The signed-in person's exports of a mailbox (ADR-0032): theirs alone, as the Worker answers.
 * While one is being made the list is asked again every few seconds, and not otherwise.
 */
export function useExports(mailboxId: string, enabled = true) {
	return useQuery<ExportAnswer[]>({
		queryKey: queryKeys.exports(mailboxId),
		queryFn: () => api.listExports(mailboxId),
		enabled: mailboxId !== "" && enabled,
		refetchInterval: (query) =>
			query.state.data?.some((one) => one.state === "running") ? WHILE_RUNNING_MS : false,
	});
}

/** Asks for an export; the caller runs it through `useFreshProof()`. */
export function useAskExport(mailboxId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: () => api.askExport(mailboxId),
		onSettled: () => client.invalidateQueries({ queryKey: queryKeys.exports(mailboxId) }),
	});
}

export function useDeleteExport(mailboxId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (exportId: string) => api.deleteExport(mailboxId, exportId),
		onSettled: () => client.invalidateQueries({ queryKey: queryKeys.exports(mailboxId) }),
	});
}
