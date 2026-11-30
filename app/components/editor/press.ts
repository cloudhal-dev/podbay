// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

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
