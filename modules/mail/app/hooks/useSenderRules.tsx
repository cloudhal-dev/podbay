// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useKumoToastManager } from "@cloudflare/kumo";
import { useConfirm } from "@podbay/ui/confirm";
import { type ReactNode, useState } from "react";
import { Folders, isAddress, type RuleConditions } from "../../shared/index";
import FilterDialog from "../components/rules/FilterDialog";
import { t } from "../i18n/index";
import { wholeWords } from "../lib/whole-words";
import {
	useAddImageSender,
	useRemoveImageSender,
	useRules,
	useUnblockSender,
} from "../queries/rules";
import { refusalWords } from "../services/api";
import type { Email, Mailbox } from "../types/index";
import { useTrust } from "./useTrust";

/** What a message's menu offers about its sender (ADR-0008). Each is left out where it does not apply. */
export interface SenderRuleActions {
	onBlockSender?: () => void;
	onUnblockSender?: () => void;
	onFilterLikeThis?: () => void;
	onAlwaysShowImages?: () => void;
	onStopShowingImages?: () => void;
}

/**
 * "Block the sender" and "Filter messages like this" for a message that is being read, and
 * "Always show images from this sender" or "Stop showing them" for its images (ADR-0021). Each
 * changes the mailbox's rules, which is the owner's: anyone else is offered none, and the
 * Worker would refuse them. A block is asked about first, in the app's own dialog, because it
 * acts on mail nobody has seen yet.
 */
export function useSenderRules(
	mailboxId: string | undefined,
	mailbox: Mailbox | undefined,
): { actionsFor: (message: Email) => SenderRuleActions; dialog: ReactNode } {
	const isOwner = mailbox?.role === "owner";
	const { data } = useRules(mailboxId, isOwner);
	const { block: blockSender } = useTrust(mailboxId);
	const unblockSender = useUnblockSender();
	const addImageSender = useAddImageSender();
	const removeImageSender = useRemoveImageSender();
	const confirm = useConfirm();
	const toasts = useKumoToastManager();
	const [like, setLike] = useState<RuleConditions | null>(null);
	const blocked = data?.blocked ?? [];

	async function block(address: string) {
		if (!mailboxId) return;
		const sure = await confirm({
			title: t("Block {address}?", { address }),
			body: t(
				"Mail from this address will go to Spam when it arrives, for everyone who uses this mailbox. Mail that is already here stays where it is, and the sender is not told.",
			),
			action: t("Block"),
		});
		if (!sure) return;
		try {
			// This address and nothing more: the Worker refuses anything that is not one.
			if (await blockSender(address, "address")) {
				toasts.add({ title: wholeWords(t("{address} is blocked", { address })) });
			}
		} catch {
			toasts.add({ title: t("The sender could not be blocked."), variant: "error" });
		}
	}

	async function unblock(address: string) {
		if (!mailboxId) return;
		try {
			await unblockSender.mutateAsync({ mailboxId, sender: address });
			toasts.add({ title: t("{address} is no longer blocked", { address }) });
		} catch {
			toasts.add({ title: t("The sender could not be unblocked"), variant: "error" });
		}
	}

	async function alwaysShowImages(address: string) {
		if (!mailboxId) return;
		try {
			await addImageSender.mutateAsync({ mailboxId, sender: address });
			toasts.add({ title: t("Images from {address} are always shown", { address }) });
		} catch (caught) {
			toasts.add({
				title: refusalWords(caught, t("The images could not be shown always.")),
				variant: "error",
			});
		}
	}

	async function stopShowingImages(address: string) {
		if (!mailboxId) return;
		try {
			await removeImageSender.mutateAsync({ mailboxId, sender: address });
			toasts.add({ title: t("Images from {address} are no longer shown always", { address }) });
		} catch (caught) {
			toasts.add({
				title: refusalWords(caught, t("The sender could not be taken off the list.")),
				variant: "error",
			});
		}
	}

	/**
	 * What the bar over a message's images offers about its sender (ADR-0021): the list is the
	 * mailbox's, so only an owner changes it, and only for one whole address. A message in Spam
	 * never shows its images by itself, so nothing about the list is offered there.
	 */
	function imageActionsFor(message: Email, address: string): SenderRuleActions {
		// A message reported as phishing offers nothing about images (ADR-0034, decision 6).
		if (!isOwner || !mailboxId || (message.phishing ?? null) !== null) return {};
		if (message.remote_images === "sender") {
			return { onStopShowingImages: () => void stopShowingImages(address) };
		}
		if (message.folder_id === Folders.SPAM || !isAddress(address)) return {};
		return { onAlwaysShowImages: () => void alwaysShowImages(address) };
	}

	function actionsFor(message: Email): SenderRuleActions {
		const address = (message.sender ?? "").trim().toLowerCase();
		const own = address === mailbox?.email?.toLowerCase();
		if (!isOwner || !mailboxId || address === "" || own) return {};
		const images = imageActionsFor(message, address);
		if (data === undefined) return images;
		const byAddress = blocked.some((one) => one.sender === address);
		const byDomain = blocked.some((one) => one.sender === address.slice(address.lastIndexOf("@")));
		return {
			// A sender whose whole domain is blocked is unblocked in the settings, where the
			// domain is listed: unblocking one address would change nothing. A sender that is not
			// one whole address is offered no block: the dialog says "this address".
			...(byAddress
				? { onUnblockSender: () => void unblock(address) }
				: byDomain || !isAddress(address)
					? {}
					: { onBlockSender: () => void block(address) }),
			onFilterLikeThis: () => setLike({ from: { match: "is", value: address } }),
			...images,
		};
	}

	const dialog =
		isOwner && mailboxId ? (
			<FilterDialog
				open={like !== null}
				onOpenChange={(open) => {
					if (!open) setLike(null);
				}}
				mailboxId={mailboxId}
				rules={data?.rules ?? []}
				like={like ?? undefined}
			/>
		) : null;

	return { actionsFor, dialog };
}
