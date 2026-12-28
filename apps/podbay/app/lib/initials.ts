// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The letters on a person's disc: the first of the first and of the
 * last word of their name, in upper case as their language writes it ("i" is "İ" in Turkish).
 * A name without such a word gives its first character. A character is what a person counts as
 * one, so an accent or a joined letter stays whole.
 */
export function initials(name: string, language: string): string {
	const drawn = name.split(/[\s-]+/u).filter((word) => /^[\p{L}\p{N}]/u.test(word));
	const words = drawn.length > 0 ? drawn : [name.trim()];
	const letters = new Intl.Segmenter(language, { granularity: "grapheme" });
	return (words.length > 1 ? [words[0], words.at(-1)] : words)
		.map((word) => [...letters.segment(word ?? "")][0]?.segment ?? "")
		.join("")
		.toLocaleUpperCase(language);
}
