// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	AutoReply,
	AutoReplyAnswer,
	ImageSendersAnswer,
	Rule,
	RulesAnswer,
	TrustedSendersAnswer,
} from "../../shared/index";
import api from "../services/api";
import { queryKeys } from "./keys";

/** A filter as the app sends it: one that is new has no id yet. */
export type RuleDraft = Omit<Rule, "id"> & { id?: string };

/** The filters of a mailbox, in their order, and its blocked senders (ADR-0008). */
export function useRules(mailboxId: string | undefined, enabled = true) {
	return useQuery<RulesAnswer>({
		queryKey: mailboxId ? queryKeys.rules.list(mailboxId) : ["rules", "_disabled"],
		queryFn: () => api.getRules(mailboxId ?? ""),
		enabled: !!mailboxId && enabled,
	});
}

/** Replaces the filters with a list, in its order. The mailbox answers what it holds now. */
export function useSaveRules() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ mailboxId, rules }: { mailboxId: string; rules: RuleDraft[] }) =>
			api.saveRules(mailboxId, rules),
		onSuccess: (answer, { mailboxId }) => {
			client.setQueryData(queryKeys.rules.list(mailboxId), answer);
		},
	});
}

/** A sender for one of two lists; `offOther` takes it off the other one first (ADR-0035). */
interface ForOneList {
	mailboxId: string;
	sender: string;
	offOther?: boolean;
}

/** Both lists are read again, whatever became of it: one may have changed and not the other. */
function useOneList<T extends ForOneList>(change: (asked: T) => Promise<unknown>) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: change,
		onSettled: (_data, _error, { mailboxId }) =>
			Promise.all([
				client.invalidateQueries({ queryKey: queryKeys.rules.list(mailboxId), exact: true }),
				client.invalidateQueries({ queryKey: queryKeys.rules.trustedSenders(mailboxId) }),
			]),
	});
}

export const useBlockSender = () =>
	useOneList(
		async ({ mailboxId, sender, kind, offOther }: ForOneList & { kind?: "address" | "domain" }) => {
			if (offOther) await api.removeTrustedSender(mailboxId, sender);
			await api.blockSender(mailboxId, sender, kind);
		},
	);

/** Puts an address on the trusted senders of a mailbox (ADR-0035). */
export const useTrustSender = () =>
	useOneList(async ({ mailboxId, sender, offOther }: ForOneList) => {
		if (offOther) await api.unblockSender(mailboxId, sender);
		try {
			await api.addTrustedSender(mailboxId, sender);
		} catch (caught) {
			// Not trusted after all: a block that was taken off for it goes back on.
			if (offOther) await api.blockSender(mailboxId, sender, "address");
			throw caught;
		}
	});

/** Takes an address off them. */
export const useRemoveTrustedSender = () =>
	useOneList(({ mailboxId, sender }: ForOneList) => api.removeTrustedSender(mailboxId, sender));

/** The addresses whose proven mail the mailbox trusts (ADR-0035). */
export function useTrustedSenders(mailboxId: string) {
	return useQuery<TrustedSendersAnswer>({
		queryKey: queryKeys.rules.trustedSenders(mailboxId),
		queryFn: () => api.getTrustedSenders(mailboxId),
	});
}

export function useUnblockSender() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ mailboxId, sender }: { mailboxId: string; sender: string }) =>
			api.unblockSender(mailboxId, sender),
		onSuccess: (_data, { mailboxId }) =>
			client.invalidateQueries({ queryKey: queryKeys.rules.list(mailboxId), exact: true }),
	});
}

/** The automatic reply of a mailbox. */
export function useAutoReply(mailboxId: string | undefined) {
	return useQuery<AutoReplyAnswer>({
		queryKey: mailboxId ? queryKeys.rules.autoReply(mailboxId) : ["rules", "_disabled", "reply"],
		queryFn: () => api.getAutoReply(mailboxId ?? ""),
		enabled: !!mailboxId,
	});
}

/** Saves the automatic reply. The Worker asks for fresh proof: run it through `useFreshProof`. */
export function useSaveAutoReply() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ mailboxId, reply }: { mailboxId: string; reply: AutoReply }) =>
			api.saveAutoReply(mailboxId, reply),
		onSuccess: (answer, { mailboxId }) => {
			client.setQueryData(queryKeys.rules.autoReply(mailboxId), answer);
		},
	});
}

/** The addresses whose remote images the mailbox shows without being asked (ADR-0021). */
export function useImageSenders(mailboxId: string | undefined) {
	return useQuery<ImageSendersAnswer>({
		queryKey: mailboxId
			? queryKeys.rules.imageSenders(mailboxId)
			: ["rules", "_disabled", "image-senders"],
		queryFn: () => api.getImageSenders(mailboxId ?? ""),
		enabled: !!mailboxId,
	});
}

/**
 * Puts an address on the list, or takes it off. The answer for a message says whether its images
 * are shown, so the mailbox's messages are asked for again, with the list.
 */
function useImageSenderChange(change: (mailboxId: string, sender: string) => Promise<unknown>) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ mailboxId, sender }: { mailboxId: string; sender: string }) =>
			change(mailboxId, sender),
		onSuccess: (_data, { mailboxId }) =>
			Promise.all([
				client.invalidateQueries({ queryKey: queryKeys.rules.imageSenders(mailboxId) }),
				client.invalidateQueries({ queryKey: ["emails", mailboxId] }),
			]),
	});
}

export const useAddImageSender = () => useImageSenderChange(api.addImageSender);
export const useRemoveImageSender = () => useImageSenderChange(api.removeImageSender);
