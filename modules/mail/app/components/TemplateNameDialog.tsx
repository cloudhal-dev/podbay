// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Input, LayerDialog } from "@cloudflare/kumo";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { TEMPLATE_LIMITS } from "../../shared/templates";
import { t } from "../i18n/index";
import { refusalWords } from "../services/api";

/** How many frames after opening the name is given the focus back, about a quarter second. */
const FOCUS_FRAMES = 15;

/**
 * The app's own dialog that asks a template's name (ADR-0025, decisions 10 and 11): to save what
 * is written as a template, and to rename one. It may be opened from inside the compose form, so
 * its keys, its typing and its submit are kept from that form: React passes them through the
 * portal, and the form would send the message.
 */
export default function TemplateNameDialog({
	open,
	onOpenChange,
	title,
	description,
	action,
	failed,
	initialName = "",
	onName,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	description: string;
	/** The words on the button that saves. */
	action: string;
	/** What is said when the Worker refuses without a code the app knows. */
	failed: string;
	initialName?: string;
	/** Saves with the name; a refusal is thrown and said in the dialog. */
	onName: (name: string) => Promise<void>;
}) {
	const [name, setName] = useState(initialName);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const form = useRef<HTMLFormElement>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: filled once, when the dialog opens
	useEffect(() => {
		if (!open) return;
		setName(initialName);
		setError(null);
		// The name takes the focus, so what is typed goes into it and not into the message behind.
		// Kumo's dialog takes no element to focus first, and as it opens the dialog places the focus
		// itself and the menu it was opened from gives the focus back to its button; so the name is
		// focused again on each of the first frames, while the focus is not inside the form.
		let frames = 0;
		let next = 0;
		const focusName = () => {
			const field = form.current?.querySelector("input");
			if (field && !form.current?.contains(document.activeElement)) field.focus();
			frames += 1;
			if (frames < FOCUS_FRAMES) next = requestAnimationFrame(focusName);
		};
		next = requestAnimationFrame(focusName);
		return () => cancelAnimationFrame(next);
	}, [open]);

	async function submit(event: FormEvent) {
		event.preventDefault();
		// The dialog is drawn outside the compose form, but its events still pass through it.
		event.stopPropagation();
		if (name.trim() === "" || busy) return;
		setBusy(true);
		setError(null);
		try {
			await onName(name.trim());
			onOpenChange(false);
		} catch (caught) {
			setError(refusalWords(caught, failed));
		} finally {
			setBusy(false);
		}
	}

	return (
		<LayerDialog.Root open={open} onOpenChange={onOpenChange}>
			<LayerDialog.Content size="sm">
				<LayerDialog.Title>{title}</LayerDialog.Title>
				<LayerDialog.Description>{description}</LayerDialog.Description>
				<LayerDialog.Body>
					{/* biome-ignore lint/a11y/noStaticElementInteractions: only keeps the dialog's keys and typing from the compose form */}
					<div
						onKeyDown={(event) => event.stopPropagation()}
						onInput={(event) => event.stopPropagation()}
					>
						<form ref={form} id="template-name" onSubmit={submit} className="space-y-3">
							<Input
								label={t("Name of the template")}
								value={name}
								maxLength={TEMPLATE_LIMITS.name}
								onChange={(event) => setName(event.target.value)}
								required
							/>
							{error && (
								<p role="alert" className="m-0 text-sm text-kumo-danger">
									{error}
								</p>
							)}
						</form>
					</div>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t("Cancel")}>
					<LayerDialog.Action
						type="submit"
						form="template-name"
						loading={busy}
						disabled={name.trim() === ""}
					>
						{action}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
