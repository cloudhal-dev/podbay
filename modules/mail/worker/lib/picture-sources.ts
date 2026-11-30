// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The sources of a message's HTML, checked before a draft is saved and before a message is
 * taken to be sent (ADR-0044, decision 9; boundary B6). The HTML is read with the platform's
 * `HTMLRewriter` (`runtime.html_rewriter` in the ledger), as a browser would parse it. On every
 * element it reads `src`, each address of `srcset`, `poster`, `background` and each `url(…)` of
 * `style`; on SVG's `image`, `feImage` and `use` also `href` and `xlink:href`; and each `url(…)`
 * of a `<style>`'s text. A `data:` or a `blob:` source, and a `cid:` that names no picture of the
 * message, refuse the whole request; nothing is stored.
 *
 * The rules for one value are `sourceVerdict`, `srcsetSources` and `styleSources`
 * (`modules/mail/shared/pictures.ts`), pure functions with unit tests; this file only reads the
 * values out of the HTML.
 */
import { PICTURE_CODES } from "../../shared/picture-kinds";
import { sourceVerdict, srcsetSources, styleSources } from "../../shared/pictures";

/** What a route answers a text whose sources it refuses. */
export const PICTURE_SOURCE_REFUSED = {
	error:
		"A picture in the text is written into it, or names no picture of this message: only cid: of the message's own pictures is taken.",
	code: PICTURE_CODES.source,
} as const;

/** Attributes that load an address on any element. */
const LOADING = ["src", "poster", "background"] as const;
/** SVG's elements that load the address of their `href`, as the parser names them (any case). */
const SVG_LOADERS = new Set(["image", "feimage", "use"]);
/** A value read that refuses the text whole: no address is `data:` itself by accident. */
const REFUSED = "data:";

/**
 * Every address the HTML would load, in the order they stand. CSS that is refused whole stands as
 * a `data:` address, so the check refuses it.
 */
export async function sourcesOf(html: string): Promise<string[]> {
	const found: string[] = [];
	const css = (text: string) => {
		const sources = styleSources(text);
		found.push(...(sources ?? [REFUSED]));
	};
	let sheet = "";
	const rewriter = new HTMLRewriter()
		.on("*", {
			element(element) {
				for (const name of LOADING) {
					const value = element.getAttribute(name);
					if (value !== null) found.push(value);
				}
				const set = element.getAttribute("srcset");
				if (set !== null) found.push(...srcsetSources(set));
				const style = element.getAttribute("style");
				if (style !== null) css(style);
				if (SVG_LOADERS.has(element.tagName.toLowerCase())) {
					for (const name of ["href", "xlink:href"]) {
						const value = element.getAttribute(name);
						if (value !== null) found.push(value);
					}
				}
			},
		})
		.on("style", {
			text(chunk) {
				sheet += chunk.text;
				if (chunk.lastInTextNode) {
					css(sheet);
					sheet = "";
				}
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
