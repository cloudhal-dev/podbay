// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Checkbox, LayerDialog, useKumoToastManager } from "@cloudflare/kumo";
import { type ReactNode, useState } from "react";
import { Folders, isAddress } from "../../shared/index";
import { t } from "../i18n/index";
import { useInvalidateEmailData } from "../queries/emails";
import api, { refusalWords } from "../services/api";
import type { Email, Mailbox } from "../types/index";
import { useTrust } from "./useTrust";

/** What a message's menu and its warning offer about phishing. Each is left out where it does not apply. */
export interface PhishingActions {
	onReportPhishing?: () => void;
	onNotPhishing?: () => void;
}

/**
 * "Report phishing" and "Not phishing" for a message that is being read (ADR-0034).
 *
 * Reporting is one call to the mailbox: the message is marked for everyone who uses it and moved
 * to Spam, with no Undo (decision 2). It is offered to whoever may change mail, on a message that
 * arrived and is not marked yet. The dialog asks first; an owner of the mailbox, and only an owner,
 * is also offered to block the sender's address, not ticked, with what that may cost (decision 8):
 * ticked, it calls the route that blocks a sender today, which decides the right as it does now.
 * "Not phishing" is an owner's (decision 7) and moves nothing. The Worker decides both; hiding a
 * choice here is a convenience. Nothing is sent anywhere (decision 10).
 */
export function usePhishing(
	mailboxId: string | undefined,
	mailbox: Mailbox | undefined,
	/** After the report, with the message: what was on screen leaves for Spam. */
	onReported?: (message: Email) => void,
): { actionsFor: (message: Email) => PhishingActions; dialog: ReactNode } {
	const isOwner = mailbox?.role === "owner";
	const mayChange = mailbox?.role === "owner" || mailbox?.role === "sender";
	const own = mailbox?.email?.toLowerCase();
	const invalidate = useInvalidateEmailData();
	const { block: blockSender } = useTrust(mailboxId);
	const toasts = useKumoToastManager();
	const [asking, setAsking] = useState<Email | null>(null);
	const [block, setBlock] = useState(false);
	const [busy, setBusy] = useState(false);
	const address = (asking?.sender ?? "").trim().toLowerCase();
	// The block is offered for one whole address that is not the mailbox's own.
	const mayBlock = isOwner && isAddress(address) && address !== own;

	async function report() {
		if (!mailboxId || asking === null) return;
		const message = asking;
		setBusy(true);
		try {
			await api.reportPhishing(mailboxId, message.id);
		} catch (caught) {
			setBusy(false);
			setAsking(null);
			toasts.add({
				title: refusalWords(caught, t("The message could not be reported.")),
				variant: "error",
			});
			return;
		}
		// The question is answered before the block may ask one of its own: a trusted sender is
		// taken off that list first (ADR-0035).
		setBusy(false);
		setAsking(null);
		let blocked = false;
		if (mayBlock && block) {
			try {
				blocked = await blockSender(address, "address");
			} catch {
				toasts.add({ title: t("The sender could not be blocked."), variant: "error" });
			}
		}
		invalidate(mailboxId);
		toasts.add({
			title: t("Reported as phishing and moved to Spam."),
			description: blocked ? t("{address} is blocked", { address }) : undefined,
		});
		onReported?.(message);
	}

	async function notPhishing(message: Email) {
		if (!mailboxId) return;
		try {
			await api.clearPhishing(mailboxId, message.id);
			invalidate(mailboxId);
			toasts.add({ title: t("The phishing mark is taken off.") });
		} catch (caught) {
			toasts.add({
				title: refusalWords(caught, t("The mark could not be taken off.")),
				variant: "error",
			});
		}
	}

	function actionsFor(message: Email): PhishingActions {
		if (!mailboxId || !mayChange) return {};
		const sender = (message.sender ?? "").trim().toLowerCase();
		// Only a message that arrived: not one written, sent or waiting here.
		const received =
			sender !== own &&
			message.folder_id !== Folders.SENT &&
			message.folder_id !== Folders.DRAFT &&
			message.folder_id !== Folders.SCHEDULED;
		const marked = (message.phishing ?? null) !== null;
		return {
			...(received && !marked
				? {
						onReportPhishing: () => {
							setBlock(false);
							setAsking(message);
						},
					}
				: {}),
			...(marked && isOwner ? { onNotPhishing: () => void notPhishing(message) } : {}),
		};
	}

	const dialog = (
		<LayerDialog.Alert
			open={asking !== null}
			onOpenChange={(open) => {
				if (!open && !busy) setAsking(null);
			}}
		>
			<LayerDialog.Content size="sm">
				<LayerDialog.Title>{t("Report this message as phishing?")}</LayerDialog.Title>
				<LayerDialog.Body>
					<div className="space-y-3">
						<p className="text-sm text-kumo-strong">
							{t(
								"It moves to Spam and is marked for everyone who uses this mailbox, with its links and pictures off wherever it opens. Nothing is sent to anyone.",
							)}
						</p>
						{mayBlock && (
							<>
								<Checkbox
									label={t("Also block {address}", { address })}
									checked={block}
									onCheckedChange={(checked) => setBlock(checked === true)}
								/>
								<p className="text-sm text-kumo-subtle">
									{t(
										"A message that pretends to be someone else may carry their real address. Blocking it sends their real mail to Spam too.",
									)}
								</p>
							</>
						)}
					</div>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t("Cancel")}>
					<LayerDialog.Action variant="destructive" loading={busy} onClick={() => void report()}>
						{t("Report phishing")}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Alert>
	);

	return { actionsFor, dialog };
}
