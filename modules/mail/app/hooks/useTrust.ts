// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useKumoToastManager } from "@cloudflare/kumo";
import { useConfirm } from "@podbay/ui/confirm";
import { TRUSTED_SENDER_CODES } from "../../shared/index";
import { t } from "../i18n/index";
import { wholeWords } from "../lib/whole-words";
import { useBlockSender, useTrustSender } from "../queries/rules";
import { ApiError, refusalWords } from "../services/api";

/** Whether the mailbox refused because the address is on the other of the two lists. */
const onTheOtherList = (caught: unknown): boolean =>
	caught instanceof ApiError && caught.body.code === TRUSTED_SENDER_CODES.both;

/**
 * Trusting an address and blocking a sender (ADR-0035, ADR-0008), for an owner of the mailbox.
 * An address is never on both lists: the mailbox refuses the second of the two, and the app
 * then offers to take it off the other list first (ADR-0035, decision 4).
 */
export function useTrust(mailboxId: string | undefined) {
	const blockSender = useBlockSender();
	const trustSender = useTrustSender();
	const confirm = useConfirm();
	const toasts = useKumoToastManager();

	/** Puts an address on the trusted senders, and says what became of it. */
	async function trust(address: string): Promise<void> {
		if (!mailboxId) return;
		try {
			try {
				await trustSender.mutateAsync({ mailboxId, sender: address });
			} catch (caught) {
				if (!onTheOtherList(caught)) throw caught;
				const sure = await confirm({
					title: t("Unblock {address} and trust it?", { address }),
					body: t("This address is blocked. A sender is never both blocked and trusted."),
					action: t("Unblock and trust"),
				});
				if (!sure) return;
				await trustSender.mutateAsync({ mailboxId, sender: address, offOther: true });
			}
			toasts.add({
				title: wholeWords(t("Mail proven to be from {address} is trusted", { address })),
			});
		} catch (caught) {
			toasts.add({
				title: refusalWords(caught, t("The sender could not be trusted.")),
				variant: "error",
			});
		}
	}

	/**
	 * Blocks a sender. Resolves to false when it is a trusted sender and the person left it one;
	 * throws when it could not be done, and the caller says so where it asked.
	 */
	async function block(sender: string, kind?: "address" | "domain"): Promise<boolean> {
		if (!mailboxId) return false;
		try {
			await blockSender.mutateAsync({ mailboxId, sender, kind });
		} catch (caught) {
			if (!onTheOtherList(caught)) throw caught;
			const sure = await confirm({
				title: t("Stop trusting {address} and block it?", { address: sender }),
				body: t("This address is a trusted sender. A sender is never both blocked and trusted."),
				action: t("Stop trusting and block"),
			});
			if (!sure) return false;
			await blockSender.mutateAsync({ mailboxId, sender, kind, offOther: true });
		}
		return true;
	}

	return { trust, block, isBlocking: blockSender.isPending };
}
