// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useKumoToastManager } from "@cloudflare/kumo";
import { useConfirm } from "@podbay/ui/confirm";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Folders } from "../../shared/index";
import { t } from "../i18n/index";
import { onFreePlan } from "../lib/storage";
import { useInvalidateEmailData } from "../queries/emails";
import { refreshStorage, useMailboxStorage } from "../queries/storage";
import api from "../services/api";
import { useUIStore } from "./useUIStore";

/** A place is emptied in batches; this many calls is far more than any mailbox needs. */
const MOST_CALLS = 2000;

/**
 * Deleting all of Trash or Spam for good (ADR-0009), from the line above the place and from the
 * notice of a full mailbox (ADR-0040, decision 5). It asks first, with ADR-0009's question, and
 * says how much goes when it is known. On the Workers Free plan the question adds that deleting
 * many messages uses part of the day's writes of the whole account (ADR-0040, decision 9). The
 * mailbox deletes in batches, so `gone` says how far it is; what was deleted stays deleted.
 */
export function useEmptyPlace(mailboxId: string) {
	const confirm = useConfirm();
	const toasts = useKumoToastManager();
	const client = useQueryClient();
	const invalidate = useInvalidateEmailData();
	const { data: storage } = useMailboxStorage(mailboxId);
	const [gone, setGone] = useState<number | null>(null);

	async function empty(place: string, holds?: string) {
		const trash = place === Folders.TRASH;
		const question =
			holds === undefined
				? trash
					? t(
							"Everything in Trash will be deleted for good, with every file in it. This cannot be undone.",
						)
					: t("All spam will be deleted for good, with every file in it. This cannot be undone.")
				: t("{holds} will be deleted for good, with every file in them. This cannot be undone.", {
						holds,
					});
		const sure = await confirm({
			title: trash ? t("Empty Trash?") : t("Delete all spam?"),
			body: onFreePlan(storage)
				? t(
						"{question} Deleting many messages uses part of the day's writes of the whole account.",
						{
							question,
						},
					)
				: question,
			action: trash ? t("Empty Trash") : t("Delete all spam"),
			destructive: true,
		});
		if (!sure) return;
		setGone(0);
		// A conversation of this place that is open would be read from under itself.
		useUIStore.getState().closePanel();
		try {
			let before: string | undefined;
			let deleted = 0;
			for (let call = 0; call < MOST_CALLS; call++) {
				const answer = await api.emptyPlace(mailboxId, place, before);
				before = answer.before;
				deleted += answer.deleted;
				setGone(deleted);
				if (!answer.more) break;
			}
			toasts.add({ title: trash ? t("Trash is empty") : t("All spam is deleted") });
		} catch {
			toasts.add({
				title: t("Not everything could be deleted. What was deleted stays deleted."),
				variant: "error",
			});
		} finally {
			setGone(null);
			invalidate(mailboxId);
			refreshStorage(client, mailboxId);
		}
	}

	return { gone, empty };
}
