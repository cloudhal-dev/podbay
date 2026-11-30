// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { useConfirm } from "@podbay/ui/confirm";
import { useState } from "react";
import { TEMPLATE_LIMITS, type TemplateEntry } from "../../../shared/templates";
import { t } from "../../i18n/index";
import { useDeleteTemplate, useTemplates, useUpdateTemplate } from "../../queries/templates";
import { refusalWords } from "../../services/api";
import TemplateNameDialog from "../TemplateNameDialog";

/**
 * The person's own templates (ADR-0025, decision 11): each by name, with rename and delete, and
 * delete after the app's own question. They are the person's, not the mailbox's, so the same
 * list is here in every mailbox; they are made and replaced from the writing window's menu.
 */
export default function TemplateSettings() {
	const { data: templates, isPending, isError } = useTemplates();
	const update = useUpdateTemplate();
	const remove = useDeleteTemplate();
	const confirm = useConfirm();
	const toasts = useKumoToastManager();
	const [renaming, setRenaming] = useState<TemplateEntry | null>(null);

	async function deleting(template: TemplateEntry) {
		const sure = await confirm({
			title: t("Delete the template {name}?", { name: template.name }),
			body: t("It can no longer be put into a message. Messages already written keep their text."),
			action: t("Delete template"),
			destructive: true,
		});
		if (!sure) return;
		try {
			await remove.mutateAsync(template.id);
			toasts.add({ title: t("Template deleted") });
		} catch (caught) {
			toasts.add({
				title: refusalWords(caught, t("The template could not be deleted.")),
				variant: "error",
			});
		}
	}

	return (
		<div>
			<p className="m-0 border-b border-kumo-line pb-4 text-xs text-kumo-subtle">
				{t(
					"Templates are your own: the same ones in every mailbox, and nobody else sees them. Save one from the Templates menu of the writing window. {limit} at most.",
					{ limit: TEMPLATE_LIMITS.count },
				)}
			</p>
			{isPending ? (
				<div className="flex justify-center py-10">
					<Loader />
				</div>
			) : isError ? (
				<p role="alert" className="m-0 py-10 text-center text-sm text-kumo-danger">
					{t("Your templates could not be loaded.")}
				</p>
			) : templates.length === 0 ? (
				<p className="m-0 py-10 text-center text-sm text-kumo-subtle">
					{t("You have no templates yet.")}
				</p>
			) : (
				<ul aria-label={t("Templates")} className="m-0 list-none p-0">
					{templates.map((template) => (
						<li
							key={template.id}
							className="flex items-center gap-2 border-b border-kumo-line py-2 text-sm"
						>
							<span className="min-w-0 flex-1 break-words text-kumo-default">{template.name}</span>
							<Button
								variant="ghost"
								size="sm"
								aria-label={t("Rename {name}", { name: template.name })}
								onClick={() => setRenaming(template)}
							>
								{t("Rename")}
							</Button>
							<Button
								variant="ghost"
								size="sm"
								aria-label={t("Delete {name}", { name: template.name })}
								onClick={() => void deleting(template)}
							>
								{t("Delete")}
							</Button>
						</li>
					))}
				</ul>
			)}
			<TemplateNameDialog
				open={renaming !== null}
				onOpenChange={(open) => {
					if (!open) setRenaming(null);
				}}
				title={t("Rename the template")}
				description={t("Only the name changes; the text stays as it is.")}
				action={t("Rename")}
				failed={t("The template could not be renamed.")}
				initialName={renaming?.name ?? ""}
				onName={async (name) => {
					if (renaming === null) return;
					await update.mutateAsync({ id: renaming.id, name });
					toasts.add({ title: t("Template renamed") });
				}}
			/>
		</div>
	);
}
