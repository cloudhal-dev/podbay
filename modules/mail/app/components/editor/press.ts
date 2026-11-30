// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";

/**
 * Whether a press landed on the editor's panel and not on its text: on the panel or the editor's
 * own wrapper, outside the element the text is written in. Such a press puts the cursor at the
 * end of the text (`RichTextEditor.tsx`), so a click in the empty part of a short message's panel
 * does not leave what is typed next going nowhere.
 */
export function pressBelowText(target: EventTarget | null): boolean {
	if (target === null || typeof (target as Element).closest !== "function") return false;
	return (target as Element).closest(".ProseMirror") === null;
}

/**
 * Puts the cursor at the end of the text and the focus in it, at once: by the end of the press
 * that asked for it, before any key can arrive. The editor's own `focus` command gives the focus
 * a frame later, so the first key pressed in that frame went to the page and was lost (CI run
 * 46393521099: "The notes are below." arrived as "he notes are below.").
 */
export function takePressToText(editor: Editor): void {
	if (editor.isDestroyed) return;
	const { state, view } = editor;
	view.dispatch(state.tr.setSelection(TextSelection.atEnd(state.doc)).scrollIntoView());
	view.focus();
}
