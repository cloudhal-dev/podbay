// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, LayerDialog, useKumoToastManager } from "@cloudflare/kumo";
import { refusalWords } from "@podbay/client/requests";
import { rich } from "@podbay/i18n/rich";
import { useDeleteMailbox, useFolders } from "@podbay/mail/app";
import { Folders } from "@podbay/mail/shared";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useFreshProof } from "~/components/FreshProof";
import { plural, t } from "~/i18n";

/**
 * The danger area of a mailbox's page, apart from everything else on it: deleting the mailbox and
 * all its mail, for an owner of it, after a question. A manager who is not an owner is told so,
 * and does not see the button (the Worker's `mailbox.manage`).
 */
export default function DeleteMailbox({
	mailboxId,
	address,
	isOwner,
}: {
	mailboxId: string;
	/** The mailbox's own address, which the question names. */
	address: string;
	isOwner: boolean;
}) {
	const toasts = useKumoToastManager();
	const navigate = useNavigate();
	const withFreshProof = useFreshProof();
	const deleteMailbox = useDeleteMailbox();
	const [asking, setAsking] = useState(false);
	// What waits to leave the mailbox is said first: a deleted mailbox sends nothing (ADR-0016).
	const { data: places = [] } = useFolders(asking ? mailboxId : undefined);
	const waiting = places.find((place) => place.id === Folders.SCHEDULED)?.waiting ?? 0;

	async function remove() {
		try {
			const report = await withFreshProof(() => deleteMailbox.mutateAsync(mailboxId));
			// What went, as the Worker counted it (ADR-0032, decision 15): rows and stored files.
			const rows = Object.values(report?.rows ?? {}).reduce((sum, n) => sum + n, 0);
			const files = Object.values(report?.objects ?? {}).reduce((sum, n) => sum + n, 0);
			toasts.add({
				title: t("Mailbox deleted"),
				description: plural(
					files,
					"{rows} rows and {count} stored file were removed.",
					"{rows} rows and {count} stored files were removed.",
					{ rows },
				),
			});
			setAsking(false);
			await navigate({ to: "/admin/mailboxes" });
		} catch (error) {
			// Not wholly deleted: the Worker says so with `DELETE_UNFINISHED`, and deleting again
			// goes on from what is left.
			toasts.add({ title: refusalWords(error, t("Failed to delete mailbox")), variant: "error" });
		}
	}

	return (
		<section aria-labelledby="danger" className="pt-2">
			<h2 id="danger" className="m-0 mb-2 text-base font-semibold text-kumo-danger">
				{t("Danger area")}
			</h2>
			<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-kumo-danger/40 bg-kumo-base px-4 py-3">
				<div className="min-w-0 flex-1 basis-64">
					<h3 className="m-0 text-sm font-medium text-kumo-default">{t("Delete this mailbox")}</h3>
					<p className="m-0 mt-0.5 text-sm text-kumo-subtle">
						{isOwner
							? t("The mailbox and every message in it are deleted. This cannot be undone.")
							: t("Only an owner of this mailbox can delete it.")}
					</p>
				</div>
				{isOwner && (
					<Button variant="destructive" onClick={() => setAsking(true)}>
						{t("Delete mailbox")}
					</Button>
				)}
			</div>
			<LayerDialog.Alert open={asking} onOpenChange={setAsking}>
				<LayerDialog.Content size="sm">
					<LayerDialog.Title>{t("Delete this mailbox?")}</LayerDialog.Title>
					<LayerDialog.Body>
						<p className="text-sm text-kumo-strong">
							{rich("{mailbox} and every message in it will be deleted. This cannot be undone.", {
								mailbox: <strong className="text-kumo-default">{address}</strong>,
							})}
						</p>
						{waiting > 0 && (
							<p className="mt-2 text-sm text-kumo-strong">
								{plural(
									waiting,
									"{count} message is waiting to be sent from it. It will not be sent.",
									"{count} messages are waiting to be sent from it. They will not be sent.",
								)}
							</p>
						)}
					</LayerDialog.Body>
					<LayerDialog.Actions dismissLabel={t("Cancel")}>
						<LayerDialog.Action
							variant="destructive"
							loading={deleteMailbox.isPending}
							onClick={() => void remove()}
						>
							{t("Delete")}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				</LayerDialog.Content>
			</LayerDialog.Alert>
		</section>
	);
}
