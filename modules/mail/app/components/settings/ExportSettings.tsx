// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { useConfirm } from "@podbay/ui/confirm";
import { EXPORT_KEEP_HOURS, type ExportAnswer } from "../../../shared/index";
import { useFreshProof } from "../../host";
import { dateLanguage, plural, t } from "../../i18n/index";
import { postExportDownload } from "../../lib/exports";
import { formatBytes, formatDetailDate } from "../../lib/utils";
import { useAskExport, useDeleteExport, useExports } from "../../queries/exports";
import api, { refusalWords } from "../../services/api";
import Row from "./Row";

/**
 * Exporting the mailbox (ADR-0032): an owner asks for one archive of every message, as standard
 * `.eml` files with a `manifest.json`, made by the mailbox in the background. Only the person who
 * asked sees it here and may download it, with fresh proof, until it expires. The Worker decides
 * all of it; this screen only says what it answered.
 */
export default function ExportSettings({
	mailboxId,
	isOwner,
}: {
	mailboxId: string;
	isOwner: boolean;
}) {
	const toasts = useKumoToastManager();
	const withFreshProof = useFreshProof();
	const confirm = useConfirm();
	const exports = useExports(mailboxId, isOwner);
	const ask = useAskExport(mailboxId);
	const remove = useDeleteExport(mailboxId);
	const running = exports.data?.some((one) => one.state === "running") ?? false;

	async function start() {
		try {
			await withFreshProof(() => ask.mutateAsync());
			toasts.add({ title: t("The export has started. It is listed here when it is ready.") });
		} catch (error) {
			toasts.add({
				title: refusalWords(error, t("The export could not be started")),
				variant: "error",
			});
		}
	}

	async function download(one: ExportAnswer) {
		try {
			// Asked in JSON first, so fresh proof is asked for here and not as a page.
			await withFreshProof(() => api.checkExportDownload(mailboxId, one.id));
			postExportDownload(mailboxId, one.id);
		} catch (error) {
			toasts.add({
				title: refusalWords(error, t("The export could not be downloaded")),
				variant: "error",
			});
		}
	}

	async function deleteOne(one: ExportAnswer) {
		const yes = await confirm({
			title: t("Delete this export?"),
			body: t("The archive is deleted from this instance. The mail in the mailbox stays."),
			action: t("Delete export"),
			destructive: true,
		});
		if (!yes) return;
		try {
			await remove.mutateAsync(one.id);
			toasts.add({ title: t("The export is deleted") });
		} catch (error) {
			toasts.add({
				title: refusalWords(error, t("The export could not be deleted")),
				variant: "error",
			});
		}
	}

	return (
		<Row
			name={t("Export")}
			about={t(
				"One archive of every message in this mailbox, as standard message files, for you alone. It is kept for {hours} hours once it is ready.",
				{ hours: EXPORT_KEEP_HOURS },
			)}
		>
			{!isOwner ? (
				<p className="m-0 text-xs text-kumo-subtle">
					{t("An owner of this mailbox can export it.")}
				</p>
			) : (
				<div className="flex flex-col gap-3">
					<div>
						<Button variant="secondary" loading={ask.isPending} disabled={running} onClick={start}>
							{t("Export the mailbox")}
						</Button>
					</div>
					{exports.isLoading && <Loader size="sm" />}
					{exports.isError && (
						<p role="alert" className="m-0 text-xs text-kumo-danger">
							{t("Your exports could not be loaded")}
						</p>
					)}
					{exports.data?.length === 0 && (
						<p className="m-0 text-xs text-kumo-subtle">
							{t("You have no export of this mailbox.")}
						</p>
					)}
					{exports.data && exports.data.length > 0 && (
						<ul aria-label={t("Your exports")} className="m-0 flex list-none flex-col gap-2 p-0">
							{exports.data.map((one) => (
								<li
									key={one.id}
									className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-kumo-line px-3 py-2"
								>
									<span className="min-w-0 text-sm">{describeExport(one)}</span>
									<span className="flex gap-2">
										{one.state === "ready" && (
											<Button variant="primary" onClick={() => download(one)}>
												{t("Download")}
											</Button>
										)}
										{one.state !== "running" && (
											<Button variant="secondary" onClick={() => deleteOne(one)}>
												{t("Delete")}
											</Button>
										)}
									</span>
								</li>
							))}
						</ul>
					)}
				</div>
			)}
		</Row>
	);
}

/** What an export is, in one line: its state, how far it is, its size and when it goes. */
function describeExport(one: ExportAnswer): string {
	const started = formatDetailDate(one.startedAt, dateLanguage());
	if (one.state === "running") {
		return plural(
			one.total,
			"Started {started}: {done} of {count} message so far",
			"Started {started}: {done} of {count} messages so far",
			{ started, done: one.done },
		);
	}
	if (one.state === "failed" && one.reason === "full") {
		// The mailbox had no room for the rows an export writes while it is made (ADR-0027).
		return t("Started {started}: this mailbox is full. Delete mail for good, then export again.", {
			started,
		});
	}
	if (one.state === "failed") {
		return t("Started {started}: it could not be made. Delete it and try again.", { started });
	}
	return t("Started {started}: {size}, until {until}", {
		started,
		size: formatBytes(one.size ?? 0),
		until: formatDetailDate(one.expiresAt ?? one.startedAt, dateLanguage()),
	});
}
