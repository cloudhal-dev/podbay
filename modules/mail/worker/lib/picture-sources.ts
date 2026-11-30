// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The sources of a message's HTML, checked before a draft is saved and before a message is
 * taken to be sent (ADR-0044, decision 9; boundary B6). The HTML is read with the platform's
 * `HTMLRewriter` (`runtime.html_rewriter` in the ledger), as a browser would parse it: every
 * `src` and every address of a `srcset`, on any element. A `data:` or a `blob:` source, and a
 * `cid:` that names no picture of the message, refuse the whole request; nothing is stored.
 *
 * The rule for one value is `sourceVerdict` (`modules/mail/shared/pictures.ts`), a pure function
 * with unit tests; this file only reads the values out of the HTML.
 */
import { PICTURE_CODES, sourceVerdict, srcsetSources } from "../../shared/pictures";

/** What a route answers a text whose sources it refuses. */
export const PICTURE_SOURCE_REFUSED = {
	error:
		"A picture in the text is written into it, or names no picture of this message: only cid: of the message's own pictures is taken.",
	code: PICTURE_CODES.source,
} as const;

/** Every `src` and every address of a `srcset` in the HTML, in the order they stand. */
export async function sourcesOf(html: string): Promise<string[]> {
	const found: string[] = [];
	const rewriter = new HTMLRewriter()
		.on("[src]", {
			element(element) {
				found.push(element.getAttribute("src") ?? "");
			},
		})
		.on("[srcset]", {
			element(element) {
				found.push(...srcsetSources(element.getAttribute("srcset") ?? ""));
			},
		});
	// The rewriter runs as the answer is read: read whole, and thrown away.
	await rewriter.transform(new Response(html)).arrayBuffer();
	return found;
}

/**
 * The content ids of the pictures the text names, or `null` when a source is refused.
 * `parts` are the content ids of the message's pictures in the text, the only ones a `cid:` may
 * name.
 */
export async function namedPictures(
	html: string,
	parts: Iterable<string>,
): Promise<Set<string> | null> {
	const known = new Set([...parts].map((one) => one.toLowerCase()));
	const named = new Set<string>();
	for (const source of await sourcesOf(html)) {
		const verdict = sourceVerdict(source, known);
		if (verdict.is === "refused") return null;
		if (verdict.is === "picture") named.add(verdict.id);
	}
	return named;
}

/** The content ids of a message's pictures in the text, from its file rows. */
export const pictureIdsOf = (
	files: readonly { disposition: string | null; content_id: string | null }[],
): string[] =>
	files
		.filter((file) => file.disposition === "inline" && typeof file.content_id === "string")
		.map((file) => (file.content_id as string).toLowerCase());
