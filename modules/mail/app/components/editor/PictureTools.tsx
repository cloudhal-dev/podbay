// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Button, Input, LayerDialog } from "@cloudflare/kumo";
import { NodeSelection } from "@tiptap/pm/state";
import { type Editor, useEditorState } from "@tiptap/react";
import { type FormEvent, type RefObject, useState } from "react";
import { INLINE_PICTURE_TYPES, MAX_PICTURE_TEXT_CHARS, pictureText } from "../../../shared/index";
import { t } from "../../i18n/index";
import "../../lib/picture-words";
import type { PictureSupport } from "./picture-node";

/**
 * The parts of the editor that are about a picture in the text (ADR-0044, decisions 12 and 15):
 * the browser's file picker the bar's "Picture" opens, the small menu of a selected picture
 * (Describe, Remove), and the dialog that gives a picture its text for people who do not see it.
 */
export default function PictureTools({
	editor,
	pictures,
	picker,
}: {
	editor: Editor;
	pictures: PictureSupport;
	/** The file picker, which the bar's "Picture" opens. */
	picker: RefObject<HTMLInputElement | null>;
}) {
	const selected = useEditorState({
		editor,
		selector: ({ editor: now }) => {
			const { selection } = now.state;
			return selection instanceof NodeSelection && selection.node.type.name === "picture"
				? String(selection.node.attrs.alt ?? "")
				: null;
		},
	});
	/** The text being written in the dialog; `null` while it is closed. */
	const [text, setText] = useState<string | null>(null);

	function describe(event: FormEvent) {
		event.preventDefault();
		// The dialog is drawn outside the compose form, but its events still pass through it.
		event.stopPropagation();
		if (text === null) return;
		editor
			.chain()
			.focus()
			.updateAttributes("picture", { alt: pictureText(text) ?? "" })
			.run();
		setText(null);
	}

	return (
		<>
			<input
				ref={picker}
				type="file"
				multiple
				accept={INLINE_PICTURE_TYPES.join(",")}
				className="sr-only"
				tabIndex={-1}
				aria-label={t("Pictures to put in the text")}
				onChange={(event) => {
					if (event.target.files) pictures.addPictures([...event.target.files], "chosen");
					// The same picture can be chosen again after it was removed.
					event.target.value = "";
				}}
			/>
			{selected !== null && (
				<div
					role="toolbar"
					aria-label={t("Picture")}
					className="flex items-center gap-1 border-b border-kumo-line bg-kumo-base px-2 py-1 text-xs text-kumo-subtle"
				>
					<span className="min-w-0 truncate">{selected === "" ? t("Picture") : selected}</span>
					<span className="ml-auto" />
					<Button variant="ghost" size="xs" onClick={() => setText(selected)}>
						{t("Describe")}
					</Button>
					<Button
						variant="ghost"
						size="xs"
						onClick={() => editor.chain().focus().deleteSelection().run()}
					>
						{t("Remove")}
					</Button>
				</div>
			)}
			<LayerDialog.Root
				open={text !== null}
				onOpenChange={(open) => {
					if (!open) setText(null);
				}}
			>
				<LayerDialog.Content size="sm">
					<LayerDialog.Title>{t("Describe the picture")}</LayerDialog.Title>
					<LayerDialog.Description>
						{t("People who do not see the picture read this instead.")}
					</LayerDialog.Description>
					<LayerDialog.Body>
						{/* biome-ignore lint/a11y/noStaticElementInteractions: only keeps the dialog's keys from the compose form */}
						<div onKeyDown={(event) => event.stopPropagation()}>
							<form id="editor-picture-text" onSubmit={describe}>
								<Input
									label={t("Text for the picture")}
									type="text"
									maxLength={MAX_PICTURE_TEXT_CHARS}
									value={text ?? ""}
									onChange={(event) => setText(event.target.value)}
								/>
							</form>
						</div>
					</LayerDialog.Body>
					<LayerDialog.Actions dismissLabel={t("Cancel")}>
						<LayerDialog.Action type="submit" form="editor-picture-text">
							{t("Apply")}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				</LayerDialog.Content>
			</LayerDialog.Root>
		</>
	);
}
