// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { type ComponentProps, lazy, Suspense } from "react";

/** The editor and everything it is made of (the text editor's library, its formatting bar). */
const load = () => import("./RichTextEditor");
const RichTextEditor = lazy(load);

// Asked for as soon as the app starts, after its first load: the editor is there by the time a
// message is written, and its library is not part of the first load (rule D13).
void load();

/**
 * The editor of a message or a signature (`RichTextEditor.tsx`), loaded apart from the app's
 * first load. Until it has arrived, an empty box of its frame stands in its place.
 */
export default function LazyRichTextEditor(props: ComponentProps<typeof RichTextEditor>) {
	return (
		<Suspense
			fallback={
				<div className="flex h-full min-h-[220px] flex-col rounded-lg border border-kumo-line" />
			}
		>
			<RichTextEditor {...props} />
		</Suspense>
	);
}
