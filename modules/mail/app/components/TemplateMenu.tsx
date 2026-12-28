// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, DropdownMenu, useKumoToastManager } from "@cloudflare/kumo";
import { ArrowsClockwiseIcon, FloppyDiskBackIcon, NotepadIcon } from "@phosphor-icons/react";
import { useConfirm } from "@podbay/ui/confirm";
import { useState } from "react";
import { charactersOf, TEMPLATE_LIMITS } from "../../shared/index";
import { t } from "../i18n/index";
import { templateFrom, templateToInsert } from "../lib/templates";
import {
	useCreateTemplate,
	useTemplateBody,
	useTemplates,
	useUpdateTemplate,
} from "../queries/templates";
import { refusalWords } from "../services/api";
import TemplateNameDialog from "./TemplateNameDialog";

/**
 * The Templates menu of the writing window (ADR-0025, decision 10): the person's templates by
 * name, each put into the message at the cursor; "Save as template", which asks a name in the
 * app's own dialog; and "Replace a template" with what is written. What is saved is the
 * person's own words (`templateFrom`), and what is put in is cleaned (`templateToInsert`). The
 * subject is not part of a template.
 */
export default function TemplateMenu({
	body,
	onInsert,
	disabled,
}: {
	/** The message's body as it is now. */
	body: string;
	/** Puts cleaned HTML into the message at the cursor. */
	onInsert: (html: string) => void;
	disabled?: boolean;
}) {
	const [open, setOpen] = useState(false);
	const [naming, setNaming] = useState(false);
	const { data: templates = [] } = useTemplates(open);
	const bodyOf = useTemplateBody();
	const create = useCreateTemplate();
	const update = useUpdateTemplate();
	const confirm = useConfirm();
	const toasts = useKumoToastManager();

	async function insert(id: string) {
		try {
			onInsert(templateToInsert((await bodyOf(id)).html));
		} catch (caught) {
			toasts.add({
				title: refusalWords(caught, t("The template could not be put in.")),
				variant: "error",
			});
		}
	}

	/** What would be saved, or `null` after saying why nothing can be. */
	function ownWords(): string | null {
		const own = templateFrom(body, t("Forwarded message:"));
		if (own === "") {
			toasts.add({
				title: t("Write something first: there is nothing to save."),
				variant: "error",
			});
			return null;
		}
		if (charactersOf(own) > TEMPLATE_LIMITS.html) {
			toasts.add({ title: t("This message is too long to save as a template."), variant: "error" });
			return null;
		}
		return own;
	}

	async function replace(id: string, name: string) {
		const own = ownWords();
		if (own === null) return;
		const sure = await confirm({
			title: t("Replace the template {name}?", { name }),
			body: t(
				"It gets what is written here in place of its text. Its old text cannot be brought back.",
			),
			action: t("Replace template"),
		});
		if (!sure) return;
		try {
			await update.mutateAsync({ id, html: own });
			toasts.add({ title: t("Template replaced") });
		} catch (caught) {
			toasts.add({
				title: refusalWords(caught, t("The template could not be saved.")),
				variant: "error",
			});
		}
	}

	return (
		<>
			<DropdownMenu open={open} onOpenChange={setOpen}>
				<DropdownMenu.Trigger
					render={
						<Button
							type="button"
							variant="ghost"
							shape="square"
							size="sm"
							icon={<NotepadIcon size={18} />}
							disabled={disabled}
							aria-label={t("Templates")}
						/>
					}
				/>
				<DropdownMenu.Content align="center">
					<DropdownMenu.Group>
						<DropdownMenu.Label>{t("Templates")}</DropdownMenu.Label>
						{templates.length === 0 && (
							<DropdownMenu.Item disabled>{t("You have no templates yet.")}</DropdownMenu.Item>
						)}
						{templates.map((template) => (
							<DropdownMenu.Item key={template.id} onClick={() => void insert(template.id)}>
								{template.name}
							</DropdownMenu.Item>
						))}
					</DropdownMenu.Group>
					<DropdownMenu.Separator />
					<DropdownMenu.Item
						icon={FloppyDiskBackIcon}
						onClick={() => {
							if (ownWords() !== null) setNaming(true);
						}}
					>
						{t("Save as template")}
					</DropdownMenu.Item>
					{templates.length > 0 && (
						<DropdownMenu.Sub>
							<DropdownMenu.SubTrigger icon={ArrowsClockwiseIcon}>
								{t("Replace a template")}
							</DropdownMenu.SubTrigger>
							<DropdownMenu.SubContent>
								{templates.map((template) => (
									<DropdownMenu.Item
										key={template.id}
										onClick={() => void replace(template.id, template.name)}
									>
										{template.name}
									</DropdownMenu.Item>
								))}
							</DropdownMenu.SubContent>
						</DropdownMenu.Sub>
					)}
				</DropdownMenu.Content>
			</DropdownMenu>

			<TemplateNameDialog
				open={naming}
				onOpenChange={setNaming}
				title={t("Save as template")}
				description={t(
					"The template keeps the text you wrote, without the subject, the files, the signature or the quoted message. Only you can use it.",
				)}
				action={t("Save template")}
				failed={t("The template could not be saved.")}
				onName={async (name) => {
					const own = ownWords();
					if (own === null) return;
					await create.mutateAsync({ name, html: own });
					toasts.add({ title: t("Template saved") });
				}}
			/>
		</>
	);
}
