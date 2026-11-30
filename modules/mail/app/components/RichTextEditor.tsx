// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { Input, LayerDialog } from "@cloudflare/kumo";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import { type FormEvent, lazy, type RefObject, Suspense, useEffect, useRef, useState } from "react";
import { t } from "../i18n/index";
import { messageExtensions } from "./editor/extensions";
import { htmlOf } from "./editor/html";
import type { PictureSupport } from "./editor/picture-node";
import { pressBelowText, takePressToText } from "./editor/press";
import Toolbar from "./editor/Toolbar";

/** What a picture of the text needs on screen, loaded when the writing window opens (rule D13). */
const PictureTools = lazy(() => import("./editor/PictureTools"));

interface RichTextEditorProps {
	value: string;
	onChange: (value: string) => void;
	/** Put the cursor in the text when it is filled in. Off when writing starts in another field. */
	focusOnLoad?: boolean;
	/** Given the editor, so a menu outside it can put text in at the cursor (ADR-0025). */
	editorRef?: RefObject<Editor | null>;
	/** A message being written takes pictures in its text (ADR-0044); a signature does not. */
	pictures?: PictureSupport;
}

export default function RichTextEditor({
	value,
	onChange,
	focusOnLoad = true,
	editorRef,
	pictures,
}: RichTextEditorProps) {
	const picker = useRef<HTMLInputElement | null>(null);
	const editor = useEditor({
		extensions: messageExtensions(pictures),
		content: value,
		editorProps: {
			attributes: {
				class:
					"prose prose-sm max-w-none focus:outline-none min-h-[180px] p-3 text-sm [&_blockquote]:border-l-2 [&_blockquote]:border-kumo-line [&_blockquote]:pl-3 [&_blockquote]:text-kumo-subtle [&_blockquote]:bg-kumo-tint [&_blockquote]:py-1 [&_blockquote]:my-2 [&_blockquote]:text-xs [&_blockquote]:rounded-r-sm [&_img.ProseMirror-selectednode]:ring-2 [&_img.ProseMirror-selectednode]:ring-kumo-brand",
			},
		},
		onUpdate: ({ editor }) => {
			onChange(htmlOf(editor));
		},
	});

	useEffect(() => {
		if (editor && !editor.isDestroyed && value !== htmlOf(editor)) {
			editor.commands.setContent(value);
			if (!focusOnLoad) return;
			// Place cursor at the start of the document (above quoted text)
			const rafId = requestAnimationFrame(() => {
				if (!editor.isDestroyed) {
					editor.commands.focus("start");
				}
			});
			return () => cancelAnimationFrame(rafId);
		}
	}, [value, editor, focusOnLoad]);

	useEffect(() => {
		if (!editorRef) return;
		editorRef.current = editor;
		return () => {
			editorRef.current = null;
		};
	}, [editor, editorRef]);

	// The window puts the pictures it uploaded or carried into this editor while it is there.
	useEffect(() => {
		if (!pictures || !editor) return;
		pictures.attach(editor);
		return () => pictures.attach(null);
	}, [editor, pictures]);

	/** The address being edited in the link dialog; `null` while the dialog is closed. */
	const [linkAddress, setLinkAddress] = useState<string | null>(null);

	function applyLink(event: FormEvent) {
		event.preventDefault();
		// The dialog is drawn outside the compose form, but its events still pass through it.
		event.stopPropagation();
		if (!editor || linkAddress === null) return;
		const address = linkAddress.trim();
		const chain = editor.chain().focus().extendMarkRange("link");
		if (address === "") chain.unsetLink().run();
		else chain.setLink({ href: address }).run();
		setLinkAddress(null);
	}

	if (!editor) return null;

	return (
		<div className="rounded-lg border border-kumo-line overflow-hidden flex flex-col h-full">
			<Toolbar
				editor={editor}
				onLink={() => setLinkAddress(editor.getAttributes("link").href ?? "")}
				onPicture={pictures ? () => picker.current?.click() : undefined}
			/>
			{pictures && (
				<Suspense fallback={null}>
					<PictureTools editor={editor} pictures={pictures} picker={picker} />
				</Suspense>
			)}

			{/* Editor content. The text is shorter than its panel: a press anywhere in the panel
			    below it puts the cursor at the end of the text, as a press on the text itself would
			    near its end. The keyboard reaches the text by Tab, so nothing is lost without it. */}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: only takes a press on the empty panel to the text, which the keyboard reaches by Tab */}
			<div
				className="flex-1 overflow-y-auto"
				onMouseDown={(event) => {
					if (pressBelowText(event.target)) {
						// Not the browser's own focus, which would land on the panel; the text's, now.
						event.preventDefault();
						takePressToText(editor);
					}
				}}
			>
				<EditorContent editor={editor} />
			</div>

			<LayerDialog.Root
				open={linkAddress !== null}
				onOpenChange={(open) => {
					if (!open) setLinkAddress(null);
				}}
			>
				<LayerDialog.Content size="sm">
					<LayerDialog.Title>{t("Link")}</LayerDialog.Title>
					<LayerDialog.Description>
						{t("The selected text will open this address. Leave it empty to remove the link.")}
					</LayerDialog.Description>
					<LayerDialog.Body>
						{/* biome-ignore lint/a11y/noStaticElementInteractions: only keeps the dialog's keys from the compose form */}
						<div onKeyDown={(event) => event.stopPropagation()}>
							<form id="editor-link" onSubmit={applyLink}>
								<Input
									label={t("Address")}
									type="text"
									inputMode="url"
									placeholder="https://example.com"
									value={linkAddress ?? ""}
									onChange={(event) => setLinkAddress(event.target.value)}
								/>
							</form>
						</div>
					</LayerDialog.Body>
					<LayerDialog.Actions dismissLabel={t("Cancel")}>
						<LayerDialog.Action type="submit" form="editor-link">
							{t("Apply")}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				</LayerDialog.Content>
			</LayerDialog.Root>
		</div>
	);
}
