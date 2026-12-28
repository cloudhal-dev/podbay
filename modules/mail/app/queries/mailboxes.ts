// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { isMailboxId } from "@podbay/contract/mailbox-id";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { sessionKeys } from "../host";
import { saveOnTop } from "../lib/mailbox-settings";
import api from "../services/api";
import type { Mailbox, MailboxSettings } from "../types/index";
import { defined } from "./defined";
import { queryKeys } from "./keys";

export function useMailboxes() {
	return useQuery<Mailbox[]>({
		queryKey: queryKeys.mailboxes.all,
		queryFn: () => api.listMailboxes() as Promise<Mailbox[]>,
	});
}

export function useMailbox(mailboxId: string | undefined) {
	return useQuery<Mailbox>({
		queryKey: mailboxId ? queryKeys.mailboxes.detail(mailboxId) : ["mailboxes", "_disabled"],
		queryFn: () => api.getMailbox(defined(mailboxId)) as Promise<Mailbox>,
		// A page saved with an address is replaced by its id's first (ADR-0049): nothing is asked by it.
		enabled: isMailboxId(mailboxId),
	});
}

export function useCreateMailbox() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ email, name }: { email: string; name: string }) =>
			api.createMailbox(email, name),
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: queryKeys.mailboxes.all });
			// The list of every mailbox, and the person's own (making one makes them its owner).
			qc.invalidateQueries({ queryKey: queryKeys.registry });
			qc.invalidateQueries({ queryKey: sessionKeys.me });
		},
	});
}

/**
 * Saves one change to a mailbox's settings. `change` is made on the app's copy; when another
 * save came first, the Worker refuses it and the settings are read again with the change made
 * on top (#32), so what the other person saved stays.
 */
export function useUpdateMailbox() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			mailboxId,
			change,
		}: {
			mailboxId: string;
			change: (settings: MailboxSettings) => MailboxSettings;
		}) =>
			saveOnTop({
				first: qc.getQueryData<Mailbox>(queryKeys.mailboxes.detail(mailboxId)),
				change,
				read: () => api.getMailbox(mailboxId),
				write: (settings, rev) => api.updateMailbox(mailboxId, settings, rev),
			}),
		// The save is over when the app holds what was saved: the two lists are read again before
		// the caller is told. Told earlier, a person who saved a signature and wrote at once got a
		// message without it.
		onSuccess: (_data, { mailboxId }) =>
			Promise.all([
				qc.invalidateQueries({ queryKey: queryKeys.mailboxes.detail(mailboxId) }),
				qc.invalidateQueries({ queryKey: queryKeys.mailboxes.all }),
			]),
	});
}

export function useDeleteMailbox() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (mailboxId: string) => api.deleteMailbox(mailboxId),
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: queryKeys.mailboxes.all });
			// The list of every mailbox, and the person's own (making one makes them its owner).
			qc.invalidateQueries({ queryKey: queryKeys.registry });
			qc.invalidateQueries({ queryKey: sessionKeys.me });
		},
	});
}
